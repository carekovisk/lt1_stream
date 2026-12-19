'use strict';
const el=id=>document.getElementById(id);
function status(message,visible=false){
  const line=el('status');
  line.textContent=message;
  line.toggleAttribute('data-visible',visible && Boolean(message));
}
const desktop=window.discstream;
const firefox=!desktop && /Firefox\//.test(navigator.userAgent);
const sessions=new Map();
const watches=new Set();
let focusedWatch=null;
const streamLayout=el('streamLayout');
const layoutNames={grid:'Grid',list:'Lista',focus:'Foco'};
const nextLayout={grid:'list',list:'focus',focus:'grid'};
let baseLayout=['stacked','list'].includes(localStorage.getItem('streamLayout'))?'list':'grid';
streamLayout.onclick=()=>{
  const next=nextLayout[streamLayout.dataset.mode];
  if(next==='focus'){
    focusWatch(watches.values().next().value || null);
    return;
  }
  baseLayout=next;
  localStorage.setItem('streamLayout',baseLayout);
  focusWatch(null);
};
function focusWatch(watch){
  focusedWatch=watch;
  const mode=watch?'focus':baseLayout;
  streamLayout.dataset.mode=mode;
  const label='Layout '+layoutNames[mode]+'. Próximo: '+layoutNames[nextLayout[mode]]+'.';
  streamLayout.title=label;
  streamLayout.setAttribute('aria-label',label);
  el('streams').classList.toggle('is-focused',mode==='focus');
  el('streams').classList.toggle('is-stacked',mode==='list');
  el('room').classList.toggle('list-layout',mode==='list');
  for(const entry of watches){
    const focused=entry===watch;
    entry.tile.toggleAttribute('data-focused',focused);
    entry.picture.setAttribute('aria-pressed',String(focused));
  }
}
focusWatch(null);
const qualityProfiles={
  '480':{width:854,height:480,fps:30,bitrate:1000000},
  '720':{width:1280,height:720,fps:30,bitrate:2200000},
  '1080':{width:1920,height:1080,fps:30,bitrate:4000000},
  '1080-60':{width:1920,height:1080,fps:60,bitrate:6500000}
};
const quality=el('quality');
const savedQuality=localStorage.getItem('streamQuality');
if(Object.hasOwn(qualityProfiles,savedQuality))quality.value=savedQuality;
el('qualityField').hidden=firefox;
quality.onchange=()=>{
  localStorage.setItem('streamQuality',quality.value);
  for(const session of sessions.values())if(session.videoSender)updateQuality(session);
};
function updateQuality(session){
  session.qualityUpdate=(session.qualityUpdate || Promise.resolve()).then(async()=>{
    const sender=session.videoSender;
    const params=sender.getParameters();
    if(!params.encodings?.length)return;
    const profile=qualityProfiles[quality.value];
    const {width=0,height=0}=sender.track.getSettings();
    const scale=Math.max(1,Math.max(width,height)/profile.width,Math.min(width,height)/profile.height);
    Object.assign(params.encodings[0],{scaleResolutionDownBy:scale,maxFramerate:profile.fps,maxBitrate:profile.bitrate});
    await sender.setParameters(params);
  }).catch(()=>{
    if(session.pc.signalingState!=='closed')status('O navegador não conseguiu aplicar a qualidade selecionada.',true);
  });
  return session.qualityUpdate;
}
let socket, self, invite, members=[], iceServers=[], local, context, offAudio;
let roomName, roomSocketUrl, retryTimer, retryCount=0, joined=false, admitted=false;
let reconnectToken=crypto.randomUUID();
const uuid=/^#[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
el('nickname').value=localStorage.getItem('name') || '';
if(desktop){
  el('linkField').hidden=false; el('link').required=true; el('createRoom').hidden=false;
  el('link').value=localStorage.getItem('invite') || '';
}else{
  if(!uuid.test(location.hash)) history.replaceState(null,'','#'+crypto.randomUUID());
  invite=new URL(location.href);
  for(const example of document.querySelectorAll('.audio-picker-example'))example.src=example.dataset.src;
  const notice=el('notice'), close=el('closeNotice');
  notice.hidden=false;
  notice.classList.add('dismissible');
  close.hidden=false;
  close.onclick=()=>{
    notice.hidden=true;
    (el('room').hidden?el('nickname'):el('share')).focus();
  };
  if(firefox){
    el('edge').href='microsoft-edge:'+invite.href;
  }else{
    el('noticeTitle').textContent='Prefere usar o aplicativo?';
    el('noticeHint').hidden=true;
    el('edge').hidden=true;
  }
}
const roomSessionKey=()=> 'lightone:room:'+invite.hash.toLowerCase();
function readRoomSession(){
  if(desktop)return null;
  try{return JSON.parse(sessionStorage.getItem(roomSessionKey()));}
  catch{return null;}
}
function rememberRoom(){
  if(desktop || !roomName)return;
  const targets=Array.from(watches,({person,video})=>({id:person.id,name:person.name,presenceKey:person.presenceKey,
    muted:video.muted,volume:video.volume}));
  try{sessionStorage.setItem(roomSessionKey(),JSON.stringify({name:roomName,token:reconnectToken,targets}));}
  catch{}
}
let updateRequired=Boolean(desktop);
if(desktop){
  const dialog=el('updateNotice'), progress=el('updateProgress'), bytes=el('updateBytes');
  const restart=el('restartUpdate'), retry=el('retryUpdate');
  const details=el('updateDiagnostics'), errorOutput=el('updateError');
  const messages={
    checking:'Verificando se há uma atualização obrigatória.',
    downloading:'Baixando a atualização.',
    preparing:'Verificando os arquivos e preparando a nova versão.',
    ready:'Atualização pronta. Reinicie para usar o aplicativo.',
    'restart-failed':'Não foi possível abrir a nova versão. Tente reiniciar novamente.',
    failed:'Não foi possível concluir a atualização. Tente novamente.'
  };
  const format=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
  function showUpdate({version,phase,received=0,total=0,installedVersion,diagnostics}){
    if(installedVersion){
      const label=el('appVersion');
      label.textContent='v'+installedVersion;
      label.hidden=false;
    }
    updateRequired=phase!=='current';
    details.hidden=!diagnostics;
    errorOutput.textContent=diagnostics || '';
    if(!diagnostics)details.open=false;
    el('entry').inert=updateRequired;
    el('room').inert=updateRequired;
    if(!updateRequired){
      if(dialog.open)dialog.close();
      return;
    }
    if(socket && [WebSocket.CONNECTING,WebSocket.OPEN].includes(socket.readyState))socket.close();
    el('updateTitle').textContent=version?'Atualização obrigatória · '+version:'Atualização do Lightone Party';
    el('updateMessage').textContent=messages[phase];
    restart.hidden=phase!=='ready' && phase!=='restart-failed';
    retry.hidden=phase!=='failed';
    progress.hidden=phase!=='downloading' && phase!=='preparing';
    bytes.hidden=progress.hidden || !total;
    if(total){
      progress.value=Math.floor(received/total*100);
      bytes.textContent=progress.value+'% · '+format.format(received/1048576)+' de '+format.format(total/1048576)+' MB';
    }else progress.removeAttribute('value');
    if(!dialog.open)dialog.showModal();
  }
  dialog.addEventListener('cancel',event=>event.preventDefault());
  showUpdate({phase:'checking'});
  desktop.onUpdateStatus(showUpdate);
  retry.onclick=async()=>{
    retry.disabled=true;
    try{await desktop.retryUpdate();}
    catch{showUpdate({phase:'failed'});}
    finally{retry.disabled=false;}
  };
  restart.onclick=async()=>{
    restart.disabled=true;
    try{await desktop.restartUpdate();}
    catch{el('updateMessage').textContent='Não foi possível reiniciar. Tente novamente.';}
    finally{restart.disabled=false;}
  };
}
el('invite').onclick=async()=>{
  const link=invite.href;
  try{await navigator.clipboard.writeText(link);}
  catch{status(link,true);return;}
  if(el('status').textContent===link)status('');
  const confirmation=el('inviteCopied');
  if(!el('room').hidden && !confirmation.open)confirmation.showModal();
};
const toggleRoster=el('toggleRoster');
toggleRoster.onclick=()=>{
  const collapsed=el('room').classList.toggle('roster-collapsed');
  const label=collapsed?'Mostrar lista de participantes':'Recolher lista de participantes';
  toggleRoster.setAttribute('aria-expanded',String(!collapsed));
  toggleRoster.setAttribute('aria-label',label);
  toggleRoster.title=label;
  toggleRoster.firstElementChild.textContent=collapsed?'»':'«';
};
function setShareButton(live){
  const share=el('share');
  const label=live?'Encerrar transmissão':'Compartilhar tela';
  el('shareLabel').textContent=label;
  share.setAttribute('aria-label',label);
  share.title=label;
  share.toggleAttribute('data-live',live);
}
function send(message){if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify(message));}
function updateViewers(){
  const connected=new Set();
  for(const session of sessions.values()){
    if(session.upload && session.pc.connectionState==='connected')connected.add(session.peer);
  }
  const viewers=members.filter(person=>connected.has(person.id));
  el('viewerCount').textContent='Espectadores ('+viewers.length+')';
  el('noViewers').hidden=viewers.length>0;
  el('viewerList').replaceChildren(...viewers.map(person=>{
    const item=document.createElement('li');
    item.textContent=person.name;
    return item;
  }));
}
function discard(key){
  const s=sessions.get(key);
  if(!s)return;
  sessions.delete(key);s.pc.close();
  if(s.upload)updateViewers();
  if(s.watch?.session===key){
    const {watch}=s;
    watch.session=null;
    watch.video.srcObject=null;
    watch.picture.hidden=true;
    watch.audio.hidden=true;
    if(watches.has(watch))waitForReturn(watch);
  }
}
function waitForReturn(watch){
  watch.message.textContent='Aguardando a transmissão voltar…';
  watch.message.hidden=false;
  watch.returnTimer ??= setTimeout(()=>closeWatch(watch,true),30000);
}
function closeWatch(watch,notify=false){
  const key=watch.session;
  if(key && notify)send({type:'leave-stream',to:watch.person.id,session:key});
  watches.delete(watch);
  discard(key);
  clearTimeout(watch.returnTimer);
  if(focusedWatch===watch)focusWatch(null);
  watch.tile.remove();
  updateSelection();rememberRoom();
}
function addWatch(person, muted=Array.from(watches).some(w=>!w.video.muted && w.video.volume>0), volume=1){
  const tile=el('streamTile').content.firstElementChild.cloneNode(true);
  const video=tile.querySelector('video'), close=tile.querySelector('.close-stream');
  const picture=tile.querySelector('.stream-picture'), audio=tile.querySelector('.stream-audio');
  const mute=tile.querySelector('.stream-mute'), volumeControl=tile.querySelector('.stream-volume');
  const watch={person,tile,video,close,picture,audio,message:tile.querySelector('.stream-message'),session:null};
  tile.querySelector('h2').textContent=person.name;
  picture.setAttribute('aria-label','Destacar transmissão de '+person.name);
  picture.title='Alternar foco da transmissão';
  picture.onclick=()=>{
    focusWatch(focusedWatch===watch?null:watch);
    tile.scrollIntoView({block:'nearest'});
    if(video.paused)video.play().catch(()=>{});
  };
  video.muted=muted || !volume;
  video.volume=volume || 1;
  mute.setAttribute('aria-label','Silenciar transmissão de '+person.name);
  volumeControl.setAttribute('aria-label','Volume de '+person.name);
  function renderVolume(){
    const silent=video.muted;
    mute.setAttribute('aria-pressed',String(silent));
    mute.title=silent?'Ativar som':'Silenciar';
    volumeControl.value=silent?0:Math.round(video.volume*100);
  }
  function makeAudible(){
    for(const other of watches)if(other!==watch)other.video.muted=true;
    video.muted=false;
  }
  renderVolume();
  mute.onclick=()=>{
    if(video.muted){
      makeAudible();
      if(video.paused)video.play().catch(()=>{});
    }else video.muted=true;
    renderVolume();
  };
  volumeControl.oninput=()=>{
    const level=Number(volumeControl.value)/100;
    if(level){
      video.volume=level;
      makeAudible();
      if(video.paused)video.play().catch(()=>{});
    }else video.muted=true;
    renderVolume();
  };
  video.onvolumechange=()=>{
    if(!watches.has(watch))return;
    renderVolume();
    if(!video.muted && video.volume>0)makeAudible();
    rememberRoom();
  };
  video.onplaying=()=>{
    if(watch.session && video.srcObject){
      clearTimeout(watch.returnTimer);
      watch.returnTimer=null;
    }
  };
  close.setAttribute('aria-label','Fechar transmissão de '+person.name);
  close.title='Fechar transmissão';
  close.onclick=()=>{
    closeWatch(watch,true);
    const row=el('members').querySelector('button[data-peer="'+CSS.escape(watch.person.id)+'"]');
    (row || el('share')).focus({preventScroll:true});
  };
  watches.add(watch);
  el('streams').append(tile);
  updateSelection();
  return watch;
}
function connectWatch(watch,person){
  watch.person=person;
  if(!watch.returnTimer)watch.message.textContent='Conectando à transmissão…';
  const key=crypto.randomUUID();
  watch.session=key;
  makePeer(person.id,key,false).watch=watch;
  send({type:'watch',to:person.id,session:key});
}
function watch(person){
  if(!joined)return;
  const existing=Array.from(watches).find(w=>w.person.id===person.id);
  if(existing){
    if(focusedWatch)focusWatch(existing);
    (existing.picture.hidden?existing.close:existing.picture).focus({preventScroll:true});
    return;
  }
  const added=addWatch(person);
  if(focusedWatch)focusWatch(added);
  connectWatch(added,person);
  rememberRoom();
}
function restoreWatches(){
  for(const watch of watches){
    const person=members.find(member=>member.id===watch.person.id);
    if(watch.session){
      if(person?.live)continue;
      if(person || !watch.person.presenceKey){closeWatch(watch);continue;}
      discard(watch.session);
    }
    const target=person?.live?person:members.find(member=>member.live && member.id!==self &&
      watch.person.presenceKey && member.presenceKey===watch.person.presenceKey &&
      !Array.from(watches).some(other=>other!==watch && other.person.id===member.id));
    if(target)connectWatch(watch,target);
  }
  updateSelection();rememberRoom();
}
function makePeer(peer,key,upload){
  const pc=new RTCPeerConnection({iceServers});
  const s={pc,peer,queue:[],upload};sessions.set(key,s);
  pc.onicecandidate=({candidate})=>{if(candidate && sessions.get(key)===s)send({type:'ice',to:peer,session:key,data:candidate});};
  pc.ontrack=event=>{
    if(s.watch?.session!==key || event.track.kind!=='video')return;
    const {video,picture,audio,message}=s.watch;
    const [media]=event.streams;
    video.srcObject=media;picture.hidden=false;audio.hidden=false;message.hidden=true;
    video.play().catch(error=>{
      if(error.name!=='NotAllowedError' || s.watch.session!==key)return;
      video.muted=true;
      video.play().catch(()=>{});
    });
  };
  pc.onconnectionstatechange=()=>{
    if(sessions.get(key)!==s)return;
    if(upload)updateViewers();
    if(pc.connectionState==='failed'){
      if(s.watch){
        status('Falha na conexão com '+s.watch.person.name+'. Clique no LIVE para tentar novamente.',true);
        closeWatch(s.watch,true);
      }else discard(key);
    }
  };
  return s;
}
function updateSelection(){
  const selected=new Set(Array.from(watches,w=>w.person.id));
  for(const row of el('members').querySelectorAll('button[data-peer]')){
    row.setAttribute('aria-pressed',String(selected.has(row.dataset.peer)));
  }
  el('streams').hidden=!watches.size;
  streamLayout.hidden=!watches.size;
  el('empty').hidden=Boolean(watches.size);
  el('player').classList.toggle('has-streams',Boolean(watches.size));
  const available=members.some(p=>p.live && p.id!==self);
  const ownLive=members.some(p=>p.live && p.id===self);
  el('emptyTitle').textContent=available?'Escolha uma transmissão':ownLive?'Sua janela está ao vivo':'Nenhuma transmissão ao vivo';
  el('emptyHint').textContent=available?'Clique em alguém com o selo LIVE na lista.':ownLive?'Os participantes podem clicar no seu nome para assistir.':'Compartilhe sua tela para começar.';
}
function draw(){
  const list=el('members');
  const focusedPeer=document.activeElement?.dataset.peer;
  list.replaceChildren();
  el('count').textContent=String(members.length);
  const sorted=[...members].sort((a,b)=>Number(b.live)-Number(a.live) || a.name.localeCompare(b.name,'pt-BR'));
  for(const person of sorted){
    const item=document.createElement('li');
    const clickable=person.live && person.id!==self;
    const row=document.createElement(clickable?'button':'div');
    row.className='member';
    row.title=person.name+(person.live?' · Ao vivo':'');
    if(clickable){
      row.dataset.peer=person.id;
      row.setAttribute('aria-label','Assistir à transmissão de '+person.name);
      row.onclick=()=>watch(person);
    }
    const avatar=document.createElement('span');
    const hue=Array.from(person.id).reduce((sum,c)=>sum+c.charCodeAt(0),0)%6;
    avatar.className='avatar tone-'+hue;
    avatar.setAttribute('aria-hidden','true');
    avatar.textContent=Array.from(person.name.trim())[0]?.toLocaleUpperCase('pt-BR') || '•';
    const name=document.createElement('span');
    name.className='member-name';name.textContent=person.name;name.title=person.name;
    row.append(avatar,name);
    if(person.id===self){
      const me=document.createElement('small');me.textContent='você';row.append(me);
    }
    if(person.live){
      const badge=document.createElement('b');badge.className='live';badge.textContent='LIVE';row.append(badge);
    }
    item.append(row);list.append(item);
    if(clickable && person.id===focusedPeer)row.focus({preventScroll:true});
  }
  for(const [key,s] of sessions){
    if(s.upload && !members.some(person=>person.id===s.peer))discard(key);
  }
  updateSelection();
}
// Opus stereo and bitrate are preferences advertised by the receiving peer.
function gameAudioAnswer(answer){
  if(typeof answer?.sdp!=='string')return answer;
  const sdp=answer.sdp.split(/(?=^m=)/m).map(section=>{
    if(!section.startsWith('m=audio '))return section;
    const opus=section.match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/im);
    if(!opus)return section;
    const payload=opus[1];
    const fmtp=new RegExp('^a=fmtp:'+payload+' ([^\\r\\n]*)','m');
    const existing=section.match(fmtp);
    const options=new Map((existing?.[1] || '').split(';').filter(Boolean).map(option=>{
      const [key,value]=option.trim().split('=');
      return [key,value];
    }));
    options.set('stereo','1');
    options.set('maxaveragebitrate','128000');
    options.set('usedtx','0');
    const line='a=fmtp:'+payload+' '+[...options].map(([key,value])=>value===undefined?key:key+'='+value).join(';');
    if(existing)return section.replace(fmtp,line);
    return section.replace(opus[0],opus[0].replace(/\r?$/,match=>match+'\n'+line+match));
  }).join('');
  return {type:answer.type,sdp};
}
async function message(m,connection){
  if(m.type==='joined'){
    joined=true;admitted=true;retryCount=0;rememberRoom();
    self=m.id;iceServers=m.iceServers;el('entry').hidden=true;el('room').hidden=false;el('invite').hidden=false;
    if(local)send({type:'live',value:true});
    status('Você entrou na sala.');return;
  }
  if(m.type==='members'){
    members=m.members;draw();updateViewers();
    restoreWatches();
    return;
  }
  let s=sessions.get(m.session);
  const reply=(type,data)=>{if(socket===connection)send({type,data,to:m.from,session:m.session});};
  if(m.type==='watch'){
    if(!local || s)return;
    for(const [k,existing] of sessions)if(existing.upload && existing.peer===m.from)discard(k);
    s=makePeer(m.from,m.session,true);
    for(const track of local.getTracks().filter(track=>track.readyState==='live')){
      const sender=s.pc.addTrack(track,local);
      if(track.kind==='video')s.videoSender=sender;
    }
    await s.pc.setLocalDescription(await s.pc.createOffer());
    if(s.videoSender)await updateQuality(s);
    reply('offer',s.pc.localDescription);return;
  }
  if(!s || s.peer!==m.from)return;
  if(m.type==='leave-stream'){
    if(s.watch)closeWatch(s.watch);
    else discard(m.session);
    return;
  }
  if(m.type==='ice'){
    if(s.pc.remoteDescription)await s.pc.addIceCandidate(m.data);else s.queue.push(m.data);
    return;
  }
  if((m.type==='offer' && !s.upload) || (m.type==='answer' && s.upload)){
    await s.pc.setRemoteDescription(m.type==='answer'?gameAudioAnswer(m.data):m.data);
    for(const candidate of s.queue.splice(0))await s.pc.addIceCandidate(candidate);
    if(m.type==='offer'){await s.pc.setLocalDescription(await s.pc.createAnswer());reply('answer',s.pc.localDescription);}
  }
}
el('entry').onsubmit=event=>{
  event.preventDefault();
  joinRoom(false);
};
if(desktop)el('createRoom').onclick=()=>joinRoom(true);
function joinRoom(creating){
  if(updateRequired)return;
  const name=el('nickname').value.trim();
  if(!name){
    status('Informe seu nome para continuar.',true);
    el('nickname').focus();return;
  }
  if(socket && [WebSocket.CONNECTING,WebSocket.OPEN].includes(socket.readyState))return;
  try{
    if(desktop){
      invite=new URL(creating?'https://lightone.party/#'+crypto.randomUUID():el('link').value);
      if(!uuid.test(invite.hash) || (invite.protocol!=='https:' && !(invite.protocol==='http:' && ['localhost','127.0.0.1'].includes(invite.hostname))))throw Error('Cole o link HTTPS completo da sala.');
      el('link').value=invite.href;localStorage.setItem('invite',invite.href);
    }
    localStorage.setItem('name',name);
    enterRoom(name);
  }catch(e){status(e.message,true);}
}
function enterRoom(name){
  roomSocketUrl=new URL('/room/'+invite.hash.slice(1),invite);
  roomSocketUrl.protocol=invite.protocol==='https:'?'wss:':'ws:';
  roomName=name;
  connectRoom();
}
function connectRoom(){
  if(updateRequired){
    returnToEntry();
    return;
  }
  const connection=new WebSocket(roomSocketUrl);
  socket=connection;
  for(const button of el('entry').querySelectorAll('button'))button.disabled=true;
  const handshake=setTimeout(()=>{if(connection===socket && !joined)connection.close();},12000);
  connection.onopen=()=>connection.send(JSON.stringify({type:'join',name:roomName,reconnectToken}));
  let pending=Promise.resolve();
  connection.onmessage=event=>{
    pending=pending.then(()=>{
      if(socket!==connection || connection.readyState!==WebSocket.OPEN)return;
      const update=JSON.parse(event.data);
      if(update.type==='joined')clearTimeout(handshake);
      return message(update,connection);
    }).catch(error=>{if(socket===connection && connection.readyState===WebSocket.OPEN)status(error.message,true);});
  };
  connection.onclose=()=>{
    clearTimeout(handshake);
    if(socket!==connection)return;
    joined=false;
    for(const key of sessions.keys())discard(key);
    members=[];draw();updateViewers();
    if(updateRequired || !admitted){
      returnToEntry();
      return;
    }
    status('Conexão interrompida. Reconectando à sala…',true);
    const delay=Math.min(1000*2**Math.min(retryCount++,4),15000);
    retryTimer=setTimeout(connectRoom,delay);
  };
}
function returnToEntry(){
  clearTimeout(retryTimer);retryCount=0;roomName=null;roomSocketUrl=null;admitted=false;
  for(const watch of watches)closeWatch(watch);
  if(!desktop){try{sessionStorage.removeItem(roomSessionKey());}catch{}}
  if(el('inviteCopied').open)el('inviteCopied').close();
  if(el('shareMode').open)el('shareMode').close();
  if(el('audioReminder').open)el('audioReminder').close();
  if(el('leagueFollowChoice').open)el('leagueFollowChoice').close('cancel');
  if(el('picker').open)el('picker').close('cancel');
  stopShare();el('room').hidden=true;el('invite').hidden=true;el('entry').hidden=false;
  for(const button of el('entry').querySelectorAll('button'))button.disabled=false;
  status('Não foi possível conectar à sala. Tente entrar novamente.',true);
}
function choose(options,id){
  el(id).replaceChildren(...options.map(o=>new Option(id==='windowList'?o.label:o.label+' ('+o.id+')',o.id)));
}
async function chooseLeagueFollow(){
  const dialog=el('leagueFollowChoice');
  dialog.returnValue='cancel';
  const decision=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true}));
  dialog.showModal();
  const choice=await decision;
  if(choice==='cancel')throw Error('Seleção cancelada.');
  return choice==='follow';
}
async function nativeCapture(monitor){
  el('sourceKind').textContent=monitor?'Monitor':'Janela';
  el('pickerTitle').textContent=monitor?'Compartilhar tela inteira':'Compartilhar aplicativo';
  const systemAudio=el('systemAudio'), systemAudioHint=el('systemAudioHint');
  el('systemAudioOption').hidden=!monitor;
  systemAudio.checked=false;
  setSystemAudioMessage();
  el('pickerHint').hidden=!monitor;

  const windows=el('windowList'), audio=el('processList'), confirm=el('confirm'), hint=el('audioMatch');
  el('processLabel').hidden=!monitor;
  audio.parentElement.hidden=!monitor;
  const dialog=el('picker'), refresh=el('refreshWindows');dialog.returnValue='cancel';
  dialog.classList.toggle('picker-full-screen',monitor);
  const previewImage=el('sourcePreviewImage'), previewMessage=el('sourcePreviewMessage');
  el('sourcePreviewTitle').textContent=monitor?'Prévia do monitor':'Prévia da janela';
  previewImage.alt=monitor?'Imagem do monitor selecionado':'Imagem da janela selecionada';
  let previewRequest=0, active=true, refreshing=false;
  function resetPreview(message){
    previewRequest++;
    previewImage.hidden=true;
    previewImage.removeAttribute('src');
    previewMessage.textContent=message;
    previewMessage.hidden=false;
  }
  async function showSourcePreview(){
    const source=windows.value;
    resetPreview(source?'Carregando prévia…':monitor?'Selecione um monitor.':'Selecione uma janela.');
    if(!source)return;
    const request=previewRequest;
    const image=await desktop.sourcePreview(source).catch(()=>null);
    if(!active || request!==previewRequest)return;
    if(!image){previewMessage.textContent=monitor?'Prévia indisponível para este monitor.':'Prévia indisponível para esta janela.';return;}
    previewImage.src=image;
    previewImage.hidden=false;
    previewMessage.hidden=true;
  }
  function setAudio(pid){
    audio.value=monitor && !systemAudio.checked?pid:'';
    audio.disabled=!monitor || refreshing || systemAudio.checked;
    confirm.disabled=refreshing || !windows.value || (monitor && !systemAudio.checked && !audio.value);
  }
  audio.onchange=()=>{
    setAudio(audio.value);
  };
  windows.onchange=()=>{
    showSourcePreview();
    setAudio(audio.value);
  };
  function setSystemAudioMessage(){
    const enabled=systemAudio.checked;
    systemAudioHint.setAttribute('aria-hidden',String(!enabled));
    if(enabled)systemAudio.setAttribute('aria-describedby','systemAudioHint');
    else systemAudio.removeAttribute('aria-describedby');
  }
  systemAudio.onchange=()=>{
    setSystemAudioMessage();
    setAudio(audio.value);
  };
  refresh.onclick=async()=>{
    const source=windows.value, pid=audio.value;
    refreshing=true;
    for(const control of [refresh,windows,audio,confirm])control.disabled=true;
    hint.textContent='Atualizando lista…';hint.hidden=false;
    resetPreview('Atualizando lista…');
    try{
      const choices=await desktop.sources(monitor);
      if(!active || !dialog.open)return;
      choose(choices.windows,'windowList');choose(choices.processes,'processList');
      if(choices.windows.some(option=>option.id===source))windows.value=source;
      showSourcePreview();
      if(!windows.value){
        hint.textContent=monitor?'Nenhum monitor disponível.':'Nenhuma janela disponível. Abra o jogo e atualize a lista.';
        return;
      }
      setAudio(pid);hint.hidden=true;
    }catch{
      if(!active || !dialog.open)return;
      windows.replaceChildren();audio.replaceChildren();
      resetPreview('Prévia indisponível.');
      hint.textContent='Não foi possível carregar a lista. Tente atualizar novamente.';
    }finally{
      if(active){
        refreshing=false;
        refresh.disabled=false;windows.disabled=false;
        setAudio(audio.value);
      }
    }
  };
  windows.replaceChildren();audio.replaceChildren();
  const decision=new Promise(resolve=>dialog.addEventListener('close',()=>{active=false;resetPreview('');resolve(dialog.returnValue);},{once:true}));
  dialog.showModal();
  refresh.onclick();
  if(await decision!=='ok')throw Error('Seleção cancelada.');
  const sourceId=windows.value;
  const isLeague=!monitor && await desktop.isLeagueWindow(sourceId).catch(()=>false);
  const follow=isLeague && await chooseLeagueFollow();
  context=new AudioContext({sampleRate:48000});
  await context.resume();
  await context.audioWorklet.addModule('pcm.js');
  const dest=context.createMediaStreamDestination();
  const createNode=()=>new AudioWorkletNode(context,'game-audio',{numberOfInputs:0,outputChannelCount:[2]});
  const forward=(node,data)=>{
    const bytes=new Uint8Array(data);node.port.postMessage(bytes.buffer,[bytes.buffer]);
  };
  let mix;
  if(follow){
    mix=new Map();
    for(const role of ['window','voice']){
      const node=createNode(), gain=context.createGain();
      node.connect(gain);gain.connect(dest);
      mix.set(role,{node,gain});
    }
    offAudio=desktop.onLeagueAudio((role,data)=>{
      const input=mix.get(role);
      if(input)forward(input.node,data);
    });
  }else{
    const node=createNode();node.connect(dest);
    offAudio=desktop.onAudio(data=>forward(node,data));
  }
  const {hasAudio,following,audioCount}=await desktop.select(sourceId,monitor && !systemAudio.checked?Number(audio.value):null,monitor && systemAudio.checked,follow);
  if(following){
    leagueFollow={hasAudio,waiting:false,mix};
    setLeagueAudioCount(audioCount);
  }
  const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:60}},audio:false});
  if(hasAudio || following){
    const track=dest.stream.getAudioTracks()[0];
    track.enabled=leagueFollow?.hasAudio ?? hasAudio;
    stream.addTrack(track);
  }
  return stream;
}
let audioSource, pendingMonitor, leagueFollow;

