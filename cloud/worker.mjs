import releases from '../work/cloud/manifest.json';
import updates from '../work/cloud/updates.json';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const signals=new Set(['watch','offer','answer','ice','leave-stream']);

async function download(request,env,ctx,file,name){
  const headers={'Content-Type':'application/zip','Content-Length':String(file.size),
    'Content-Disposition':'attachment; filename="'+name+'"','ETag':'"'+file.digest+'"','Cache-Control':'no-cache'};
  if(request.method==='HEAD')return new Response(null,{headers});
  const body=new FixedLengthStream(file.size);
  ctx.waitUntil((async()=>{
    try{
      for(const part of file.parts){
        const response=await env.ASSETS.fetch(new URL(part,request.url));
        if(!response.ok)throw Error('Parte do download indisponível');
        await response.body.pipeTo(body.writable,{preventClose:true});
      }
      await body.writable.close();
    }catch(error){await body.writable.abort(error).catch(()=>{});}
  })());
  return new Response(body.readable,{headers});
}

export default {
  async fetch(request,env,ctx){
    const url=new URL(request.url);
    const path=url.pathname;
    if(url.hostname==='lightone-party.carekovisk.workers.dev' && (path==='/' || path==='/index.html')){
      url.hostname='lightone.party';
      return Response.redirect(url,302);
    }
    if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});
    if(path==='/app-updates.json'){
      const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
      return new Response(request.method==='HEAD'?null:JSON.stringify(updates),{headers});
    }
    if(path.startsWith('/downloads/')){
      let name;
      try{name=decodeURIComponent(path.slice(11));}
      catch{return new Response(null,{status:400});}
      if(Object.hasOwn(releases,name))return download(request,env,ctx,releases[name],name);
    }
    if(path.startsWith('/room/') && uuid.test(path.slice(6))){
      if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response(null,{status:426});
      const ip=request.headers.get('CF-Connecting-IP') || 'local';
      if(!(await env.ADMISSIONS.limit({key:ip})).success)return new Response(null,{status:429});
      return env.ROOMS.getByName(path.slice(6).toLowerCase()).fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};

async function credentials(env){
  const direct=[{urls:'stun:stun.cloudflare.com:3478'}];
  if(!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN)return direct;
  try{
    const url='https://rtc.live.cloudflare.com/v1/turn/keys/'+encodeURIComponent(env.TURN_KEY_ID)+'/credentials/generate-ice-servers';
    const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+env.TURN_KEY_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({ttl:43200}),signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error();
    const {iceServers}=await response.json();
    if(!Array.isArray(iceServers) || !iceServers.some(s=>s.credential))throw Error();
    return iceServers.map(s=>({...s,urls:[].concat(s.urls).filter(url=>!/:53(?:\?|$)/.test(url))})).filter(s=>s.urls.length);
  }catch{console.warn('Falha na emissão de credenciais TURN');return direct;}
}

export class Room{
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  fetch(){
    if(this.ctx.getWebSockets().length>=48)return new Response('Sala cheia',{status:429});
    const [client,server]=Object.values(new WebSocketPair());
    const id=crypto.randomUUID();
    this.ctx.acceptWebSocket(server,[id]);
    server.serializeAttachment({id,name:'',live:false});
    return new Response(null,{status:101,webSocket:client});
  }
  broadcast(exclude){
    const sockets=this.ctx.getWebSockets().filter(s=>s!==exclude && s.readyState===1 && s.deserializeAttachment()?.name);
    const members=sockets.map(s=>{const {id,name,live,presenceKey}=s.deserializeAttachment();return {id,name,live,presenceKey};});
    const roster=JSON.stringify({type:'members',members});
    for(const s of sockets){try{s.send(roster);}catch{}}
  }
  async webSocketMessage(ws,raw){
    try{
      if(typeof raw!=='string' || raw.length>65536)return ws.close(1009);
      const m=JSON.parse(raw),p=ws.deserializeAttachment();
      if(!p.name){
        if(p.joining || m.type!=='join' || typeof m.name!=='string' || !m.name.trim())return ws.close(1008);
        ws.serializeAttachment({...p,joining:true});
        if(typeof m.reconnectToken==='string' && uuid.test(m.reconnectToken)){
          const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(m.reconnectToken));
          p.presenceKey=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
        }
        const iceServers=await credentials(this.env);
        if(ws.readyState!==1)return;
        p.name=m.name.trim().slice(0,40);ws.serializeAttachment(p);
        ws.send(JSON.stringify({type:'joined',id:p.id,iceServers}));this.broadcast();return;
      }
      if(m.type==='live' && typeof m.value==='boolean'){
        p.live=m.value;ws.serializeAttachment(p);this.broadcast();return;
      }
      if(!signals.has(m.type) || !uuid.test(m.to) || m.to===p.id || !uuid.test(m.session))return;
      const target=this.ctx.getWebSockets(m.to)[0],peer=target?.deserializeAttachment();
      if(!peer?.name || (m.type==='watch' && !peer.live) || (m.type==='offer' && !p.live))return;
      target.send(JSON.stringify({type:m.type,from:p.id,session:m.session,data:m.data}));
    }catch{ws.close(1008);}
  }
  webSocketClose(ws){this.broadcast(ws);}
  webSocketError(ws){this.broadcast(ws);}
}