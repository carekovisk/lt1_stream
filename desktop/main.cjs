const {app,BrowserWindow,ipcMain,desktopCapturer,session,protocol,net} = require('electron');
const path=require('node:path');
const {latestInstalled,prepareUpdate,launchUpdate}=require('./updater.cjs');
const {pathToFileURL}=require('node:url');
const {execFile}=require('node:child_process');
const run=require('node:util').promisify(execFile);
const ui='discstream://app/index.html';
protocol.registerSchemesAsPrivileged([{scheme:'discstream',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
let win, capture, health, selected, sources=[], pids=new Set();
function end(){
  clearInterval(health);
  const active=capture; capture=null;
  if(active) active.stop();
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
  let prepared;
  if(app.isPackaged){
    prepared=await latestInstalled(updatesDirectory,version);
    if(prepared){
      try{await launchUpdate(prepared);app.quit();return;}
      catch(error){console.warn('Could not launch prepared update:',error.message);prepared=null;}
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
  win.webContents.on('render-process-gone',()=>{selected=null;end();});
  session.defaultSession.setDisplayMediaRequestHandler((req,cb)=>{
    const src=selected;selected=null;
    cb(req.frame===win.webContents.mainFrame && src ? {video:src} : {});
  });
  handler('sources',async(monitor)=>{
    sources=await desktopCapturer.getSources({types:[monitor===true?'screen':'window'],thumbnailSize:{width:0,height:0}});
    const list=await processes();pids=new Set(list.map(p=>p.id));
    return {windows:sources.map(s=>({id:s.id,label:s.name})),processes:list};
  });
  handler('select',(id,pid)=>{
    end();
    selected=sources.find(s=>s.id===id);
    if(!selected || !pids.has(pid)){selected=null;throw Error('Selecione a janela e o processo do jogo.');}
    try{
      const {LoopbackCapture}=require('loopback-capture');
      capture=new LoopbackCapture();
      capture.start(pid,chunk=>{if(!win.isDestroyed()) win.webContents.send('pcm',chunk);});
      health=setInterval(()=>{if(capture?.lastError){const reason=capture.lastError;try{end();}finally{win.webContents.send('capture-error',reason);}}},1000);
    }catch(error){selected=null;end();throw error;}
  });
  handler('stop',()=>{selected=null;end();});
  handler('restart-update',async()=>{
    if(!prepared)return;
    await launchUpdate(prepared);
    app.quit();
  });
  if(app.isPackaged){
    let checking=false;
    const showUpdate=()=>{if(prepared && !win.isDestroyed())win.webContents.send('update-ready');};
    async function checkUpdate(){
      if(checking)return;
      checking=true;
      try{
        prepared=(await prepareUpdate(updatesDirectory,version)) || prepared;
        showUpdate();
      }catch(error){console.warn('Could not prepare update:',error.message);}
      finally{checking=false;}
    }
    win.webContents.on('did-finish-load',showUpdate);
    setTimeout(checkUpdate,5000).unref();
    setInterval(checkUpdate,6*60*60*1000).unref();
  }
  win.loadURL(ui);
});
app.on('window-all-closed',()=>{try{end();}finally{app.quit();}});