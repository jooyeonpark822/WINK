// 장표 시험용 가짜 WINK 서버 (안경·Gemini 없이 장표의 [esp카메라]/상태/자막 화면을 확인할 때만 쓴다)
// 실행: node server/deck-mock.js   ->  http://localhost:3100/deck/
//  - 2초마다 새 '사진'(frame 이벤트 + /frame.jpg)을 흉내 낸다 (실제 안경도 2초에 1장)
//  - 10초마다 생각 중 -> 답하는 중(자막) -> 대기 순서를 흉내 낸다
// 실제 서버(server.js)와 주소·이벤트 이름이 같다. 발표 때는 쓰지 않는다.
const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = Number(process.env.MOCK_PORT) || 3100;
const deckRoot = path.join(__dirname, 'public', 'deck');
const viewers = new Set();
let n = 0;
const emit = (type, data = {}) => { for (const r of viewers) r.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
const colors = ['#5a78c8', '#c85a8c', '#5aaa6e'];
const frameSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${colors[n % 3]}"/><rect x="40" y="40" width="560" height="400" fill="none" stroke="#fff" stroke-width="6"/><text x="60" y="90" fill="#fff" font-size="28" font-family="sans-serif">MOCK FRAME #${n}  ${new Date().toLocaleTimeString()}</text></svg>`;
setInterval(() => { n++; emit('frame'); }, 2000);
setInterval(() => {
  emit('state', { state: 'thinking', source: 'scenario' });
  emit('caption', { source: 'scenario', role: 'user', text: '상대 매력 포인트 알려줘', done: true });
  setTimeout(() => {
    emit('state', { state: 'answering', source: 'scenario' });
    [...'웃을 때 눈이 먼저 웃는 사람이에요. 그 얘기부터 꺼내봐요.'].forEach((ch, i) => setTimeout(() => emit('caption', { source: 'scenario', role: 'wink', text: ch, done: false }), i * 60));
    setTimeout(() => { emit('caption', { source: 'scenario', role: 'wink', text: '', done: true }); emit('state', { state: 'idle', source: 'scenario' }); }, 3500);
  }, 1500);
}, 10000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    res.write(`event: state\ndata: {"state":"idle"}\n\n`);
    viewers.add(res); req.on('close', () => viewers.delete(res)); return;
  }
  if (url === '/frame.jpg') { res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end(frameSvg()); }
  if (url === '/deck') { res.writeHead(301, { Location: '/deck/' }); return res.end(); }
  if (url.startsWith('/deck/')) {
    const file = path.normalize(path.join(deckRoot, decodeURIComponent(url.slice(6)) || 'index.html'));
    if (!file.startsWith(deckRoot + path.sep)) { res.writeHead(403); return res.end(); }
    return fs.readFile(file, (err, buf) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(buf); });
  }
  res.writeHead(404); res.end();
}).listen(PORT, () => console.log(`장표 시험 서버: http://localhost:${PORT}/deck/`));
