const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash, createHmac} = require('node:crypto');
const {WebSocketServer, WebSocket} = require('ws');

const publicDir = path.join(__dirname, 'desktop', 'ui');
const rooms = new Map();
const types = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.png':'image/png','.zip':'application/zip'};
const server = http.createServer((req, res) => {
    let pathname;
  try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}
  catch{return res.writeHead(400).end();}
  const download = /^\/downloads\/(?:Discstream|Lightone Party)-(Windows|Linux)-x64\.zip$/.test(pathname);
  const allowed = ['/', '/index.html', '/client.js', '/style.css', '/pcm.js', '/lightone-icon.png'];
  const file = download ? path.join(__dirname, pathname) : path.join(publicDir, pathname === '/' ? 'index.html' : pathname);
  if ((!download && !allowed.includes(pathname)) || !fs.existsSync(file)) {
    res.writeHead(404).end(); return;
  }
  res.writeHead(200, {'Content-Type':types[path.extname(file)], 'Content-Length':fs.statSync(file).size,'Referrer-Policy':'no-referrer'});
  if (req.method === 'HEAD') return res.end();
  const reader = fs.createReadStream(file);
  res.on('close', () => reader.destroy());
  reader.on('error', () => res.destroy()).pipe(res);
});
const sockets = new WebSocketServer({noServer:true, maxPayload:65536});
server.on('upgrade', (req, socket, head) => {
  const match = /^\/room\/([a-f0-9-]{36})$/.exec(req.url);
  if (!match) return socket.destroy();
  sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws, match[1]));
});
function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}
function roster(room) {
  const members = [...room.values()].map(({id,name,live,presenceKey}) => ({id,name,live,presenceKey}));
  for (const peer of room.values()) send(peer, {type:'members',members});
}
async function iceServers(id) {
  const key=process.env.TURN_KEY_ID;
  const token=process.env.TURN_KEY_API_TOKEN;
  if(key && token){
    try{
      const url='https://rtc.live.cloudflare.com/v1/turn/keys/'+encodeURIComponent(key)+'/credentials/generate-ice-servers';
      const response=await fetch(url,{
        method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({ttl:43200}),signal:AbortSignal.timeout(4500)
      });
      if(!response.ok)throw Error();
      const payload=await response.json();
      const servers=payload.iceServers.map(server=>({...server,urls:[].concat(server.urls).filter(url=>!/:53(\?|$)/.test(url))})).filter(server=>server.urls.length);
      if(!servers.some(s=>s.urls.some(url=>/^turns?:/.test(url))))throw Error();
      return servers;
    }catch{console.warn('TURN Cloudflare indisponível. Usando a configuração ICE alternativa.');}
  }
  const servers = [{urls:process.env.STUN_URL || 'stun:stun.l.google.com:19302'}];
  if (process.env.TURN_URLS && process.env.TURN_SECRET) {
    const username = Math.floor(Date.now()/1000 + 86400) + ':' + id;
    servers.push({urls:process.env.TURN_URLS.split(','),username,credential:createHmac('sha1',process.env.TURN_SECRET).update(username).digest('base64')});
  }
  return servers;
}
sockets.on('connection',(ws,key) => {
  ws.id = randomUUID(); ws.alive = true;
  let room, joining=false;
  const deadline = setTimeout(()=>{if (!room) ws.close(1008);},10000);
  ws.on('pong',()=>ws.alive=true);
  ws.on('error',()=>ws.terminate());
  ws.on('message',async raw=>{
    try {
      const m = JSON.parse(raw);
      if (!room) {
        if (m.type !== 'join' || typeof m.name !== 'string' || !m.name.trim()) return ws.close(1008);
        if(joining)return ws.close(1008);
        joining=true;
        const servers=await iceServers(ws.id);
        if(ws.readyState!==WebSocket.OPEN)return;
        const target = rooms.get(key) || new Map();
        if (target.size >= 48) return ws.close(1008,'Sala cheia');
        room = target; rooms.set(key,room);
        if(typeof m.reconnectToken==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(m.reconnectToken)){
          ws.presenceKey=createHash('sha256').update(m.reconnectToken).digest('hex');
        }
        ws.name=m.name.trim().slice(0,40); ws.live=false; room.set(ws.id,ws);
        send(ws,{type:'joined',id:ws.id,iceServers:servers}); roster(room); return;
      }
      if (m.type==='live' && typeof m.value==='boolean') {ws.live=m.value; roster(room);return;}
      if (['watch','offer','answer','ice','leave-stream'].includes(m.type) && room.has(m.to) && m.to!==ws.id && typeof m.session==='string' && m.session.length===36) {
        if ((m.type==='watch' && !room.get(m.to).live) || (m.type==='offer' && !ws.live)) return;
        send(room.get(m.to),{type:m.type,from:ws.id,session:m.session,data:m.data});
      }
    } catch { ws.close(1008); }
  });
  ws.on('close',()=>{clearTimeout(deadline);if(room){room.delete(ws.id); if(room.size) roster(room);else rooms.delete(key);}});
});
const timer=setInterval(()=>{for(const ws of sockets.clients){if(!ws.alive){ws.terminate();continue;}ws.alive=false;ws.ping();}},30000);
server.on('close',()=>clearInterval(timer));
server.listen(Number(process.env.PORT || 8787),process.env.HOST || '127.0.0.1',()=>console.log('Discstream em http://'+server.address().address+':'+server.address().port));