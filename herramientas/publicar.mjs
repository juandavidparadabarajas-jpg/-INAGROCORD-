import {readFile,writeFile} from 'node:fs/promises';
import {prepare} from './preparar.mjs';
import {wrangler,secrets} from './comun.mjs';
const credentials=await secrets();await prepare();
let identity=await wrangler(['whoami'],{capture:true});
if(/not authenticated/i.test(identity)){await wrangler(['login']);}
let config=JSON.parse(await readFile('wrangler.json','utf8'));
if(config.d1_databases[0].database_id.startsWith('00000000')){
 const list=JSON.parse(await wrangler(['d1','list','--json'],{capture:true}));let db=list.find(d=>d.name==='inagrocord-contenido');
 if(!db){await wrangler(['d1','create','inagrocord-contenido']);const updated=JSON.parse(await wrangler(['d1','list','--json'],{capture:true}));db=updated.find(d=>d.name==='inagrocord-contenido');}
 if(!db)throw Error('No se pudo crear la base de datos');config.d1_databases[0].database_id=db.uuid;await writeFile('wrangler.json',JSON.stringify(config,null,2));
}
await wrangler(['d1','execute','inagrocord-contenido','--remote','--file','servidor/schema.sql']);
await wrangler(['secret','put','ADMIN_CREDENTIALS'],{input:credentials});
await wrangler(['deploy']);
console.log('Panel publicado. Abra https://inagrocord.com/admin/');
