// WINK 발표 장표 엔진
// 슬라이드 순서: slides/manifest.json  ->  ["s02-explore.html", ...]
// 키: → / Space / PageDown 다음, ← / PageUp 이전, ↓/↑ 다음·이전 챕터(플로우), 1~4 탭 이동,
//     M 모바일 UI 영상/직접하기 전환, G 구간 이동 막대 고정, Home 처음, F 전체화면, H 발표자 표시, R 현재 슬라이드 모션 다시
(async function () {
  const stage = document.getElementById('stage');
  const hud = document.getElementById('hud');
  const W = 1920, H = 1080;
  // 확인·캡처용: 주소에 ?static 을 붙이면 전환·모션 없이 바로 최종 화면을 보여준다
  if (new URLSearchParams(location.search).has('static')) document.documentElement.classList.add('static');
  // [세로 보기] scroll.html (또는 ?scroll): 모든 장을 세로로 이어 붙여 스크롤로 본다
  if (new URLSearchParams(location.search).has('scroll')) document.documentElement.classList.add('scroll-mode');
  const SCROLL = document.documentElement.classList.contains('scroll-mode');
  const STEP = 900;  // [세로 보기] 한 페이지 안에서 다음 장으로 넘어가는 데 필요한 스크롤 길이(무대 좌표)
  let zoom = 1, stickTop = 0;

  function fit() {
    if (SCROLL) {
      // 화면 가로에 꽉 차게 (양옆 검은 띠 없음). 장이 화면보다 높으면 가운데를 기준으로 고정
      zoom = document.documentElement.clientWidth / W;
      stage.style.zoom = zoom;
      const nb = document.getElementById('navbar'); if (nb) nb.style.zoom = zoom;
      stickTop = Math.min(0, (innerHeight - H * zoom) / 2);
      document.documentElement.style.setProperty('--stick', stickTop / zoom + 'px');
      return;
    }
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

  // [세로 보기] 페이지 묶기: 같은 플로우 탭의 연속된 장, 그리고 data-continue 장(앞 장에 이어짐)은 한 페이지.
  //  페이지는 화면에 붙어(sticky) 있고, 스크롤하면 그 안에서 다음 장으로 넘어간다. 마지막 장까지 봐야 다음 페이지로 내려간다.
  const pages = [];
  if (SCROLL) {
    let pg = null;
    slides.forEach((s) => {
      if (s.hasAttribute('data-skip')) return;
      const st = s.querySelector('.steps');
      const tab = st ? [...st.children].findIndex((x) => x.classList.contains('on')) : null;
      const join = pg && (s.hasAttribute('data-continue') || (tab !== null && tab === pg.tab));
      if (!join) {
        pg = { el: document.createElement('div'), inner: document.createElement('div'), slides: [], tab, shown: 0 };
        pg.el.className = 'page'; pg.inner.className = 'page-in'; pg.el.appendChild(pg.inner);
        s.before(pg.el); pages.push(pg);
      }
      s.__page = pg; s.__step = pg.slides.length;
      pg.slides.push(s); pg.inner.appendChild(s);
    });
    pages.forEach((pg) => { pg.el.style.height = H + (pg.slides.length - 1) * STEP + 'px'; pg.slides[0].classList.add('is-shown'); });
  }
  slides.forEach((s) => s.querySelectorAll('[data-esp]').forEach((el) => window.WinkEspPanel(el)));

  // 글꼴이 다 들어온 뒤에 위치를 잰다 (자동 모션 순서, 플로우 점 위치)
  try { await document.fonts.ready; } catch (e) {}
  const stageRect = () => stage.getBoundingClientRect();
  const box = (el) => {  // 1920x1080 무대 좌표로 변환한 위치 (세로 보기에서는 그 장 기준)
    const r = el.getBoundingClientRect(), sr = (SCROLL && el.closest('.slide') || stage).getBoundingClientRect(), k = stageRect().width / W;
    return { x: (r.left - sr.left) / k, y: (r.top - sr.top) / k, w: r.width / k, h: r.height / k };
  };

  // ======================================================================
  // [플로우] 상단 탭 + 왼쪽 캐러셀(점)을 슬라이드마다 그리지 않고 하나로 띄워 둔다.
  // 슬라이드에는 .steps(현재 탭 표시)만 있으면 되고, 점 개수·위치는 여기서 자동 계산한다.
  //  - 같은 탭 안에서 소제목(.lbl)이 같거나 data-chapter가 같은 연속 슬라이드 = 점 하나
  //  - 현재 점은 소제목 글줄의 세로 가운데에 딱 맞춘다
  // ======================================================================
  const TABS = ['프로필 만들기', '탐색하기', '온라인에서 친해지기', '직접 만나기'];
  const chapters = [];  // { tab, name, slides: [] }
  slides.forEach((s, i) => {
    const st = s.querySelector('.steps');
    if (!st) return;
    const tab = [...st.children].findIndex((x) => x.classList.contains('on'));
    const lbl = s.querySelector('.lbl, .lead .sub');
    const name = s.dataset.chapter || (lbl ? lbl.textContent.trim() : `#${i + 1}`);
    s.querySelectorAll('.steps, .rail, .rail-now, .rail-dot').forEach((e) => e.remove());
    s.classList.add('is-flow');
    let ch = chapters[chapters.length - 1];
    if (!ch || ch.tab !== tab || ch.name !== name || ch.slides[ch.slides.length - 1] !== i - 1) {
      ch = { tab, name, slides: [] }; chapters.push(ch);
    }
    ch.slides.push(i);
    // 점 위치 계산용: 소제목 줄 가운데, 왼쪽 글 묶음 아래 끝
    const anchor = lbl || s.querySelector('.h48, .lead h2');
    const a = anchor ? box(anchor) : { y: 520, h: 40 };
    const lineC = lbl ? a.y + a.h / 2 : a.y + 32;
    const bottom = Math.max(lineC, ...[...s.querySelectorAll('.lbl, .h48, .b24, .lead')].map((e) => { const b = box(e); return b.y + b.h; }));
    s.__flow = { tab, ch, lineC, bottom };
  });

  // 탭·점 UI 한 벌 만들기 (발표 모드는 하나를 띄워 두고, 세로 보기는 페이지마다 하나씩)
  const goto = (i) => (SCROLL ? scrollToSlide : go)(i);
  function buildFlowUI() {
    const el = document.createElement('div');
    el.id = 'flow';
    el.innerHTML = '<div class="rail"></div><div class="fdots"></div><nav class="steps"></nav>';
    const nav = el.querySelector('.steps'), dotsEl = el.querySelector('.fdots');
    TABS.forEach((t, k) => {
      const b = document.createElement('button');
      b.innerHTML = `<b>0${k}</b>  ${t}`;
      b.addEventListener('click', () => { const c = chapters.find((c) => c.tab === k); if (c) goto(c.slides[0]); });
      nav.appendChild(b);
    });
    const bar = document.createElement('i'); bar.className = 'steps-bar'; nav.appendChild(bar);
    return { el, nav, dotsEl, bar, shownTab: -1 };
  }
  const UI = buildFlowUI(), flow = UI.el, nav = UI.nav;
  stage.appendChild(flow);

  function updateFlow(s, ui = UI) {
    const { el: flow, nav, dotsEl, bar } = ui;
    const f = s.__flow;
    flow.classList.toggle('on', !!f);
    if (!f) return;
    // 탭
    [...nav.children].forEach((b, k) => b.classList && b.classList.toggle('on', k === f.tab));
    const ob = nav.children[f.tab];
    bar.style.left = ob.offsetLeft + 'px'; bar.style.width = ob.offsetWidth + 'px';
    // 캐러셀 점: 이 탭의 챕터들
    const list = chapters.filter((c) => c.tab === f.tab);
    const ci = list.indexOf(f.ch);
    if (ui.shownTab !== f.tab) {
      dotsEl.innerHTML = '';
      list.forEach((c) => {
        const d = document.createElement('button');
        d.className = 'fdot'; d.dataset.tip = c.name; d.innerHTML = '<i></i>';
        d.addEventListener('click', () => goto(c.slides[0]));
        dotsEl.appendChild(d);
      });
      dotsEl.classList.remove('in'); void dotsEl.offsetWidth; dotsEl.classList.add('in');
      ui.shownTab = f.tab;
    }
    // 위치: 위쪽 점들은 현재 점 바로 위로 40px 간격, 아래쪽 점들은 글 묶음 아래부터
    const GAP = 40, NEAR = 60;
    const below = list.length - ci - 1;
    let start = Math.max(f.bottom + 110, f.lineC + 120);
    if (start + (below - 1) * GAP > 1040) start = 1040 - (below - 1) * GAP;
    [...dotsEl.children].forEach((d, j) => {
      const y = j < ci ? f.lineC - NEAR - (ci - 1 - j) * GAP : j === ci ? f.lineC : start + (j - ci - 1) * GAP;
      d.style.top = y - 17 + 'px';
      d.classList.toggle('on', j === ci);
      d.classList.toggle('done', j < ci);
    });
  }
  function jumpChapter(step) {
    const f = slides[cur].__flow;
    if (!f) return false;
    const c = chapters[chapters.indexOf(f.ch) + step];
    if (c) go(c.slides[0]);
    return true;
  }

  // [세로 보기] 플로우 페이지는 탭·점 UI를 페이지에 하나 두고, 스크롤에 따라 점만 옮긴다
  if (SCROLL) pages.forEach((pg) => {
    if (!pg.slides.some((s) => s.__flow)) return;
    pg.scrub = true; pg.el.classList.add('scrub');
    pg.ui = buildFlowUI(); pg.ui.el.classList.add('on'); pg.inner.appendChild(pg.ui.el);
    updateFlow(pg.slides[0], pg.ui);
  });

  // ======================================================================
  // [모바일 UI] 실제 프로토타입(proto/, 원본 wink-ui)을 폰 프레임에 띄운다.
  //  <div class="proto" data-scene="장면이름" style="left:..;top:.."></div>
  //  영상 모드  : 가상 손가락이 장면 대본대로 눌러 보이며 반복 재생 (proto/bridge.js 의 SCENES)
  //  직접하기 모드: 장면 첫 화면에서 사람이 직접 누른다
  //  모드는 모든 폰에 공통 · 폰 아래 버튼 또는 M 키로 전환 · 브라우저에 기억
  // ======================================================================
  let mode = localStorage.getItem('wink-mode') === 'live' ? 'live' : 'video';
  // 폰 화면(iframe)을 열 때마다 새로 받아오게: 예전 화면이 브라우저에 남아 바뀐 사진이 안 보이는 일을 막는다
  const PROTO_V = Date.now();
  const protos = [...stage.querySelectorAll('.proto')];
  protos.forEach((el) => {
    el.setAttribute('data-interactive', '');
    el.innerHTML = `<div class="pdev"><div class="pscr"><div class="psb"><b>9:41</b><i class="pisl"></i><span class="plv"><span class="pcell"><i style="height:5.9px"></i><i style="height:8.1px"></i><i style="height:10.3px"></i><i style="height:12.7px"></i></span><i class="pwifi"></i><i class="pbat"></i></span></div>
      <iframe src="proto/index.html?embed&v=${PROTO_V}" title="WINK 앱 화면" loading="eager"></iframe><i class="phome"></i></div></div>
      <div class="pctl" role="group" aria-label="보기 방식"><button data-m="video">영상</button><button data-m="live">직접하기</button><div class="prow"><button data-m="pause" aria-label="멈춤"><svg class="i-pause" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="2.6" height="9" rx="1" fill="currentColor"/><rect x="7.4" y="1.5" width="2.6" height="9" rx="1" fill="currentColor"/></svg><svg class="i-play" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.8v8.4c0 .5.5.8.9.5l6.6-4.2a.6.6 0 000-1L3.9 1.3c-.4-.3-.9 0-.9.5z" fill="currentColor"/></svg></button><button data-m="reset" aria-label="처음부터">↺</button></div></div>`;
    const fr = el.querySelector('iframe');
    el.__ready = new Promise((res) => {
      const t = setInterval(() => { try { const w = fr.contentWindow; if (w && w.WinkDirector && w.__wink) { clearInterval(t); res(w.WinkDirector); } } catch (e) {} }, 80);
    });
    el.querySelector('.pctl').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m === 'reset') { const sl = el.closest('.slide[data-seq]'); runProto(sl ? sl.querySelector('.proto') : el); }
      else if (b.dataset.m === 'pause') setPause(el, !el.classList.contains('is-paused'));
      else setMode(b.dataset.m);
    });
  });
  // 영상 멈춤/재생 (발표 중 설명할 때 잠깐 세워두기)
  async function setPause(el0, on) {
    const box = el0.closest('.slide'); for (const el of box ? box.querySelectorAll('.proto') : [el0]) {
    const d = await el.__ready; d.pause(on);
    el.classList.toggle('is-paused', on);
    el.querySelector('[data-m="pause"]').setAttribute('aria-label', on ? '재생' : '멈춤');
  } }
  // 폰 여러 대를 차례로(data-seq): 앞 폰 조작이 끝나면 다음 폰. 쉬는 폰은 흐리게(30%)
  async function runSeq(slide) {
    const list = [...slide.querySelectorAll('.proto')];
    const my = slide.__seq = (slide.__seq || 0) + 1;
    const ds = await Promise.all(list.map((e) => e.__ready));
    const on = () => slide.__seq === my && slide.classList.contains('is-active') && mode === 'video';
    while (on()) {
      list.forEach((e, j) => ds[j].hold(e.dataset.scene));
      for (let i = 0; i < list.length && on(); i++) {
        list.forEach((e, j) => e.classList.toggle('seq-idle', j !== i));
        await ds[i].playOnce(list[i].dataset.scene);
      }
      if (on()) await new Promise((r) => setTimeout(r, 900));
    }
    if (slide.__seq === my) list.forEach((e) => e.classList.remove('seq-idle'));
  }
  async function runProto(el) {
    const sl = el.closest('.slide');
    if (sl && sl.hasAttribute('data-seq')) {
      el.classList.remove('is-paused'); el.classList.toggle('is-live', mode === 'live');
      if (!sl.classList.contains('is-active')) return;
      if (mode === 'live') { sl.__seq = (sl.__seq || 0) + 1; el.classList.remove('seq-idle'); (await el.__ready).live(el.dataset.scene); return; }
      if (el === sl.querySelector('.proto')) runSeq(sl);
      return;
    }
    const d = await el.__ready;
    el.classList.remove('is-paused'); el.querySelector('[data-m="pause"]').setAttribute('aria-label', '멈춤');
    if (!el.closest('.slide').classList.contains('is-active')) return;
    el.classList.toggle('is-live', mode === 'live');
    if (mode === 'live') d.live(el.dataset.scene); else d.play(el.dataset.scene);
  }
  // 상태바 글자색: 앱 화면 맨 위(상태바 자리)의 배경이 어두우면 흰 글자로
  function tintBar(el) {
    try {
      const d = el.querySelector('iframe').contentDocument; if (!d) return;
      let dark = false;
      for (const n of d.elementsFromPoint(60, 28)) {
        const c = getComputedStyle(n).backgroundColor.match(/[\d.]+/g);
        if (!c || (c[3] !== undefined && +c[3] < .5)) continue;
        dark = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) < 128; break;
      }
      el.querySelector('.psb').classList.toggle('dark', dark);
    } catch (e) {}
  }
  setInterval(() => { stage.querySelectorAll('.slide.is-active .proto').forEach(tintBar); }, 250);
  async function stopProto(el) { const sl = el.closest('.slide'); if (sl) sl.__seq = (sl.__seq || 0) + 1; el.classList.remove('seq-idle'); const d = await el.__ready; d.stop(); }
  function syncModeUI() {
    document.documentElement.dataset.mode = mode;
    protos.forEach((el) => el.querySelectorAll('.pctl [data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode)));
  }
  function setMode(m) {
    mode = m; localStorage.setItem('wink-mode', m); syncModeUI();
    stage.querySelectorAll('.slide.is-active .proto').forEach(runProto);
  }
  syncModeUI();

  // ======================================================================
  // [구간 이동] 인트로 · 리서치 · WINK 소개 · 서비스 플로우 · 마무리
  //  화면 위쪽에 마우스를 가져가면 나타나고, G 키로 고정/해제. 누르면 그 구간 첫 장으로.
  // ======================================================================
  const SECTIONS = [['인트로', 'i-'], ['리서치', 's1-'], ['WINK 소개', 's2-01'], ['서비스 플로우', 's2-03'], ['마무리', 's3-20']];
  const secStart = SECTIONS.map(([name, pre]) => ({ name, at: slides.findIndex((s) => (s.dataset.id || '').startsWith(pre)) })).filter((x) => x.at >= 0);
  const secOf = (i) => { let k = 0; secStart.forEach((x, j) => { if (i >= x.at) k = j; }); return k; };
  const secnav = document.createElement('nav');
  secnav.id = 'secnav';
  secnav.innerHTML = secStart.map((x, j) => `<button data-i="${j}">${x.name}</button>`).join('');
  secnav.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) (SCROLL ? scrollToSlide : go)(secStart[+b.dataset.i].at); });
  if (SCROLL) {
    // 세로 보기: 화면 맨 위에 고정. 표지에서는 보이고, 2페이지부터는 위로 숨었다가 위쪽에 마우스를 올리면 나타난다
    const nb = document.createElement('div'); nb.id = 'navbar'; nb.appendChild(secnav); document.body.appendChild(nb); nb.style.zoom = zoom;
    addEventListener('mousemove', (e) => { secnav.__near = e.clientY < 110 * zoom; peekNav(); });
    document.addEventListener('mouseleave', () => { secnav.__near = false; peekNav(); });
  } else stage.appendChild(secnav);
  const peek = (on) => secnav.classList.toggle('peek', on);
  const peekNav = () => peek(!!(secnav.__near || secnav.__top));
  if (!SCROLL) stage.addEventListener('mousemove', (e) => { const sr = stageRect(); peek((e.clientY - sr.top) / (sr.height / H) < 110); });
  if (!SCROLL) stage.addEventListener('mouseleave', () => peek(false));
  function updateSecnav() { const k = secOf(cur); [...secnav.children].forEach((b, j) => b.classList.toggle('on', j === k)); }

  // ======================================================================
  // [모션] 자동 등장 모션: data-motion이 없는 글·박스에 읽는 순서대로 시차를 줘서 붙인다.
  //  글 → fade-up, 박스·이미지·폰 → rise, 형광펜(.mark) → wipe
  // ======================================================================
  const SKIP = 'style, script, .rail, .rail-now, .rail-dot, .steps, .glow, .pctl';
  const isText = (el) => /^(P|H\d|SPAN|SMALL)$/.test(el.tagName) || el.matches('.t-title, .t-center, .lbl, .h48, .b24, .t-msg');
  function pieces(parent) {
    const out = [];
    for (const el of parent.children) {
      if (el.matches(SKIP) || el.hasAttribute('data-motion')) continue;
      if (el.querySelector('[data-motion]')) { out.push(...pieces(el)); continue; }
      const cs = getComputedStyle(el);
      const transparent = cs.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.backgroundImage === 'none' && !el.matches('.vid, .esp-cam, .demo-box, .card2, .quote, .mcard');
      const kids = [...el.children].filter((c) => !c.matches(SKIP));
      if (transparent && kids.length >= 2 && /flex|grid/.test(cs.display) && !isText(el)) { out.push(...pieces(el)); continue; }
      out.push(el);
    }
    return out;
  }
  slides.forEach((s) => {
    const list = pieces(s).map((el) => ({ el, b: box(el) }));
    const bg = list.filter((p) => p.el.tagName === 'IMG' && (p.b.w >= 1200 || p.b.x < -20));
    const marks = list.filter((p) => p.el.matches('.mark'));
    const rest = list.filter((p) => !bg.includes(p) && !marks.includes(p));
    const flowSlide = s.classList.contains('is-flow');
    rest.sort((a, b) => {
      if (flowSlide) { const la = a.b.x < 860, lb = b.b.x < 860; if (la !== lb) return la ? -1 : 1; if (la) return a.b.y - b.b.y; }
      const ra = Math.round(a.b.y / 80), rb = Math.round(b.b.y / 80);
      return ra !== rb ? ra - rb : a.b.x - b.b.x;
    });
    bg.forEach((p) => { p.el.dataset.motion = 'fade'; p.el.style.animationDelay = '0s'; p.el.dataset.auto = ''; });
    const delay = new Map();
    // 단계가 이어지는 장(data-steps="단계가 시작되는 y")은 제목 다음에 단계 하나씩(그 단계의 글·그림·화살표를 같이) 왼쪽부터 차례로
    const stepsY = s.dataset.steps ? +s.dataset.steps : null;
    if (stepsY != null) {
      const isHead = (p) => p.b.y < stepsY || p.b.w > 1000;  // 화면을 가로지르는 선은 제목과 같이
      const head = rest.filter(isHead), body = rest.filter((p) => !isHead(p));
      head.forEach((p, i) => delay.set(p, 0.12 + i * 0.1));
      const cols = [];
      body.sort((a, b) => a.b.x - b.b.x).forEach((p) => {
        const c = cols[cols.length - 1];
        if (c && p.b.x < c.right - 20) { c.items.push(p); c.right = Math.max(c.right, p.b.x + p.b.w); }
        else cols.push({ items: [p], right: p.b.x + p.b.w });
      });
      let t = 0.12 + head.length * 0.1 + 0.2;
      cols.forEach((c) => {
        c.items.sort((a, b) => a.b.y - b.b.y).forEach((p, j) => delay.set(p, t + j * 0.08));
        t += c.items[0].b.w < 200 && c.items.length === 1 ? 0.2 : 0.45;  // 화살표·선은 짧게, 단계는 길게
      });
    } else rest.forEach((p, i) => delay.set(p, Math.min(0.12 + i * 0.1, 1.3)));
    const last = Math.max(0, ...delay.values());
    rest.forEach((p) => {
      p.el.dataset.motion = isText(p.el) ? 'fade-up' : 'rise';
      p.el.dataset.auto = '';
      p.el.style.animationDelay = delay.get(p).toFixed(2) + 's';
    });
    marks.forEach((p) => { p.el.dataset.motion = 'wipe'; p.el.style.animationDelay = (last + 0.25).toFixed(2) + 's'; });
  });

  // ---- 이동 ----
  let cur = -1;
  function go(i) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    // [건너뛰기] data-skip 장은 번호(=Figma 프레임 번호)는 그대로 두고, 넘길 때 건너뛴다
    // [터치 후 공개] data-hold 장은 처음 '다음'을 누르면 넘어가지 않고 숨겨둔 글(.tap-reveal)을 띄운다
    if (i === cur + 1 && slides[cur] && slides[cur].hasAttribute('data-hold') && !slides[cur].classList.contains('revealed')) { slides[cur].classList.add('revealed'); return; }
    const dir = i < cur ? -1 : 1;
    while (slides[i] && slides[i].hasAttribute('data-skip')) { const j = i + dir; if (j < 0 || j >= slides.length) break; i = j; }
    if (i === cur) return;
    document.documentElement.classList.toggle('back', i < cur);
    // 같은 탭 안 이동이면 왼쪽 글이 캐러셀처럼 짧게 넘어간다
    const pf = slides[cur] && slides[cur].__flow, nf = slides[i].__flow;
    document.documentElement.classList.toggle('same-tab', !!(pf && nf && pf.tab === nf.tab));
    // [이어지는 장] data-continue 장은 바로 앞 장에서 앞으로 넘어올 때 겹침 페이드 없이 바로 바꾼다(번쩍임 방지)
    const cut = i === cur + 1 && slides[i].hasAttribute('data-continue');
    document.documentElement.classList.toggle('cut', cut);
    const prev = slides[cur];
    if (prev) leave(prev);
    cur = i;
    enter(slides[cur]);
    updateFlow(slides[cur]);
    updateSecnav();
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
    s.querySelectorAll('.proto').forEach(runProto);
    s.dispatchEvent(new CustomEvent('slide:enter'));
  }
  function leave(s) {
    s.classList.remove('is-active', 'revealed');
    s.querySelectorAll('video[data-video]').forEach((v) => v.pause());
    s.querySelectorAll('.proto').forEach(stopProto);
    s.querySelectorAll('.vid > video').forEach((v) => { v.pause(); v.parentNode.classList.remove('vid-playing'); });
    s.dispatchEvent(new CustomEvent('slide:leave'));
  }
  // [모션] 다시 들어올 때마다 처음부터 재생되게 애니메이션을 리셋한다
  function restartMotion(s) {
    s.querySelectorAll('[data-motion]').forEach((el) => { el.style.animationName = 'none'; void el.offsetWidth; el.style.animationName = ''; });
  }

  // 키보드: 클릭과 똑같이 앞뒤 이동. 버튼을 누른 뒤나 영상이 열려 있을 때도 방향키가 먹도록 맨 먼저(capture) 받는다
  addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return;
    const k = e.key;
    if (SCROLL && !vidFull.isOpen()) {
      if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); scrollToSlide(cur + 1); }
      else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); scrollToSlide(cur - 1); }
      else if (k === 'Home') { e.preventDefault(); scrollToSlide(0); }
      else if (k === 'End') { e.preventDefault(); scrollToSlide(slides.length - 1); }
      else if (k === 'f' || k === 'F') { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }
      else if (k === 'm' || k === 'M') setMode(mode === 'video' ? 'live' : 'video');
      return;
    }
    if (vidFull.isOpen()) {
      if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'PageDown' || k === 'PageUp') { e.preventDefault(); vidFull.close(); go(cur + (k === 'ArrowRight' || k === 'PageDown' ? 1 : -1)); }
      else vidFull.key(e);
      return;
    }
    if (k === 'ArrowRight' || k === 'PageDown' || k === ' ' || k === 'Enter') { e.preventDefault(); go(cur + 1); }
    else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'Backspace') { e.preventDefault(); go(cur - 1); }
    else if (k === 'ArrowDown') { e.preventDefault(); if (!jumpChapter(1)) go(cur + 1); }
    else if (k === 'ArrowUp') { e.preventDefault(); if (!jumpChapter(-1)) go(cur - 1); }
    else if (/^[1-4]$/.test(k) && slides[cur].__flow) nav.children[+k - 1].click();
    else if (k === 'Home') go(0);
    else if (k === 'End') go(slides.length - 1);
    else if (k === 'f' || k === 'F') { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }
    else if (k === 'h' || k === 'H') hud.hidden = !hud.hidden;
    else if (k === 'm' || k === 'M') setMode(mode === 'video' ? 'live' : 'video');
    else if (k === 'g' || k === 'G') secnav.classList.toggle('pin');
    else if (k === 'r' || k === 'R') { const s = slides[cur]; s.classList.remove('is-active'); void s.offsetWidth; enter(s); }
  }, true);
  // 탭·점·버튼을 누른 뒤 포커스가 남아 있으면 스페이스·엔터가 그 버튼을 또 누르므로 바로 풀어 준다
  addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) setTimeout(() => b.blur(), 0); }, true);
  window.focus();
  stage.addEventListener('click', (e) => {
    const v = e.target.closest('.vid');
    if (v) { SCROLL ? inlineVid(v) : vidFull.open(v); return; }
    if (SCROLL) return;
    if (!e.target.closest('a, button, video, [data-interactive]')) go(cur + 1);
  });

  // [세로 보기] 영상은 확대하지 않고 그 자리에서 재생/멈춤
  function inlineVid(el) {
    let v = el.querySelector('video');
    if (!v) {
      v = document.createElement('video'); v.src = el.dataset.src || ''; v.playsInline = true;
      const img = el.querySelector('img'); if (img) { v.poster = img.src; img.remove(); }
      v.addEventListener('ended', () => el.classList.remove('vid-playing'));
      el.prepend(v);
    }
    if (v.paused) { v.play().catch(() => {}); el.classList.add('vid-playing'); } else { v.pause(); el.classList.remove('vid-playing'); }
  }

  // ======================================================================
  // [영상] 전체화면 재생 (Figma [일괄] 어노테이션)
  // <div class="vid" data-src="media/파일.mp4"><img src="포스터"></div>
  // 클릭하면 그 자리에서 화면 가득(라운딩 없이) 커지며 재생 · 스페이스/클릭 멈춤·재생 · ESC 닫기(제자리로 줄어듦)
  // ======================================================================
  const vidFull = (() => {
    let wrap = null, video = null, from = null, raf = 0;
    const rectOf = (el) => {
      const r = el.getBoundingClientRect(), k = stageRect().width / W;
      return { l: r.left, t: r.top, w: r.width, h: r.height, rad: (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) * k };
    };
    const place = (r) => Object.assign(wrap.style, { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px', borderRadius: r.rad + 'px' });
    function flash(kind) {
      const i = wrap.querySelector('.vf-icon'); i.className = 'vf-icon ' + kind;
      i.style.animation = 'none'; void i.offsetWidth; i.style.animation = '';
    }
    function toggle() { if (!video) return; if (video.paused) { video.play().catch(() => {}); flash('play'); } else { video.pause(); flash('pause'); } }
    function tick() { if (!video) return; const p = video.duration ? video.currentTime / video.duration : 0; wrap.querySelector('.vf-bar i').style.width = p * 100 + '%'; raf = requestAnimationFrame(tick); }
    function open(el) {
      if (wrap) return;
      from = el;
      const src = el.dataset.src, poster = el.querySelector('img')?.src || '';
      wrap = document.createElement('div'); wrap.id = 'vid-full';
      wrap.innerHTML = '<div class="vf-bar"><i></i></div><i class="vf-icon"></i><span class="vf-hint">스페이스 멈춤 · ESC 닫기</span>';
      video = document.createElement('video');
      video.src = src || ''; if (poster) video.poster = poster; video.playsInline = true;
      video.addEventListener('error', () => {
        if (!wrap || wrap.querySelector('.vid-missing')) return;
        const note = document.createElement('p'); note.className = 'vid-missing';
        note.textContent = `영상 파일이 아직 없어요: ${src || '(경로 없음)'}`;
        wrap.appendChild(note);
      });
      video.addEventListener('ended', () => flash('pause'));
      wrap.prepend(video);
      wrap.addEventListener('click', toggle);
      place(rectOf(el));
      document.body.appendChild(wrap);
      el.classList.add('vid-hidden');
      void wrap.offsetWidth;
      wrap.classList.add('on');
      place({ l: 0, t: 0, w: innerWidth, h: innerHeight, rad: 0 });
      if (src) video.play().catch(() => {}); else video.dispatchEvent(new Event('error'));
      raf = requestAnimationFrame(tick);
    }
    function close() {
      if (!wrap) return;
      const w = wrap, el = from; wrap = null; cancelAnimationFrame(raf);
      if (video) video.pause(); video = null;
      w.classList.remove('on');
      Object.assign(w.style, (() => { const r = rectOf(el); return { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px', borderRadius: r.rad + 'px' }; })());
      setTimeout(() => { el.classList.remove('vid-hidden'); w.remove(); }, 520);
    }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === ' ') { e.preventDefault(); toggle(); }
    }
    return { open, close, key, isOpen: () => !!wrap };
  })();

  // ---- 서버 연결 표시 (HUD) ----
  const hs = hud.querySelector('#hud-server');
  const showStatus = () => { hs.textContent = `서버 ${window.WinkLive.base || '(같은 주소)'} · ${window.WinkLive.connected ? '연결됨' : '연결 안 됨'}`; };
  window.WinkLive.on('status', showStatus); showStatus();

  const start = parseInt(location.hash.slice(1), 10);

  // ======================================================================
  // [세로 보기] 화면에 25% 이상 들어온 장은 모션·영상·폰이 재생되고, 화면 밖으로 나가면 멈춘다
  // ======================================================================
  function scrollToSlide(i, instant) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    const dir = i < cur ? -1 : 1;
    while (slides[i] && slides[i].hasAttribute('data-skip') && slides[i + dir]) i += dir;
    const sl = slides[i], pg = sl.__page; if (!pg) return;
    const top = scrollY + pg.el.getBoundingClientRect().top - stickTop + (sl.__step ? (sl.__step + (pg.scrub ? 0 : 0.2)) * STEP * zoom : 0);
    scrollTo({ top, behavior: instant ? 'instant' : 'smooth' });
  }
  if (SCROLL) {
    slides.forEach((s, i) => { const n = document.createElement('span'); n.className = 'slide-no'; n.textContent = String(i + 1).padStart(2, '0'); s.appendChild(n); });
    const html = document.documentElement;
    let lastY = scrollY, raf = 0;
    function switchStep(pg, idx) {
      const prev = pg.slides[pg.shown], next = pg.slides[idx];
      html.classList.toggle('same-tab', !!(prev.__flow && next.__flow));
      html.classList.toggle('cut', idx === pg.shown + 1 && next.hasAttribute('data-continue'));
      prev.classList.remove('is-shown'); if (prev.classList.contains('is-active')) leave(prev);
      next.classList.add('is-shown'); pg.shown = idx;
    }
    // [세로 보기 · 플로우 페이지] 스크롤에 맞춰 연속으로 움직인다 (등장 모션 없이):
    //  왼쪽 글 묶음은 캐러셀처럼 위로 밀려 올라가며 사라지고 다음 글이 아래에서 올라온다. 오른쪽 그림·폰은 겹쳐 바뀐다.
    pages.filter((pg) => pg.scrub).forEach((pg) => {
      pg.slides.forEach((s) => {
        s.__parts = [...s.children].filter((el) => !el.matches('style, script, .slide-no, .rail, .rail-now, .rail-dot, .steps'))
          .map((el) => { const b = box(el); return { el, left: b.x + b.w / 2 < 860 && b.w < 1000 }; });
      });
      pg.near = -1;
    });
    const clamp = (v) => Math.max(0, Math.min(1, v));
    function scrub(pg, pos) {
      pg.slides.forEach((s, i) => {
        const p = Math.max(-1, Math.min(1, pos - i)), a = Math.abs(p);
        const oL = clamp((0.55 - a) / 0.35), oR = clamp((0.6 - a) / 0.4);
        s.__parts.forEach(({ el, left }) => {
          el.style.opacity = left ? oL : oR;
          el.style.translate = left ? `0 ${(-p * 160).toFixed(1)}px` : `0 ${(-p * 40).toFixed(1)}px`;
        });
        s.style.visibility = a < 0.62 ? 'visible' : 'hidden';
        s.style.pointerEvents = a < 0.5 ? '' : 'none';
      });
    }
    function update() {
      raf = 0;
      if (scrollY !== lastY) html.classList.toggle('back', scrollY < lastY);
      lastY = scrollY;
      const vh = innerHeight;
      let best = null, bv = 0;
      pages.forEach((pg, k) => {
        const r = pg.el.getBoundingClientRect(), ir = pg.inner.getBoundingClientRect();
        const d = Math.max(0, ir.top - r.top);
        const pos = Math.min(pg.slides.length - 1, d / (STEP * zoom));
        const idx = pg.scrub ? Math.round(pos) : Math.min(pg.slides.length - 1, Math.floor(pos + 0.35));
        if (pg.scrub) scrub(pg, pos);
        if (idx !== pg.shown) { switchStep(pg, idx); if (pg.ui) updateFlow(pg.slides[idx], pg.ui); }
        const vis = Math.max(0, Math.min(ir.bottom, vh) - Math.max(ir.top, 0)) / ir.height;
        const s = pg.slides[pg.shown];
        if (vis >= 0.25 && !s.classList.contains('is-active')) { enter(s); s.classList.add('revealed'); }
        else if (vis === 0 && s.classList.contains('is-active')) leave(s);
        if (vis > bv) { bv = vis; best = s; }
        if (k === 0) { secnav.__top = vis > 0.5; peekNav(); }
      });
      if (best) {
        const i = slides.indexOf(best);
        if (i !== cur) {
          cur = i; updateSecnav();
          history.replaceState(null, '', `#${cur + 1}`);
          hud.querySelector('#hud-page').textContent = `${cur + 1} / ${slides.length} · ${best.dataset.id || ''}`;
        }
      }
    }
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
    addEventListener('resize', () => { fit(); update(); });
    // 플로우 페이지는 장마다 살짝 멈추는 자리(스냅)를 둔다
    pages.filter((pg) => pg.scrub).forEach((pg) => pg.slides.forEach((s, i) => {
      const m = document.createElement('i'); m.className = 'snap'; m.style.top = `calc(${i * STEP}px - var(--stick, 0px))`; pg.el.appendChild(m);
    }));
    cur = 0; fit();
    if (Number.isFinite(start) && slides[start - 1]) scrollToSlide(start - 1, true);
    update();
    return;
  }
  go(Number.isFinite(start) ? start - 1 : 0);
})();

// ---- [편지지 장] 19장(s1-16 주인공)에서 다음 장으로 넘어갈 때 편지지 속으로 들어가는 전환 (deck.css의 [편지지 장]) ----
// slide:leave는 장에서만 일어나는 이벤트라, 문서에서 capture로 받는다. 뒤로 갈 때(html.back)는 보통 전환 그대로.
document.addEventListener('slide:leave', (e) => {
  const s = e.target;
  if (!s.hasAttribute || !s.hasAttribute('data-letter')) return;
  const html = document.documentElement;
  if (html.classList.contains('scroll-mode')) return;
  if (html.classList.contains('back')) return;
  html.classList.add('letter-zoom');
  clearTimeout(window.__letterT1); clearTimeout(window.__letterT2);
  window.__letterT2 = setTimeout(() => html.classList.remove('letter-zoom'), 1400);
}, true);
// 확대 중에 다른 장으로 또 넘기면 바로 정리한다
document.addEventListener('slide:enter', (e) => {
  if (e.target.hasAttribute && e.target.hasAttribute('data-letter')) document.documentElement.classList.remove('letter-zoom', 'letter-hold');
}, true);
