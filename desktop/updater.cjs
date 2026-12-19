const {createHash}=require('node:crypto');
const fs=require('node:fs');
const files=require('node:fs/promises');
const path=require('node:path');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const AdmZip=require('adm-zip');

const origin='https://lightone.party';
const platforms={
  win32:{label:'Windows',executable:'Lightone Party.exe',legacy:'Lightone Screensharing.exe'},
  linux:{label:'Linux',executable:'Lightone Party',legacy:'Discstream'}
};
const versionPattern=/^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
function newer(version,current){
  const parts=version.split('.').map(Number), installed=current.split('.').map(Number);
  const difference=parts.findIndex((part,index)=>part!==installed[index]);
  return difference!==-1 && parts[difference]>installed[difference];
}
async function installedExecutable(directory,version,platform){
  try{
    const metadata=JSON.parse(await files.readFile(path.join(directory,'resources','app','package.json'),'utf8'));
    if(metadata.version!==version)return null;
    for(const name of [platform.executable,platform.legacy]){
      const executable=path.join(directory,name);
      try{await files.access(executable,fs.constants.X_OK);return executable;}
      catch{}
    }
    return null;
  }catch{return null;}
}
async function prepareUpdate(root,current,system=process.platform,onAvailable,onProgress){
  const platform=platforms[system];
  if(!platform || process.arch!=='x64')return null;
  const manifest=await fetch(origin+'/app-updates.json',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!manifest.ok)throw Error('Update manifest unavailable');
  const {version,namedPackages}=await manifest.json();
  if(typeof version!=='string' || !versionPattern.test(version))throw Error('Invalid update version');
  if(!newer(version,current))return null;
  const {sha256,size}=namedPackages?.[system] || {};
  if(typeof sha256!=='string' || !/^[a-f0-9]{64}$/.test(sha256) ||
     !Number.isSafeInteger(size) || size<1 || size>512*1024*1024)throw Error('Invalid update metadata');

  root=path.resolve(root);
  const destination=path.join(root,version);
  const existing=await installedExecutable(destination,version,platform);
  onAvailable?.(version,Boolean(existing));
  if(existing)return existing;
  await files.mkdir(root,{recursive:true});
  const stage=await files.mkdtemp(path.join(root,'incoming-'));
  try{
    const archive=path.join(stage,'update.zip');
    const response=await fetch(origin+'/downloads/Lightone%20Party-'+platform.label+'-x64.zip?v='+sha256,{
      redirect:'error',signal:AbortSignal.timeout(15*60*1000)
    });
    if(!response.ok || !response.body)throw Error('Update download unavailable');
    const hash=createHash('sha256');
    let bytes=0, lastProgress=0;
    onProgress?.(0,size);
    const verify=new Transform({transform(chunk,encoding,done){
      bytes+=chunk.length;
      if(bytes>size)return done(Error('Update exceeds expected size'));
      hash.update(chunk);
      const now=Date.now();
      if(now-lastProgress>=100 && bytes<size){lastProgress=now;onProgress?.(bytes,size);}
      done(null,chunk);
    }});
    await pipeline(Readable.fromWeb(response.body),verify,fs.createWriteStream(archive,{flags:'wx'}));
    if(bytes!==size || hash.digest('hex')!==sha256)throw Error('Update integrity check failed');
    onProgress?.(size,size);

    const content=path.join(stage,'app');
    const zip=new AdmZip(archive);
    await zip.extractAllToAsync(content,false,system==='linux');
    if(system==='linux'){
      for(const name of [platform.executable,'chrome_crashpad_handler','chrome-sandbox']){
        await files.chmod(path.join(content,name),0o755);
      }
    }
    if(!await installedExecutable(content,version,platform))throw Error('Invalid update archive');
    try{await files.rename(content,destination);}
    catch(error){if(!await installedExecutable(destination,version,platform))throw error;}
    return path.join(destination,platform.executable);
  }finally{
    if(path.dirname(stage)===root && path.basename(stage).startsWith('incoming-')){
      await files.rm(stage,{recursive:true,force:true}).catch(()=>{});
    }
  }
}
const startupMarker='.lightone-starting';
const confirmedMarker='.lightone-ready';
async function hasMarker(executable,marker){
  try{await files.access(path.join(path.dirname(executable),marker));return true;}
  catch{return false;}
}
const updateWasInterrupted=executable=>hasMarker(executable,startupMarker);
const updateWasConfirmed=executable=>hasMarker(executable,confirmedMarker);
async function markUpdateStartup(executable){
  await files.access(executable,fs.constants.X_OK);
  await files.writeFile(path.join(path.dirname(executable),startupMarker),'');
}
async function confirmUpdateStartup(root,version,executable=process.execPath){
  const directory=path.resolve(root,version);
  if(path.dirname(executable)===directory){
    await files.writeFile(path.join(directory,confirmedMarker),'');
    await files.unlink(path.join(directory,startupMarker)).catch(()=>{});
  }
}

module.exports={prepareUpdate,updateWasInterrupted,updateWasConfirmed,markUpdateStartup,confirmUpdateStartup};
