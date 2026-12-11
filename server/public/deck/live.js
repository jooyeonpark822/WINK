// WINK 서버 실시간 연결 (안경 시야 · 윙맨 상태 · 자막)
// - 기본: 장표를 연 서버와 같은 주소 (http://<서버>:3000/deck 으로 열면 /events, /frame.jpg 를 바로 쓴다)
// - 다른 곳에서 열 때: 주소 뒤에 ?server=http://192.168.145.140:3000 (한 번 넣으면 이 브라우저에 기억)
// 서버 이벤트(server/server.js, voiceSession.js 참고)
//   frame   : 안경이 새 사진(약 2초에 1장)을 보냄 -> /frame.jpg 를 다시 받는다
//   state   : { state: idle | listening | thinking | answering, source? }
//   input   : { text }  음성 대화에서 사용자가 한 말 (조각)
//   output  : { text }  음성 대화에서 윙맨 대답 (조각)
//   caption : { source:'scenario', role:'user'|'wink', text, done }  시나리오 버튼 질문·대답
(function () {
  const params = new URLSearchParams(location.search);
  let base = params.get('server') || window.WINK_DEFAULT_SERVER || null;
  try {
    if (base) localStorage.setItem('wink.server', base);
    else base = localStorage.getItem('wink.server') || '';
  } catch (e) { base = base || ''; }
  if (params.get('server') === '') { base = ''; try { localStorage.removeItem('wink.server'); } catch (e) {} }
  base = (base || '').replace(/\/$/, '');

  const listeners = { frame: [], state: [], caption: [], status: [] };
  const on = (type, fn) => { listeners[type].push(fn); return () => { listeners[type] = listeners[type].filter((f) => f !== fn); }; };
  const fire = (type, data) => listeners[type].forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  const live = {
    base,
    connected: false,
    lastFrameAt: 0,
    state: 'idle',
    frameUrl: () => `${base}/frame.jpg?t=${Date.now()}`,
    on,
  };

  // ---- 이벤트 스트림 (끊기면 브라우저가 알아서 다시 붙는다) ----
  let es;
  function connect() {
    try { es = new EventSource(`${base}/events`); } catch (e) { console.warn('events 연결 실패', e); return; }
    es.onopen = () => { live.connected = true; fire('status', { connected: true }); };
    es.onerror = () => { live.connected = false; fire('status', { connected: false }); };
    es.addEventListener('frame', () => fire('frame', {}));
    es.addEventListener('state', (e) => { const d = JSON.parse(e.data); live.state = d.state; fire('state', d); });
    // 음성 대화 자막 -> caption 형식으로 통일
    es.addEventListener('input', (e) => fire('caption', { source: 'voice', role: 'user', text: JSON.parse(e.data).text, done: false }));
    es.addEventListener('output', (e) => fire('caption', { source: 'voice', role: 'wink', text: JSON.parse(e.data).text, done: false }));
    es.addEventListener('caption', (e) => fire('caption', JSON.parse(e.data)));
  }
  if (!params.has('static') && !params.has('nolive')) connect();  // ?static(캡처용)일 때는 실시간 연결을 열지 않는다

  // ---- frame 이벤트가 안 오는 경우를 위한 예비 확인 ----
  // 이벤트 연결이 안 되면(예: 파일로 연 장표 + CORS 없는 서버) 2초마다 직접 사진을 받아 온다. 연결돼 있어도 5초 넘게 새 사진이 없으면 한 번 확인.
  setInterval(() => {
    if (!live.connected || Date.now() - live.lastFrameAt > 5000) fire('frame', { poll: true });
  }, 2000);

  window.WinkLive = live;
})();

// ---- [esp카메라] 패널: <div class="esp-cam" data-esp data-fallback="media/xxx.mp4"></div> ----
// 새 사진을 미리 받아 디코딩까지 끝낸 뒤 번쩍임 없이 한 번에 바꾼다. 8초 넘게 새 사진이 없으면 '멈춤' 표시, 대비 영상이 있으면 그걸 튼다.
window.WinkEspPanel = function mountEspPanel(el) {
  if (el.__esp) return el.__esp;
  const live = window.WinkLive;
  el.innerHTML = '';
  const badge = document.createElement('div'); badge.className = 'esp-badge'; badge.innerHTML = '<i></i><span>LIVE · 윙맨 시야</span>';
  const empty = document.createElement('div'); empty.className = 'esp-empty'; empty.textContent = '윙맨 카메라 연결을 기다리는 중';
  const a = new Image(), b = new Image();
  [a, b].forEach((img) => { img.alt = '윙맨 안경 카메라 실시간 화면'; img.decoding = 'async'; el.appendChild(img); });
  let front = a, back = b, loading = false, lastOk = 0;
  let fb = null;
  if (el.dataset.fallback) {
    fb = document.createElement('video'); fb.className = 'esp-fallback'; fb.src = el.dataset.fallback;
    fb.muted = true; fb.loop = true; fb.playsInline = true; el.appendChild(fb);
  }
  el.append(empty, badge);

  function load() {
    if (loading || !el.closest('.slide.is-active')) return;  // 보이는 슬라이드에서만 받는다
    loading = true;
    const url = live.frameUrl();
    back.onload = async () => {
      // 화면에 그릴 준비(디코딩)까지 끝낸 뒤 한 번에 바꾼다. 둘이 겹쳐 흐려지는 순간이 없어서 번쩍이지 않는다.
      try { await back.decode(); } catch (e) {}
      loading = false; lastOk = Date.now(); live.lastFrameAt = lastOk;
      back.classList.add('is-shown'); front.classList.remove('is-shown');
      [front, back] = [back, front];
      el.classList.add('has-frame'); el.classList.remove('is-stale', 'use-fallback');
      if (fb) fb.pause();
    };
    back.onerror = () => { loading = false; };
    back.src = url;
  }
  const off = live.on('frame', load);
  const timer = setInterval(() => {
    const stale = !lastOk || Date.now() - lastOk > 8000;
    el.classList.toggle('is-stale', stale && !!lastOk);
    if (stale && fb && el.closest('.slide.is-active')) { el.classList.add('use-fallback'); fb.play().catch(() => {}); }
  }, 1000);
  const api = { load, destroy() { off(); clearInterval(timer); } };
  el.__esp = api;
  return api;
};

// ---- [사진 ↔ 카메라] 버튼: <div class="cam-swap"> 안의 사진과 안경 카메라 화면(.esp-cam)을 바꾼다 (41, 43, 44장) ----
// 버튼은 <button>이라 눌러도 다음 장으로 넘어가지 않는다 (deck.js의 클릭 처리).
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.cam-swap-btn');
  if (!btn) return;
  const box = btn.closest('.cam-swap');
  const live = box.classList.toggle('is-live');
  btn.querySelector('span').textContent = live ? 'LIVE · 윙맨 시야' : 'LIVE · 윙맨 시야로 전환';
  if (live) { const p = box.querySelector('[data-esp]'); if (p && p.__esp) p.__esp.load(); }   // 바로 최신 사진을 받아 온다
  btn.blur();   // 스페이스바로 장을 넘길 때 버튼이 다시 눌리지 않게
});