function setLeagueAudioCount(count){
  if(!leagueFollow)return;
  const previous=leagueFollow.hasAudio;
  const hasAudio=count>0;
  leagueFollow.hasAudio=hasAudio;
  // Keep the sum within the PCM range while both sources are active.
  for(const {gain} of leagueFollow.mix.values())gain.gain.value=count>1?0.5:1;
  for(const track of local?.getAudioTracks() || [])track.enabled=hasAudio;
  if(local && previous!==hasAudio){
    if(hasAudio)el('audioNotice').hidden=true;
    else reportAudioLoss();
  }
}
desktop?.onLeagueAudioCount(setLeagueAudioCount);

function replaceLeagueVideo(stream,next){
  const previous=stream.getVideoTracks()[0];
  stream.removeTrack(previous);
  stream.addTrack(next);
  previous.stop();
  for(const [key,connection] of sessions){
    if(!connection.videoSender)continue;
    connection.videoReplacement=(connection.videoReplacement || Promise.resolve()).then(async()=>{
      if(sessions.get(key)!==connection || local!==stream || stream.getVideoTracks()[0]!==next)return;
      try{await connection.videoSender.replaceTrack(next);}
      catch{
        if(sessions.get(key)!==connection || local!==stream || stream.getVideoTracks()[0]!==next)return;
        connection.pc.removeTrack(connection.videoSender);
        connection.videoSender=connection.pc.addTrack(next,stream);
        await connection.pc.setLocalDescription(await connection.pc.createOffer());
        send({type:'offer',to:connection.peer,session:key,data:connection.pc.localDescription});
      }
      updateQuality(connection);
    }).catch(()=>{
      if(sessions.get(key)===connection)status('Não foi possível trocar o vídeo para um espectador.',true);
    });
  }
}
function showLeagueWaiting(stream){
  const follow=leagueFollow;
  if(!follow || follow.waiting || local!==stream)return;
  follow.waiting=true;
  desktop.leagueIdle().catch(()=>{});
  const message='Aguardando uma janela do LoL…';
  status(message);
  const canvas=document.createElement('canvas');
  const {width=640,height=360}=stream.getVideoTracks()[0].getSettings();
  canvas.width=width;canvas.height=height;
  const drawing=canvas.getContext('2d');
  const paint=()=>{
    drawing.fillStyle='#141518';drawing.fillRect(0,0,width,height);
    drawing.fillStyle='#eef0f5';drawing.font=Math.round(height*0.058)+'px Segoe UI, sans-serif';
    drawing.textAlign='center';drawing.textBaseline='middle';drawing.fillText(message,width/2,height/2,width*0.9);
  };
  const [waiting]=canvas.captureStream(1).getVideoTracks();
  paint();
  follow.frameTimer=setInterval(paint,1000);
  replaceLeagueVideo(stream,waiting);
}
function watchLocalVideo(stream,video){
  video.onended=()=>{
    if(local!==stream || stream.getVideoTracks()[0]!==video)return;
    if(leagueFollow){showLeagueWaiting(stream);return;}
    stopShare();
    status('A captura de vídeo foi encerrada pela fonte ou pelo navegador. Compartilhe novamente para voltar ao vivo.',true);
  };
}
function openLeagueCapture(request){
  let timeout,timedOut=false;
  const deadline=new Promise((_,reject)=>{
    timeout=setTimeout(()=>{timedOut=true;reject(Error('A captura não respondeu.'));},8000);
  });
  const capture=request.then(stream=>{
    if(timedOut)stream.getTracks().forEach(track=>track.stop());
    return stream;
  });
  return Promise.race([capture,deadline]).finally(()=>clearTimeout(timeout));
}
async function waitForLeagueVideo(track){
  if(track?.readyState!=='live')throw Error('A janela não entregou vídeo.');
  if(!track.muted)return;
  let timeout,unmute,end;
  try{
    await new Promise((resolve,reject)=>{
      unmute=resolve;
      end=()=>reject(Error('A janela fechou durante a captura.'));
      track.addEventListener('unmute',unmute,{once:true});
      track.addEventListener('ended',end,{once:true});
      timeout=setTimeout(()=>reject(Error('A janela ainda não entregou vídeo.')),8000);
      if(!track.muted)resolve();
    });
  }finally{
    clearTimeout(timeout);
    track.removeEventListener('unmute',unmute);
    track.removeEventListener('ended',end);
  }
}
function followLeagueWindows(stream,follow){
  const active=()=>local===stream && leagueFollow===follow;
  const captureNotice=el('leagueCaptureNotice'), retry=el('leagueRetry');
  async function poll(manual=false){
    if(!active() || follow.busy)return;
    follow.busy=true;
    retry.disabled=true;
    let incoming,choice,displayArmed=false;
    try{
      choice=manual?follow.failedChoice:await desktop.leagueNextWindow(follow.waiting);
      if(!active() || !choice)return;
      if(!choice.currentAvailable)showLeagueWaiting(stream);
      if(!choice.nextId){
        follow.failedChoice=null;
        captureNotice.hidden=true;
        if(follow.waiting)status('O Lightone ainda não encontrou uma janela do LoL disponível para captura.',true);
        return;
      }
      status(choice.nextRole==='game'?'Abrindo a janela da partida do LoL…':'Abrindo a janela do cliente do LoL…');
      if(manual){
        displayArmed=await desktop.leagueArmDisplay(choice.nextId);
        if(!active())return;
        if(!displayArmed)throw Error('A janela do LoL mudou.');
        incoming=await openLeagueCapture(navigator.mediaDevices.getDisplayMedia({
          video:{displaySurface:'window',frameRate:{ideal:60}},audio:false
        }));
      }else{
        incoming=await openLeagueCapture(navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{
          chromeMediaSource:'desktop',chromeMediaSourceId:choice.nextId,maxFrameRate:60
        }}}));
      }
      if(!active())return;
      const [video]=incoming.getVideoTracks();
      await waitForLeagueVideo(video);
      if(!active() || video?.readyState!=='live')return;
      const resumed=await desktop.commitLeagueWindow(choice.nextId);
      if(!active() || !resumed || video.readyState!=='live')return;
      follow.failedChoice=null;
      captureNotice.hidden=true;
      follow.waiting=false;
      setLeagueAudioCount(resumed.audioCount);
      clearInterval(follow.frameTimer);
      watchLocalVideo(stream,video);
      replaceLeagueVideo(stream,video);
      incoming=null;
      if(resumed.audioCount){
        el('audioNotice').hidden=true;
        status(resumed.role==='game'?'Transmitindo a partida do LoL.':'Transmitindo o cliente do LoL.');
      }else showAudioNotice('O sistema não disponibilizou o áudio desta janela do LoL.');
    }catch{
      if(active() && choice?.nextId){
        follow.failedChoice=choice;
        const source=choice.nextRole==='game'?'a partida':'o cliente';
        el('leagueCaptureMessage').textContent='O Lightone encontrou '+source+' do LoL, mas a captura de vídeo não abriu.';
        captureNotice.hidden=false;
      }
    }finally{
      if(displayArmed)desktop.leagueClearDisplay().catch(()=>{});
      incoming?.getTracks().forEach(track=>track.stop());
      if(active()){
        follow.busy=false;
        retry.disabled=false;
        follow.timer=setTimeout(poll,follow.failedChoice?5000:2000);
      }
    }
  }
  retry.onclick=()=>{
    if(!active() || follow.busy || !follow.failedChoice)return;
    clearTimeout(follow.timer);
    void poll(true);
  };
  follow.timer=setTimeout(poll,1000);
}

