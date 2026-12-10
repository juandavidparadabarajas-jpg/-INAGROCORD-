import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export const credentialFile = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'InagrocordPanel', 'cloudflare.dev.vars')
  : '.dev.vars';
export function wrangler(args,{capture=false,input}={}){return new Promise((resolve,reject)=>{const p=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args],{stdio:[input?'pipe':'inherit',capture?'pipe':'inherit','inherit'],env:process.env});let out='';if(capture)p.stdout.on('data',b=>out+=b);if(input)p.stdin.end(input);p.on('error',reject);p.on('exit',code=>code===0?resolve(out):reject(Error('Cloudflare terminó con código '+code)));});}
export async function secrets(){const text=await readFile(credentialFile,'utf8');const value=text.match(/^ADMIN_CREDENTIALS='(.*)'$/m)?.[1];if(!value)throw Error('Configure el acceso privado del administrador.');return value;}
