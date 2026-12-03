const fs=require('node:fs');
const path=require('node:path');
const AdmZip=require('adm-zip');
async function applyWindowsIcon(binary){
  const {Data,NtExecutable,NtExecutableResource,Resource}=await import('resedit');
  const icon=fs.readFileSync(path.join(__dirname,'desktop','ui','lightone-icon.png'));
  const executable=NtExecutable.from(binary,{ignoreCert:true});
  const resources=NtExecutableResource.from(executable);
  const image=Data.RawIconItem.from(icon,icon.readUInt32BE(16),icon.readUInt32BE(20),32);
  const groups=Resource.IconGroupEntry.fromEntries(resources.entries);
  if(!groups.length)throw new Error('Electron executable has no icon group.');
  for(const group of groups){
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries,group.id,group.lang,[image]);
  }
  resources.outputResource(executable);
  return Buffer.from(executable.generate());
}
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
    const renamed=platform==='linux'?'Lightone Party':'Lightone Party.exe';
    const binary=bin.getData();
    zip.addFile(renamed,platform==='win32'?await applyWindowsIcon(binary):binary,'',0o100755);
    const appBin=zip.getEntry(renamed);appBin.header.made=bin.header.made;appBin.attr=bin.attr;
    zip.deleteFile(executable);
    const out=path.resolve('downloads','Lightone Party-'+label+'-x64.zip');
    zip.writeZip(out);console.log(out);

    // Existing 0.2.0 clients expect the previous ZIP and executable names.
    const legacy=platform==='linux'?'Discstream':'Lightone Screensharing.exe';
    const attributes=appBin.attr, creator=appBin.header.made;
    const packagedBinary=appBin.getData();
    zip.addFile(legacy,packagedBinary,'',0o100755);
    const legacyBin=zip.getEntry(legacy);legacyBin.header.made=creator;legacyBin.attr=attributes;
    zip.deleteFile(renamed);
    zip.writeZip(path.resolve('downloads','Discstream-'+label+'-x64.zip'));
  }
}
build().catch(e=>{console.error(e);process.exitCode=1;});