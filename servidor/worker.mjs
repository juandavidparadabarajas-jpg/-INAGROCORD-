import {parseHTML} from 'linkedom';
import pages from './pages.json';
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',typeof s==='string'?enc.encode(s):s));
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...headers}});
async function credential(value,salt){const key=await crypto.subtle.importKey('raw',enc.encode(value),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:100000},key,256));}
export {credential};
async function readPage(env,request,path){let row=await env.DB.prepare('SELECT html,version FROM pages WHERE path=?').bind(path).first();if(!row){const r=await env.ASSETS.fetch(new Request(new URL(path,request.url)));if(!r.ok)throw Error('No se encontró la página');const html=await r.text();row={html,version:await hash(html)};}return row;}
async function save(env,path,html,version){if(enc.encode(html).length>700000) return false;const next=await hash(html);const r=await env.DB.prepare('INSERT INTO pages(path,html,version,updated_at) VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET previous_html=pages.html,html=excluded.html,version=excluded.version,updated_at=excluded.updated_at WHERE pages.version=?').bind(path,html,next,Date.now(),version).run();return r.meta.changes?next:false;}
export default {async fetch(request,env){try{
 const url=new URL(request.url),path=url.pathname;
 if(path.startsWith('/api/')){
  if(!env.DB||!env.ADMIN_CREDENTIALS)return json({error:'Falta configurar la base de datos y el acceso del panel en Cloudflare.'},503);
  if(request.method!=='GET'&&(request.headers.get('Origin')!==url.origin))return json({error:'Origen no permitido'},403);
  const now=Date.now();
  if(path==='/api/login'&&request.method==='POST'){
   const key=await hash(request.headers.get('CF-Connecting-IP')||'local');
   await env.DB.prepare('INSERT INTO attempts(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN attempts.expires<? THEN 1 ELSE attempts.count+1 END,expires=CASE WHEN attempts.expires<? THEN excluded.expires ELSE attempts.expires END').bind(key,now+900000,now,now).run();
   const attempt=await env.DB.prepare('SELECT count FROM attempts WHERE key=?').bind(key).first();if(attempt.count>10)return json({error:'Demasiados intentos. Intente en 15 minutos.'},429);
   const b=await request.json(),c=JSON.parse(env.ADMIN_CREDENTIALS);if(typeof b.user!=='string'||typeof b.password!=='string'||b.user.length>100||b.password.length>200)return json({error:'Datos inválidos'},400);
   const [u,p]=await Promise.all([credential(b.user,c.salt),credential(b.password,c.salt)]);
   if(u!==c.user||p!==c.password)return json({error:'Usuario o contraseña incorrectos'},401);
   const token=hex(crypto.getRandomValues(new Uint8Array(32)));await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(now),env.DB.prepare('INSERT INTO sessions VALUES(?,?)').bind(await hash(token),now+28800000)]);
   return json({ok:true},200,{'Set-Cookie':`session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${url.protocol==='https:'?'; Secure':''}`});
  }
  const token=request.headers.get('Cookie')?.match(/(?:^|; )session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(!token||!await env.DB.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires>?').bind(await hash(token),now).first())return json({error:'Inicie sesión'},401);
  if(path==='/api/logout'&&request.method==='POST'){await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(token)).run();return json({ok:true},200,{'Set-Cookie':'session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'});}
  if(path==='/api/pages'&&request.method==='GET')return json(pages);
  if(path==='/api/media'&&request.method==='POST'){
   if(Number(request.headers.get('content-length'))>1048576)return json({error:'La imagen supera 1 MB'},413);
   const bytes=await request.arrayBuffer(),a=new Uint8Array(bytes);if(a.length>1048576)return json({error:'La imagen supera 1 MB'},413);
   const webp=a.length>12&&String.fromCharCode(...a.slice(0,4))==='RIFF'&&String.fromCharCode(...a.slice(8,12))==='WEBP';
   if(!webp)return json({error:'Formato de imagen inválido'},400);
   const name=await hash(bytes)+'.webp';await env.DB.prepare('INSERT OR IGNORE INTO media VALUES(?,?,?)').bind(name,'image/webp',bytes).run();return json({url:'/media/'+name});
  }
  if(path==='/api/page'){
   const target=url.searchParams.get('path');if(!pages.some(p=>p.path===target))return json({error:'Página inválida'},404);
   const current=await readPage(env,request,target);
   if(request.method==='GET')return json(current);
   if(request.method==='PUT'){
    const b=await request.json();if(typeof b.html!=='string'||enc.encode(b.html).length>700000)return json({error:'Contenido demasiado grande'},413);
    if(b.version!==current.version)return json({error:'Otra persona modificó esta página. Recargue antes de editar.'},409);
    const version=await save(env,target,b.html,b.version);return version?json({version}):json({error:'La página cambió. Recargue.'},409);
   }
  }
  if(path==='/api/products'&&request.method==='POST'){
   const b=await request.json();if(!/^[a-f0-9-]{36}$/.test(b.id)||!['animal','mineral','industrial'].includes(b.category)||!b.title?.trim()||b.title.length>150||typeof b.description!=='string'||b.description.length>3000||typeof b.details!=='string'||b.details.length>6000||!/^\/media\/[a-f0-9]{64}\.webp$/.test(b.image))return json({error:'Complete correctamente los datos del producto'},400);
   for(let i=0;i<3;i++){
    const current=await readPage(env,request,'/index.html'),{document}=parseHTML(current.html),data=document.querySelector('#catalog-data'),grid=document.querySelector('.product-grid');
    const catalog=JSON.parse(data.textContent),id='producto-'+b.id;if(catalog[id])return json({ok:true});
    catalog[id]={titulo:b.title.trim(),descripcion:b.description,imagen:b.image,datos:b.details.split('\n').filter(Boolean)};data.textContent=JSON.stringify(catalog).replace(/</g,'\\u003c');
    const article=document.createElement('article');article.className='product reveal';article.setAttribute('data-category',b.category);
    article.innerHTML='<div class="product-image"><img loading="lazy"><span class="tag"></span></div><div class="product-body"><h3></h3><p></p><button class="product-link">Ver especificaciones ↗</button></div>';
    article.querySelector('img').setAttribute('src',b.image);article.querySelector('img').setAttribute('alt',b.title);article.querySelector('.tag').textContent={animal:'Origen animal',mineral:'Minerales',industrial:'Industrial'}[b.category];article.querySelector('h3').textContent=b.title;article.querySelector('p').textContent=b.description;article.querySelector('button').setAttribute('data-product',id);grid.insertBefore(article,grid.querySelector('.purchase'));
    if(await save(env,'/index.html',document.toString(),current.version))return json({ok:true});
   }return json({error:'La página está siendo editada. Intente nuevamente.'},409);
  }
  return json({error:'Ruta no encontrada'},404);
 }
 if(path.startsWith('/media/')){const row=await env.DB?.prepare('SELECT mime,bytes FROM media WHERE name=?').bind(path.slice(7)).first();return row?new Response(new Uint8Array(row.bytes),{headers:{'Content-Type':row.mime,'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff'}}):new Response('No encontrado',{status:404});}
 if(path==='/admin'||path.startsWith('/admin/')&&!path.startsWith('/admin/recursos/'))return env.ASSETS.fetch(new Request(new URL('/admin/index.html',url)));
 const canonical=path==='/'?'/index.html':path.endsWith('/')?path+'index.html':path;
 if(pages.some(p=>p.path===canonical)&&env.DB){const row=await env.DB.prepare('SELECT html FROM pages WHERE path=?').bind(canonical).first();if(row)return new Response(row.html,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-cache'}});}
 return env.ASSETS.fetch(request);
 }catch(error){console.error(error.message);return json({error:'No se pudo completar la operación. Revise la configuración del servidor.'},500);}}};
