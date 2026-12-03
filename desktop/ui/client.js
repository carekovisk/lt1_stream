'use strict';
const el=id=>document.getElementById(id);
const status=message=>{el('status').textContent=message;};
const desktop=window.discstream;
const firefox=!desktop && /Firefox\//.test(navigator.userAgent);
const sessions=new Map();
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
    if(session.pc.signalingState!=='closed')status('O navegador não conseguiu aplicar a qualidade selecionada.');
  });
  return session.qualityUpdate;
}
let socket, self, invite, members=[], iceServers=[], watching, local, context, offAudio;
const uuid=/^#[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
el('nickname').value=localStorage.getItem('name') || '';
if(desktop){
  el('linkField').hidden=false; el('link').required=true; el('createRoom').hidden=false;
  el('link').value=localStorage.getItem('invite') || '';
}else{
  if(!uuid.test(location.hash)) history.replaceState(null,'','#'+crypto.randomUUID());
  invite=new URL(location.href);
  el('notice').hidden=!firefox;
  el('edge').href='microsoft-edge:'+invite.href;
}
desktop?.onUpdateReady?.(()=>{el('restartUpdate').hidden=false;});
if(desktop)el('restartUpdate').onclick=async()=>{
  const button=el('restartUpdate');
  button.disabled=true;
  try{await desktop.restartUpdate();}
  catch{status('Não foi possível reiniciar para atualizar. Tente novamente.');}
  finally{button.disabled=false;}
};
el('invite').onclick=async()=>{
  try{await navigator.clipboard.writeText(invite.href);status('Convite copiado.');}
  catch{status(invite.href);}
};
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
  if(s){s.pc.close();sessions.delete(key);if(s.upload)updateViewers();}
  if(watching===key){
    watching=null;el('screen').srcObject=null;el('screen').hidden=true;
    el('empty').hidden=false;el('title').textContent='Transmissões';updateSelection();
  }
}
function watch(person){
  if(watching){
    const old=sessions.get(watching);
    send({type:'leave-stream',to:old.peer,session:watching}); discard(watching);
  }
  watching=crypto.randomUUID();
  makePeer(person.id,watching,false);updateSelection();
  el('title').textContent=person.name;status('Conectando à transmissão…');
  send({type:'watch',to:person.id,session:watching});
}
function makePeer(peer,key,upload){
  const pc=new RTCPeerConnection({iceServers});
  const s={pc,peer,queue:[],upload};sessions.set(key,s);
  pc.onicecandidate=({candidate})=>{if(candidate)send({type:'ice',to:peer,session:key,data:candidate});};
  pc.ontrack=event=>{
    if(watching!==key)return;
    el('screen').srcObject=event.streams[0]; el('screen').hidden=false;el('empty').hidden=true;
    el('screen').play().catch(()=>status('Clique em reproduzir para assistir com áudio.'));
  };
  pc.onconnectionstatechange=()=>{
    if(upload)updateViewers();
    if(pc.connectionState==='failed'){
      if(key===watching)status('Falha na conexão. Clique no LIVE para tentar novamente.');
      discard(key);
    }else if(pc.connectionState==='connected' && key===watching)status('Assistindo.');
  };
  return s;
}
function updateSelection(){
  const selected=sessions.get(watching)?.peer;
  for(const row of el('members').querySelectorAll('button[data-peer]')){
    row.setAttribute('aria-pressed',String(row.dataset.peer===selected));
  }
  const available=members.some(p=>p.live && p.id!==self);
  const ownLive=members.some(p=>p.live && p.id===self);
  el('emptyTitle').textContent=selected?'Conectando à transmissão…':available?'Escolha uma transmissão':ownLive?'Sua janela está ao vivo':'Nenhuma transmissão ao vivo';
  el('emptyHint').textContent=selected?'Aguardando o vídeo.':available?'Clique em alguém com o selo LIVE na lista.':ownLive?'Os participantes podem clicar no seu nome para assistir.':'Compartilhe sua tela para começar.';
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
    const p=members.find(m=>m.id===s.peer);if(!p || (!s.upload && !p.live))discard(key);
  }
  updateSelection();
}
async function message(m){
  if(m.type==='joined'){
    self=m.id;iceServers=m.iceServers;el('entry').hidden=true;el('room').hidden=false;el('invite').hidden=false;
    status('Você entrou na sala.');return;
  }
  if(m.type==='members'){members=m.members;draw();updateViewers();return;}
  let s=sessions.get(m.session);
  const reply=(type,data)=>send({type,data,to:m.from,session:m.session});
  if(m.type==='watch'){
    if(!local || s)return;
    for(const [k,existing] of sessions)if(existing.upload && existing.peer===m.from)discard(k);
    s=makePeer(m.from,m.session,true);
    for(const track of local.getTracks()){
      const sender=s.pc.addTrack(track,local);
      if(track.kind==='video')s.videoSender=sender;
    }
    await s.pc.setLocalDescription(await s.pc.createOffer());
    if(s.videoSender)await updateQuality(s);
    reply('offer',s.pc.localDescription);return;
  }
  if(!s || s.peer!==m.from)return;
  if(m.type==='leave-stream'){discard(m.session);return;}
  if(m.type==='ice'){
    if(s.pc.remoteDescription)await s.pc.addIceCandidate(m.data);else s.queue.push(m.data);
    return;
  }
  if((m.type==='offer' && !s.upload) || (m.type==='answer' && s.upload)){
    await s.pc.setRemoteDescription(m.data);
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
  const name=el('nickname').value.trim();
  if(!name){
    status('Informe seu nome para continuar.');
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
    const url=new URL('/room/'+invite.hash.slice(1),invite);url.protocol=invite.protocol==='https:'?'wss:':'ws:';
    socket=new WebSocket(url);
    for(const button of el('entry').querySelectorAll('button'))button.disabled=true;
    socket.onopen=()=>send({type:'join',name});
    let pending=Promise.resolve();
    socket.onmessage=event=>{pending=pending.then(()=>message(JSON.parse(event.data))).catch(e=>status(e.message));};
    socket.onclose=()=>{
      for(const key of sessions.keys())discard(key);
      if(el('shareMode').open)el('shareMode').close();
      if(el('audioReminder').open)el('audioReminder').close();
      if(el('picker').open)el('picker').close('cancel');
      stopShare();el('room').hidden=true;el('invite').hidden=true;el('entry').hidden=false;
      for(const button of el('entry').querySelectorAll('button'))button.disabled=false;status('Sala desconectada. Entre novamente.');
    };
  }catch(e){status(e.message);}
};
function choose(options,id){
  el(id).replaceChildren(...options.map(o=>new Option(o.label+' ('+o.id+')',o.id)));
}
async function nativeCapture(monitor){
  el('sourceKind').textContent=monitor?'Monitor':'Janela';
  const choices=await desktop.sources(monitor);
  if(!choices.windows.length || !choices.processes.length)throw Error('Nenhuma janela ou processo disponível.');
  choose(choices.windows,'windowList');choose(choices.processes,'processList');
  el('processList').selectedIndex=-1;el('confirm').disabled=true;
  el('processList').onchange=()=>el('confirm').disabled=false;
  const dialog=el('picker');dialog.returnValue='cancel';
  const decision=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true}));
  dialog.showModal();
  if(await decision!=='ok')throw Error('Seleção cancelada.');
  context=new AudioContext({sampleRate:48000});
  await context.resume();
  await context.audioWorklet.addModule('pcm.js');
  const node=new AudioWorkletNode(context,'game-audio',{numberOfInputs:0,outputChannelCount:[2]});
  const dest=context.createMediaStreamDestination();node.connect(dest);
  offAudio=desktop.onAudio(data=>{
    const bytes=new Uint8Array(data);node.port.postMessage(bytes.buffer,[bytes.buffer]);
  });
  await desktop.select(el('windowList').value,Number(el('processList').value));
  const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:60}},audio:false});
  stream.addTrack(dest.stream.getAudioTracks()[0]);return stream;
}
let audioSource;
let shareMonitor=false;
function pickGameMonitor(){
  const dialog=el('monitorDialog');
  return new Promise((resolve,reject)=>{
    let requested=false;
    dialog.onclose=()=>{if(!requested)reject(Error('Seleção cancelada.'));};
    el('cancelMonitor').onclick=()=>dialog.close();
    el('pickMonitor').onclick=()=>{
      requested=true;
      dialog.close();
      resolve(navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:'monitor',frameRate:{ideal:60}},audio:false,systemAudio:'exclude',surfaceSwitching:'exclude'
      }));
    };
    dialog.showModal();
  });
}
function stopShare(){
  if(el('monitorDialog').open)el('monitorDialog').close();
  el('preview').srcObject=null;el('preview').hidden=true;el('viewers').hidden=true;el('viewers').open=false;
  audioSource?.getTracks().forEach(track=>track.stop());audioSource=null;
  const previous=local;local=null;
  previous?.getTracks().forEach(t=>t.stop());
  if(offAudio){offAudio();offAudio=null;}
  if(context){context.close().catch(()=>{});context=null;}
  desktop?.stop().catch(e=>status(e.message));
  for(const [key,s] of sessions)if(s.upload)discard(key);
  if(previous)send({type:'live',value:false});
  el('share').textContent='Compartilhar tela';
}
desktop?.onError(reason=>{stopShare();status('Falha na captura de áudio: '+reason);});
el('share').onclick=()=>{
  if(local){stopShare();status('Compartilhamento encerrado.');return;}
  if(firefox){el('notice').scrollIntoView();status('Use o Edge no Windows ou baixe o aplicativo para transmitir com áudio.');return;}
  el('shareMode').showModal();
};
function selectShareMode(monitor){
  shareMonitor=monitor;
  el('shareMode').close();
  if(desktop){
    el('audioInstruction').textContent=monitor
      ? 'Escolha o monitor e selecione o processo do aplicativo em “Áudio do jogo”. Tudo o que aparecer no monitor ficará visível.'
      : 'Escolha a janela e selecione o processo do aplicativo em “Áudio do jogo”.';
  }else{
    el('audioInstruction').textContent=monitor
      ? 'Primeiro, escolha a janela do aplicativo e ative a opção de compartilhar o áudio. Depois, escolha o monitor. Tudo o que aparecer nele ficará visível.'
      : 'Ao escolher a janela, lembre-se de ativar a opção de compartilhar também o áudio do aplicativo.';
  }
  el('audioReminder').showModal();
}
el('wholeScreen').onclick=()=>selectShareMode(true);
el('singleApp').onclick=()=>selectShareMode(false);
el('audioOk').onclick=async()=>{
  if(!el('audioReminder').open)return;
  el('audioReminder').close();
  el('share').disabled=true;
  const connection=socket;
  try{
    const monitor=shareMonitor;
    local=desktop?await nativeCapture(monitor):await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:'window',frameRate:{ideal:60}},audio:true,windowAudio:'window',systemAudio:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
    });
    if(socket!==connection || connection.readyState!==WebSocket.OPEN)throw Error('Entre novamente na sala.');
    if(!desktop && local.getVideoTracks()[0]?.getSettings().displaySurface!=='window')throw Error('Selecione a janela do jogo.');
    if(!local.getAudioTracks().length)throw Error('A janela veio sem áudio. Use o aplicativo ou habilite o áudio da janela no Edge.');
    if(monitor && !desktop){
      audioSource=local;
      const gameAudio=audioSource.getAudioTracks()[0];
      audioSource.getVideoTracks()[0].onended=()=>stopShare();
      const screen=await pickGameMonitor();
      if(!audioSource || socket!==connection || connection.readyState!==WebSocket.OPEN ||
         screen.getVideoTracks()[0]?.getSettings().displaySurface!=='monitor' || gameAudio.readyState==='ended'){
        screen.getTracks().forEach(track=>track.stop());
        throw Error('A captura foi interrompida ou a fonte escolhida não era um monitor.');
      }
      screen.addTrack(gameAudio);local=screen;
    }
    el('preview').srcObject=local;el('preview').hidden=false;el('viewers').hidden=false;updateViewers();
    local.getAudioTracks()[0].onended=()=>stopShare();
    local.getVideoTracks()[0].onended=()=>{stopShare();status('Compartilhamento encerrado.');};
    send({type:'live',value:true});el('share').textContent='Encerrar transmissão';status(monitor?'Transmitindo o monitor inteiro com o áudio do jogo.':'Transmitindo a janela selecionada.');
  }catch(e){stopShare();status(e.message);}finally{el('share').disabled=false;}
};