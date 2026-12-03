const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('discstream',{
  sources:monitor=>ipcRenderer.invoke('sources',monitor),
  select:(id,pid)=>ipcRenderer.invoke('select',id,pid),
  stop:()=>ipcRenderer.invoke('stop'),
  restartUpdate:()=>ipcRenderer.invoke('restart-update'),
  onUpdateReady:callback=>ipcRenderer.on('update-ready',()=>callback()),
  onAudio:(callback)=>{
    const listener=(_,data)=>callback(data);
    ipcRenderer.on('pcm',listener);
    return ()=>ipcRenderer.removeListener('pcm',listener);
  },
  onError:callback=>ipcRenderer.on('capture-error',(_,reason)=>callback(reason))
});