function captureGameWindow(keepFocus=false){
  const options={
    video:{displaySurface:'window',frameRate:{ideal:60}},
    audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false,channelCount:{ideal:2}},
    windowAudio:'window',systemAudio:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
  };
  if(keepFocus && typeof CaptureController==='function'){
    const controller=new CaptureController();
    controller.setFocusBehavior?.('no-focus-change');
    options.controller=controller;
  }
  return navigator.mediaDevices.getDisplayMedia(options);
}
function pickGameAudio(){
  const dialog=el('gameAudioDialog');
  return new Promise((resolve,reject)=>{
    let requested=false;
    dialog.onclose=()=>{if(!requested)reject(Error('Seleção cancelada.'));};
    el('cancelGameAudio').onclick=()=>dialog.close();
    el('pickGameAudio').onclick=()=>{
      requested=true;
      dialog.close();
      try{resolve(captureGameWindow(true));}catch(error){reject(error);}
    };
    dialog.showModal();
  });
}
function stopShare(){
  clearTimeout(leagueFollow?.timer);
  clearInterval(leagueFollow?.frameTimer);
  leagueFollow=null;
  el('leagueCaptureNotice').hidden=true;
  el('leagueRetry').onclick=null;
  el('audioNotice').hidden=true;
  if(el('gameAudioDialog').open)el('gameAudioDialog').close();
  pendingMonitor?.getTracks().forEach(track=>track.stop());pendingMonitor=null;
  el('preview').srcObject=null;el('preview').hidden=true;el('viewers').hidden=true;el('viewers').open=false;
  audioSource?.getTracks().forEach(track=>track.stop());audioSource=null;
  const previous=local;local=null;
  previous?.getTracks().forEach(t=>t.stop());
  if(offAudio){offAudio();offAudio=null;}
  if(context){context.close().catch(()=>{});context=null;}
  desktop?.stop().catch(e=>status(e.message,true));
  for(const [key,s] of sessions)if(s.upload)discard(key);
  if(previous && joined)send({type:'live',value:false});
  setShareButton(false);
}
el('closeAudioNotice').onclick=()=>{
  el('audioNotice').hidden=true;
  el('share').focus({preventScroll:true});
};
function showAudioNotice(message){
  status('');
  el('audioNotice').hidden=false;
  el('audioNoticeHint').textContent=message;
}
function reportAudioLoss(){
  showAudioNotice('O áudio da fonte foi interrompido.');
}
desktop?.onError(reason=>{
  if(leagueFollow)return;
  if(local?.getVideoTracks()[0]?.readyState==='live'){
    local.getAudioTracks().forEach(track=>track.stop());
    reportAudioLoss();
    return;
  }
  stopShare();status('Falha na captura de áudio: '+reason,true);
});
const shareModeDialog=el('shareMode');
let shareModeBackdropPressed=false;
function isShareModeBackdrop(event){
  if(event.target!==shareModeDialog)return false;
  const {left,right,top,bottom}=shareModeDialog.getBoundingClientRect();
  return event.clientX<left || event.clientX>right || event.clientY<top || event.clientY>bottom;
}
shareModeDialog.addEventListener('pointerdown',event=>{
  shareModeBackdropPressed=isShareModeBackdrop(event);
});
shareModeDialog.addEventListener('click',event=>{
  if(shareModeBackdropPressed && isShareModeBackdrop(event))shareModeDialog.close();
  shareModeBackdropPressed=false;
});
el('share').onclick=()=>{
  if(local){stopShare();status('Compartilhamento encerrado.');return;}
  if(!joined)return;
  if(firefox){el('notice').hidden=false;el('notice').scrollIntoView();status('Use o Edge no Windows ou baixe o aplicativo para transmitir com áudio.');return;}
  shareModeBackdropPressed=false;
  shareModeDialog.showModal();
};
function selectShareMode(monitor){
  el('shareMode').close();
  if(monitor || desktop){
    startShare(monitor);
    return;
  }
  el('audioReminder').showModal();
}
el('wholeScreen').onclick=()=>selectShareMode(true);
el('singleApp').onclick=()=>selectShareMode(false);
el('audioOk').onclick=()=>{
  if(!el('audioReminder').open)return;
  el('audioReminder').close();
  startShare(false);
};
async function startShare(monitor){
  if(!joined)return;
  el('share').disabled=true;
  const roomAtStart=roomSocketUrl;
  const checkRoom=()=>{
    if(roomSocketUrl!==roomAtStart)throw Error('Entre novamente na sala.');
  };
  try{
    if(desktop){
      local=await nativeCapture(monitor);
    }else if(monitor){
      pendingMonitor=await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:'monitor',frameRate:{ideal:60}},audio:false,
        systemAudio:'exclude',surfaceSwitching:'exclude'
      });
      checkRoom();
      const monitorTrack=pendingMonitor.getVideoTracks()[0];
      if(monitorTrack?.getSettings().displaySurface!=='monitor')throw Error('Selecione um monitor na aba de tela inteira.');
      monitorTrack.onended=()=>stopShare();
      audioSource=await pickGameAudio();
      checkRoom();
      const gameAudio=audioSource.getAudioTracks()[0];
      if(audioSource.getVideoTracks()[0]?.getSettings().displaySurface!=='window')throw Error('Selecione a janela do jogo para compartilhar seu áudio.');
      if(!pendingMonitor || monitorTrack.readyState==='ended')throw Error('A captura do monitor foi interrompida.');
      if(gameAudio?.readyState==='live')pendingMonitor.addTrack(gameAudio);
      else{
        audioSource.getTracks().forEach(track=>track.stop());
        audioSource=null;
      }
      local=pendingMonitor;pendingMonitor=null;
    }else{
      local=await captureGameWindow();
      if(local.getVideoTracks()[0]?.getSettings().displaySurface!=='window')throw Error('Selecione a janela do jogo.');
    }
    checkRoom();
    const stream=local;
    const video=stream.getVideoTracks()[0], audio=stream.getAudioTracks()[0];
    if(video?.readyState!=='live')throw Error('A fonte de vídeo foi encerrada. Escolha a janela ou o monitor novamente.');
    el('preview').srcObject=stream;el('preview').hidden=false;el('viewers').hidden=false;updateViewers();
    if(audio){
      audio.contentHint='music';
      audio.onended=()=>{if(local===stream && stream.getVideoTracks()[0]?.readyState==='live')reportAudioLoss();};
    }
    watchLocalVideo(stream,video);
    if(leagueFollow)followLeagueWindows(stream,leagueFollow);
    if(joined)send({type:'live',value:true});
    setShareButton(true);
    if(!audio || leagueFollow?.hasAudio===false){
      showAudioNotice(desktop?'O sistema não disponibilizou o áudio do aplicativo.'
        :'Para incluir o áudio, compartilhe novamente e ative a opção de áudio do aplicativo no seletor.');
    }else if(audio.readyState==='ended')reportAudioLoss();
    else status(monitor
      ?desktop && el('systemAudio').checked?'Transmitindo o monitor inteiro com o áudio do PC.':'Transmitindo o monitor inteiro com o áudio do jogo.'
      :'Transmitindo a janela selecionada.');
  }catch(e){stopShare();status(e.message,e.message!=='Seleção cancelada.');}finally{el('share').disabled=false;}
};

const savedRoom=readRoomSession();
if(typeof savedRoom?.name==='string' && savedRoom.name.trim() && uuid.test('#'+savedRoom.token)){
  admitted=true;
  reconnectToken=savedRoom.token;
  const targets=Array.isArray(savedRoom.targets)?savedRoom.targets:[savedRoom.target];
  for(const target of targets){
    if(typeof target?.id!=='string' || typeof target.name!=='string')continue;
    const volume=typeof target.volume==='number' && target.volume>=0 && target.volume<=1?target.volume:1;
    const watch=addWatch(target,target.muted===true || (volume>0 && Array.from(watches).some(w=>!w.video.muted && w.video.volume>0)),volume);
    waitForReturn(watch);
  }
  el('nickname').value=savedRoom.name;
  el('entry').hidden=true;
  el('room').hidden=false;
  status('Reconectando à sala…');
  enterRoom(savedRoom.name);
}
