const fs=require('node:fs');
const path=require('node:path');
const AdmZip=require('adm-zip');
async function build(){
  const {downloadArtifact}=await import('@electron/get');
  const version=require('./package.json').devDependencies.electron;
  const cacheRoot=path.resolve('work/cache'), tempDirectory=path.resolve('work/tmp');
  fs.mkdirSync(tempDirectory,{recursive:true});fs.mkdirSync('downloads',{recursive:true});
  for(const [platform,label] of [['win32','Windows'],['linux','Linux']]){
    const base=await downloadArtifact({version,artifactName:'electron',platform,arch:'x64',cacheRoot,tempDirectory});
    const zip=new AdmZip(base);zip.deleteFile('resources/default_app.asar');
    zip.addLocalFolder(path.resolve('desktop'),'resources/app');
    const prefix='resources/app/node_modules/loopback-capture/prebuilds/';
    const other=platform==='linux'?'win32-x64':'linux-x64';
    for(const entry of zip.getEntries().filter(e=>e.entryName.startsWith(prefix+other+'/')))zip.deleteFile(entry);
    const executable=platform==='linux'?'electron':'electron.exe';
    const bin=zip.getEntry(executable);
    const renamed=platform==='linux'?'Discstream':'Lightone Screensharing.exe';
    zip.addFile(renamed,bin.getData(),'',0o100755);
    const appBin=zip.getEntry(renamed);appBin.header.made=bin.header.made;appBin.attr=bin.attr;
    zip.deleteFile(executable);
    const out=path.resolve('downloads','Discstream-'+label+'-x64.zip');
    zip.writeZip(out);console.log(out);
  }
}
build().catch(e=>{console.error(e);process.exitCode=1;});