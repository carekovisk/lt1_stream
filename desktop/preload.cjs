const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('discstream',{
  sources:monitor=>ipcRenderer.invoke('sources',monitor),
  sourcePreview:id=>ipcRenderer.invoke('source-preview',id),
  isLeagueWindow:id=>ipcRenderer.invoke('is-league-window',id),
  select:(id,pid,systemAudio,followLeague)=>ipcRenderer.invoke('select',id,pid,systemAudio,followLeague),
  leagueNextWindow:reopen=>ipcRenderer.invoke('league-next-window',reopen),
  leagueArmDisplay:id=>ipcRenderer.invoke('league-arm-display',id),
  leagueClearDisplay:()=>ipcRenderer.invoke('league-clear-display'),
  commitLeagueWindow:id=>ipcRenderer.invoke('commit-league-window',id),
  leagueIdle:()=>ipcRenderer.invoke('league-idle'),
  stop:()=>ipcRenderer.invoke('stop'),
  restartUpdate:()=>ipcRenderer.invoke('restart-update'),
  retryUpdate:()=>ipcRenderer.invoke('retry-update'),
  onUpdateStatus:callback=>ipcRenderer.on('update-status',(_,status)=>callback(status)),
  onAudio:(callback)=>{
    const listener=(_,data)=>callback(data);
    ipcRenderer.on('pcm',listener);
    return ()=>ipcRenderer.removeListener('pcm',listener);
  },
  onLeagueAudio:callback=>{
    const listener=(_,role,data)=>callback(role,data);
    ipcRenderer.on('league-pcm',listener);
    return ()=>ipcRenderer.removeListener('league-pcm',listener);
  },
  onLeagueAudioCount:callback=>ipcRenderer.on('league-audio-count',(_,count)=>callback(count)),
  onError:callback=>ipcRenderer.on('capture-error',(_,reason)=>callback(reason))
});
