// WINK 발표 장표 엔진
// 슬라이드 순서: slides/manifest.json  ->  ["s02-explore.html", ...]
// 키: → / Space / PageDown 다음, ← / PageUp 이전, Home 처음, F 전체화면, H 발표자 표시, R 현재 슬라이드 모션 다시
(async function () {
  const stage = document.getElementById('stage');
  const hud = document.getElementById('hud');
  const W = 1920, H = 1080;
  // 확인·캡처용: 주소에 ?static 을 붙이면 전환·모션 없이 바로 최종 화면을 보여준다
  if (new URLSearchParams(location.search).has('static')) document.documentElement.classList.add('static');

  function fit() {
    const s = Math.min(innerWidth / W, innerHeight / H);
    stage.style.transform = `scale(${s}) translate(-50%, -50%)`;
  }
  addEventListener('resize', fit); fit();

  // ---- 슬라이드 불러오기 ----
  // 한 파일로 묶은 장표(WINK-장표.html)는 window.DECK_SLIDES 에 슬라이드가 들어 있다
  const bundled = window.DECK_SLIDES;
  const list = bundled ? bundled.map((_, i) => i) : await fetch('slides/manifest.json', { cache: 'no-store' }).then((r) => r.json());
  for (const file of list) {
    const html = bundled ? bundled[file] : await fetch(`slides/${file}`, { cache: 'no-store' }).then((r) => r.text());
    const wrap = document.createElement('div');
    wrap.innerHTML = html.trim();
    for (const node of [...wrap.children]) {
      stage.appendChild(node);
      // innerHTML로 넣은 <script>는 실행되지 않으므로 새로 만들어 실행한다 (슬라이드 전용 스크립트)
      node.querySelectorAll('script').forEach((old) => {
        const s = document.createElement('script');
        [...old.attributes].forEach((a) => s.setAttribute(a.name, a.value));
        s.textContent = old.textContent;
        old.replaceWith(s);
      });
    }
  }
  const slides = [...stage.querySelectorAll('.slide')];
  slides.forEach((s) => s.querySelectorAll('[data-esp]').forEach((el) => window.WinkEspPanel(el)));

  // ---- 이동 ----
  let cur = -1;
  function go(i) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    if (i === cur) return;
    const prev = slides[cur];
    if (prev) leave(prev);
    cur = i;
    enter(slides[cur]);
    history.replaceState(null, '', `#${cur + 1}`);
    hud.querySelector('#hud-page').textContent = `${cur + 1} / ${slides.length} · ${slides[cur].dataset.id || ''}`;
  }
  function enter(s) {
    restartMotion(s);
    s.classList.add('is-active');
    // [영상] 슬라이드에 들어오면 처음부터 재생
    s.querySelectorAll('video[data-video]').forEach((v) => { v.currentTime = 0; v.play().catch(() => {}); });
    // [esp카메라] 들어오자마자 최신 사진 받기
    s.querySelectorAll('[data-esp]').forEach((el) => el.__esp && el.__esp.load());
    s.dispatchEvent(new CustomEvent('slide:enter'));
  }
  function leave(s) {
    s.classList.remove('is-active');
    s.querySelectorAll('video[data-video]').forEach((v) => v.pause());
    s.dispatchEvent(new CustomEvent('slide:leave'));
  }
  // [모션] 다시 들어올 때마다 처음부터 재생되게 애니메이션을 리셋한다
  function restartMotion(s) {
    s.querySelectorAll('[data-motion]').forEach((el) => { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; });
  }

  addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return;
    if (vidFull.isOpen()) { vidFull.key(e); return; }
    const k = e.key;
    if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); go(cur + 1); }
    else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); go(cur - 1); }
    else if (k === 'Home') go(0);
    else if (k === 'End') go(slides.length - 1);
    else if (k === 'f' || k === 'F') { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }
    else if (k === 'h' || k === 'H') hud.hidden = !hud.hidden;
    else if (k === 'r' || k === 'R') { const s = slides[cur]; s.classList.remove('is-active'); void s.offsetWidth; enter(s); }
  });
  stage.addEventListener('click', (e) => {
    const v = e.target.closest('.vid');
    if (v) { vidFull.open(v); return; }
    if (!e.target.closest('a, button, video, [data-interactive]')) go(cur + 1);
  });

  // ---- [영상] 전체화면 재생 (Figma [일괄] 어노테이션) ----
  // <div class="vid" data-src="media/파일.mp4"><img src="포스터"></div>
  // 클릭하면 전체화면으로 커지면서 재생, 스페이스바·클릭으로 멈춤/재생, ESC로 닫기.
  // 영상 파일이 아직 없으면 포스터 이미지와 '영상 파일 없음' 안내를 보여준다.
  const vidFull = (() => {
    let box = null, video = null;
    const close = () => {
      if (!box) return;
      const b = box; box = null; if (video) video.pause(); video = null;
      b.classList.remove('on'); setTimeout(() => b.remove(), 350);
    };
    const toggle = () => { if (video) (video.paused ? video.play() : video.pause()); };
    function open(el) {
      close();
      box = document.createElement('div'); box.id = 'vid-full';
      const src = el.dataset.src, poster = el.querySelector('img')?.src || '';
      video = document.createElement('video');
      video.src = src || ''; video.poster = poster; video.playsInline = true; video.controls = false;
      video.addEventListener('error', () => {
        if (!box) return;
        const note = document.createElement('p'); note.className = 'vid-missing';
        note.textContent = `영상 파일이 아직 없어요: ${src || '(경로 없음)'} · ESC로 닫기`;
        box.appendChild(note);
      });
      box.appendChild(video);
      box.addEventListener('click', toggle);
      document.body.appendChild(box);
      requestAnimationFrame(() => box && box.classList.add('on'));
      if (src) video.play().catch(() => {}); else video.dispatchEvent(new Event('error'));
    }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === ' ') { e.preventDefault(); toggle(); }
    }
    return { open, close, key, isOpen: () => !!box };
  })();

  // ---- 서버 연결 표시 (HUD) ----
  const hs = hud.querySelector('#hud-server');
  const showStatus = () => { hs.textContent = `서버 ${window.WinkLive.base || '(같은 주소)'} · ${window.WinkLive.connected ? '연결됨' : '연결 안 됨'}`; };
  window.WinkLive.on('status', showStatus); showStatus();

  const start = parseInt(location.hash.slice(1), 10);
  go(Number.isFinite(start) ? start - 1 : 0);
})();
