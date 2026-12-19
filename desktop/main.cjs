const {app,BrowserWindow,ipcMain,desktopCapturer,session,protocol,net} = require('electron');
const path=require('node:path');
const {prepareUpdate,updateWasInterrupted,updateWasConfirmed,markUpdateStartup,confirmUpdateStartup}=require('./updater.cjs');
const {pathToFileURL}=require('node:url');
const {execFile}=require('node:child_process');
const {inspect,promisify}=require('node:util');
const run=promisify(execFile);
const {findWindowProcess,findWindowsProcesses,listAudioProcesses,leagueAudioSources,listWindows,mergeWindowSources,leagueWindow,chooseLeagueWindow}=require('./window-audio.cjs');
const ui='discstream://app/index.html';
protocol.registerSchemesAsPrivileged([{scheme:'discstream',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
let win, capture, health, selected, sources=[], pids=new Set(), sourceRequest=0, monitorSources=false;
let leagueFollow, leagueCandidate, captureRequest=0;
function end(){
  clearInterval(health);
  const active=capture; capture=null;
  if(active) active.stop();
}
function stopCapture(){
  captureRequest++;
  selected=null;
  const target=leagueFollow;
  leagueFollow=null;
  leagueCandidate=null;
  if(target){
    clearTimeout(target.audioTimer);
    for(const role of target.audio.keys())setLeagueAudio(target,role,null);
  }
  end();
}
function startAudio(pid,systemAudio=false){
  end();
  try{
    const {LoopbackCapture}=require('loopback-capture');
    capture=new LoopbackCapture();
    const pcm=chunk=>{if(!win.isDestroyed())win.webContents.send('pcm',chunk);};
    if(systemAudio)capture.startSystemAudio(pcm);
    else capture.start(pid,pcm);
    health=setInterval(()=>{
      if(!capture?.lastError)return;
      const reason=capture.lastError;
      try{end();}finally{if(!win.isDestroyed())win.webContents.send('capture-error',reason);}
    },1000);
  }catch(error){end();throw error;}
}
function setLeagueAudio(target,role,pid){
  const previous=target.audio.get(role);
  if(previous?.pid===pid)return;
  target.audio.delete(role);
  try{previous?.capture.stop();}catch{}
  if(!pid)return;
  let instance;
  try{
    const {LoopbackCapture}=require('loopback-capture');
    instance=new LoopbackCapture();
    instance.start(pid,chunk=>{
      if(leagueFollow===target && target.audio.get(role)?.capture===instance && !win.isDestroyed()){
        win.webContents.send('league-pcm',role,chunk);
      }
    });
  }catch{
    try{instance?.stop();}catch{}
    return;
  }
  target.audio.set(role,{pid,capture:instance});
}
function publishLeagueAudio(target){
  const count=target.audio.size;
  if(target.publishedAudioCount===count)return;
  target.publishedAudioCount=count;
  if(leagueFollow===target && !win.isDestroyed())win.webContents.send('league-audio-count',count);
}
function updateLeagueAudio(target){
  const {windowPid,voicePid}=leagueAudioSources(target,target.processes);
  setLeagueAudio(target,'window',windowPid);
  setLeagueAudio(target,'voice',voicePid);
  publishLeagueAudio(target);
}
function startLeagueAudioPoll(target){
  async function poll(){
    if(leagueFollow!==target)return;
    try{
      const processes=await listAudioProcesses(run);
      if(leagueFollow!==target)return;
      target.processes=processes;
    }catch{
      // Keep using the last process list if Windows temporarily cannot refresh it.
    }finally{
      if(leagueFollow===target){
        for(const [role,source] of target.audio){
          if(source.capture.lastError)setLeagueAudio(target,role,null);
        }
        updateLeagueAudio(target);
        target.audioTimer=setTimeout(poll,3000);
      }
    }
  }
  target.audioTimer=setTimeout(poll,1000);
}
async function processes(){
  if(process.platform==='win32'){
    const command="Get-Process | Where-Object MainWindowTitle | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress";
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true});
    return [].concat(JSON.parse(stdout.trim() || '[]')).map(p=>({id:p.Id,label:p.ProcessName+' · '+p.MainWindowTitle}));
  }
  const {stdout}=await run('ps',['-u',String(process.getuid()),'-o','pid=,comm=']);
  return stdout.trim().split('\n').map(line=>line.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean).map(m=>({id:Number(m[1]),label:m[2]}));
}
function handler(channel,fn){
  ipcMain.handle(channel,(e,...args)=>{
    if(e.sender!==win?.webContents || e.senderFrame!==e.sender.mainFrame || e.senderFrame.url!==ui) throw Error('Origem inválida.');
    return fn(...args);
  });
}
app.whenReady().then(async()=>{
  const updatesDirectory=path.join(app.getPath('userData'),'releases');
  const version=app.getVersion();
  let prepared, restarting=false;
  async function restart(executable){
    if(restarting)return;
    restarting=true;
    try{
      await markUpdateStartup(executable);
      stopCapture();
      app.relaunch({execPath:executable,args:[]});
      app.quit();
    }catch(error){
      restarting=false;
      throw error;
    }
  }
  protocol.handle('discstream',request=>{
    const url=new URL(request.url);
    if(url.host!=='app' || !['/index.html','/client.js','/style.css','/pcm.js','/lightone-icon.png'].includes(url.pathname))return new Response(null,{status:404});
    return net.fetch(pathToFileURL(path.join(__dirname,'ui',url.pathname)).href);
  });
  win=new BrowserWindow({title:'Lightone Party',icon:path.join(__dirname,'ui','lightone-icon.png'),width:1040,height:730,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  win.removeMenu();
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('render-process-gone',stopCapture);
  session.defaultSession.setDisplayMediaRequestHandler((req,cb)=>{
    const src=selected;selected=null;
    cb(req.frame===win.webContents.mainFrame && src ? {video:src} : {});
  });
  handler('sources',async(monitor)=>{
    const request=++sourceRequest;
    const windowsOnWindows=process.platform==='win32' && monitor!==true;
    const getSources=desktopCapturer.getSources({types:[monitor===true?'screen':'window'],thumbnailSize:{width:480,height:270}});
    const [electron,system,list]=await Promise.all([
      windowsOnWindows?getSources.catch(()=>[]):getSources,
      windowsOnWindows?listWindows(run).catch(()=>[]):[],
      monitor===true?processes().catch(()=>[]):[]
    ]);
    if(request!==sourceRequest)throw Error('A lista de janelas foi atualizada.');
    sources=mergeWindowSources(electron,system);
    monitorSources=monitor===true;
    pids=new Set(list.map(p=>p.id));
    return {windows:sources.map(s=>({id:s.id,label:s.name})),processes:list};
  });
  handler('source-preview',id=>{
    const thumbnail=sources.find(source=>source.id===id)?.thumbnail;
    return thumbnail && !thumbnail.isEmpty()?thumbnail.toDataURL():null;
  });
  handler('is-league-window',async id=>{
    if(process.platform!=='win32' || monitorSources || !sources.some(source=>source.id===id))return false;
    return Boolean(leagueWindow(await findWindowProcess(id,run).catch(()=>null)));
  });
  handler('select',async(id,pid,systemAudio,followLeague)=>{
    stopCapture();
    const generation=captureRequest;
    const source=sources.find(s=>s.id===id);
    if(!source)throw Error('Selecione a janela ou o monitor.');
    const monitor=monitorSources;
    const allAudio=systemAudio===true;
    if(monitor && !allAudio && !pids.has(pid))throw Error('Selecione a fonte de áudio.');
    if(!monitor){
      const request=sourceRequest;
      const owner=await findWindowProcess(id,run).catch(()=>null);
      if(request!==sourceRequest || generation!==captureRequest)throw Error('A seleção da janela foi encerrada.');
      if(followLeague===true && process.platform==='win32'){
        const identity=leagueWindow(owner);
        if(!identity)throw Error('A janela do LoL não está mais disponível. Selecione-a novamente.');
        leagueFollow={root:identity.root,activeId:source.id,activePid:owner.id,owners:new Map([[source.id,owner]]),audio:new Map(),processes:new Map()};
        setLeagueAudio(leagueFollow,'window',owner.id);
      }
      if(!Number.isSafeInteger(owner?.id) || owner.id<=0){
        selected=source;
        return {hasAudio:false,following:false};
      }
      pid=owner.id;
    }
    if(leagueFollow){
      selected=source;
      const audioCount=leagueFollow.audio.size;
      leagueFollow.publishedAudioCount=audioCount;
      startLeagueAudioPoll(leagueFollow);
      return {hasAudio:audioCount>0,following:true,audioCount};
    }
    let hasAudio=true;
    try{startAudio(pid,monitor && allAudio);}
    catch(error){
      if(monitor)throw error;
      hasAudio=false;
    }
    selected=source;
    return {hasAudio,following:false};
  });
  handler('league-next-window',async reopen=>{
    const target=leagueFollow;
    if(!target)return null;
    const windows=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0}});
    const visibleIds=new Set(windows.map(source=>source.id));
    for(const id of target.owners.keys())if(!visibleIds.has(id))target.owners.delete(id);
    const now=Date.now();
    const refresh=!target.lastScan || now-target.lastScan>=10000;
    const scan=windows.filter(source=>refresh || !target.owners.has(source.id)).map(source=>source.id);
    if(scan.length){
      const owners=await findWindowsProcesses(scan,run);
      if(leagueFollow!==target)return null;
      for(const id of scan)target.owners.set(id,owners.get(id) || null);
      if(refresh)target.lastScan=now;
    }
    const {current,preferred}=chooseLeagueWindow(target,windows,target.owners);
    if(leagueFollow!==target)return null;
    leagueCandidate=null;
    if(preferred && (reopen===true || preferred!==current)){
      const owner=await findWindowProcess(preferred.source.id,run).catch(()=>null);
      if(leagueFollow!==target)return null;
      const identity=leagueWindow(owner);
      if(identity?.root===target.root && identity.role===preferred.identity.role && owner.id===preferred.owner.id){
        leagueCandidate={source:preferred.source,owner,identity};
      }else target.owners.delete(preferred.source.id);
    }
    return {currentAvailable:Boolean(current),nextId:leagueCandidate?.source.id || null,nextRole:leagueCandidate?.identity.role};
  });
  function validLeagueCandidate(target,candidate,owner){
    const identity=leagueWindow(owner);
    return leagueFollow===target && owner?.id===candidate.owner.id &&
      identity?.root===target.root && identity.role===candidate.identity.role;
  }
  handler('league-arm-display',async id=>{
    const target=leagueFollow, candidate=leagueCandidate;
    if(!target || id!==candidate?.source.id)return false;
    const owner=await findWindowProcess(id,run).catch(()=>null);
    if(!validLeagueCandidate(target,candidate,owner))return false;
    selected=candidate.source;
    return true;
  });
  handler('league-clear-display',()=>{if(selected===leagueCandidate?.source)selected=null;});
  handler('commit-league-window',async id=>{
    const target=leagueFollow, candidate=leagueCandidate;
    if(!target || id!==candidate?.source.id)return null;
    leagueCandidate=null;
    const owner=await findWindowProcess(id,run).catch(()=>null);
    const identity=leagueWindow(owner);
    if(!validLeagueCandidate(target,candidate,owner))return null;
    target.activeId=id;
    target.activePid=owner.id;
    target.waiting=false;
    updateLeagueAudio(target);
    return {audioCount:target.audio.size,role:identity.role};
  });
  handler('league-idle',()=>{
    if(!leagueFollow)return;
    leagueFollow.waiting=true;
    updateLeagueAudio(leagueFollow);
  });
  handler('stop',stopCapture);
  let checking=false;
  let update={phase:app.isPackaged?'checking':'current'};
  const showUpdate=()=>{if(!win.isDestroyed())win.webContents.send('update-status',{installedVersion:version,...update});};
  function publishUpdate(phase,details={}){
    update={phase,...details};
    showUpdate();
  }
  function reportUpdateError(phase,version,message,error){
    console.warn(message,error);
    publishUpdate(phase,{version,diagnostics:inspect(error,{colors:false})});
  }
  handler('restart-update',async()=>{
    if(!prepared)return;
    try{await restart(prepared);}
    catch(error){reportUpdateError('restart-failed',update.version,'Could not restart update:',error);}
  });
  async function checkUpdate(){
    if(!app.isPackaged || checking || prepared)return;
    const previouslyCurrent=update.phase==='current';
    if(!previouslyCurrent)publishUpdate('checking');
    checking=true;
    let nextVersion;
    try{
      prepared=await prepareUpdate(updatesDirectory,version,process.platform,(available,cached)=>{
        nextVersion=available;
        if(!cached)publishUpdate('downloading',{version:nextVersion,received:0,total:0});
      },(received,total)=>{
        publishUpdate(received===total?'preparing':'downloading',{version:nextVersion,received,total});
      });
      if(prepared){
        const interrupted=await updateWasInterrupted(prepared);
        if(!previouslyCurrent && !interrupted && await updateWasConfirmed(prepared)){
          try{await restart(prepared);return;}
          catch(error){
            reportUpdateError('restart-failed',nextVersion,'Could not open confirmed update:',error);
            return;
          }
        }
        publishUpdate(interrupted?'restart-failed':'ready',{version:nextVersion});
      }else publishUpdate('current');
    }catch(error){
      if(nextVersion || !previouslyCurrent)reportUpdateError('failed',nextVersion,'Could not prepare update:',error);
      else console.warn('Could not check for updates:',error);
    }finally{checking=false;}
  }
  handler('retry-update',checkUpdate);
  win.webContents.on('did-finish-load',showUpdate);
  win.webContents.once('did-finish-load',async()=>{
    if(app.isPackaged){
      await confirmUpdateStartup(updatesDirectory,version).catch(error=>console.warn('Could not confirm update startup:',error));
    }
    await checkUpdate();
  });
  if(app.isPackaged)setInterval(checkUpdate,6*60*60*1000).unref();
  win.loadURL(ui);
});
app.on('window-all-closed',()=>{try{stopCapture();}finally{app.quit();}});
