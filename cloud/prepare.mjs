import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, cp, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

// Pack each portable download into cacheable static assets, then serve the original ZIP as a stream.
await mkdir('work/cloud', {recursive:true});
const directory=await mkdtemp('work/cloud/assets-');
await cp('desktop/ui',directory,{recursive:true});
const manifest={};
for(const platform of ['Windows','Linux']){
  const name='Discstream-'+platform+'-x64.zip';
  const file=await readFile(path.join('downloads',name));
  const digest=createHash('sha256').update(file).digest('hex');
  const prefix='/release/'+digest;
  await mkdir(directory+prefix,{recursive:true});
  const parts=[];
  const size=8*1024*1024;
  for(let offset=0;offset<file.length;offset+=size){
    const part=prefix+'/'+parts.length+'.bin';
    await writeFile(directory+part,file.subarray(offset,offset+size));parts.push(part);
  }
  manifest[name]={digest,size:file.length,parts};
}
await writeFile('work/cloud/manifest.json',JSON.stringify(manifest));
const config=JSON.parse(await readFile('cloud/wrangler.json','utf8'));
config.assets.directory=path.resolve(directory);
config.main=path.resolve('cloud/worker.mjs');
await writeFile('work/cloud/deploy.json',JSON.stringify(config,null,2));
console.log('Interface e pacotes preparados para publicação.');