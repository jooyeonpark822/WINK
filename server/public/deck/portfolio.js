// WINK 웹 포트폴리오 — 섹션(folio/*.html)을 이어 붙이고, 메뉴·폰·영상·모션을 붙인다.
// 섹션 순서를 바꾸거나 빼려면 아래 목록만 고치면 된다. 폰 장면 대본은 proto/bridge.js 의 SCENES.
(async () => {
  const LIST = ['01-hero', '02-overview', '03-background-meeting', '04-background-app', '05-question', '06-problem', '07-insight-show', '08-insight-case', '09-statement',
    '10-concept', '11-wingman-ai', '12-logotype', '13-type-color', '14-character', '15-ui-intro', '16-chevron', '17-three-steps', '18-seven-days',
    '19-feature01', '20-feature02', '21-feature03', '22-feature04', '23-feature05', '24-feature06', '25-feature07', '26-feature08',
    '27-video', '28-ecosystem', '29-closing', '30-device', '31-making', '32-credits', '33-end'];
  const STATIC = new URLSearchParams(location.search).has('static');
  const root = document.documentElement, page = document.getElementById('page'), wrap = document.getElementById('wrap');
  root.classList.toggle('static', STATIC);
  const V = Date.now(); // 고친 섹션·폰 화면이 바로 보이도록 늘 새로 받는다
  const parts = await Promise.all(LIST.map((n) => fetch(`folio/${n}.html?v=${V}`).then((r) => { if (!r.ok) throw new Error(n); return r.text(); })));
  page.innerHTML = parts.join('\n');
  const $ = (s, el = page) => el.querySelector(s), $$ = (s, el = page) => [...el.querySelectorAll(s)];
  const secs = $$('.sec');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const press = (el, fn) => { el.addEventListener('click', fn); el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } }); };
  // 화면에 들어오고 나갈 때 알려준다
  const watch = (els, fn, opt) => { const io = new IntersectionObserver((es) => es.forEach((e) => fn(e.target, e.isIntersecting, io)), opt); els.forEach((e) => io.observe(e)); return io; };

  // ---------- 너비 맞춤: 1920 좌표 그대로 확대/축소 ----------
  let s = 1;
  const nav = document.createElement('nav'); nav.id = 'fnav'; nav.setAttribute('aria-label', '페이지 이동');
  function fit() {
    const keep = s ? scrollY / s : 0;
    s = root.clientWidth / 1920;
    page.style.transform = s === 1 ? 'none' : `scale(${s})`;
    wrap.style.height = page.offsetHeight * s + 'px';
    nav.style.transform = `scale(${s})`;
    if (keep) scrollTo({ top: keep * s, behavior: 'instant' });
  }
  const goTo = (id) => { const el = document.getElementById(id); if (el) scrollTo({ top: el.offsetTop * s, behavior: 'smooth' }); };

  // ---------- 메뉴 ----------
  const pages = secs.filter((x) => x.dataset.group);
  const short = (t) => t.replace(/^Service Structure · /, '');
  const item = (p) => `<button type="button" data-go="${p.id}"><i>${String(pages.indexOf(p) + 1).padStart(2, '0')}</i>${short(p.dataset.title)}</button>`;
  const of = (g) => pages.filter((p) => p.dataset.group === g);
  nav.innerHTML = `<div class="nv-pill">${['Research', 'Service', 'Device'].map((g) => `<div class="nv-g" data-g="${g}"><button type="button" aria-haspopup="true" aria-expanded="false">${g}</button><div class="nv-drop">${of(g).map(item).join('')}</div></div>`).join('')}</div>
    <div class="nv-page"><button type="button" aria-haspopup="true" aria-expanded="false"><span>p.01</span><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
    <div class="nv-drop">${['표지', 'Research', 'Service', 'Device', '마무리'].map((g) => `<h6>${g}</h6>${of(g).map(item).join('')}`).join('')}</div></div>`;
  document.body.appendChild(nav);
  const menus = [...nav.querySelectorAll('.nv-g, .nv-page')];
  const open = (m) => menus.forEach((x) => { x.classList.toggle('open', x === m); x.firstElementChild.setAttribute('aria-expanded', x === m); });
  menus.forEach((m) => {
    m.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(m); });
    m.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') open(null); });
    m.firstElementChild.addEventListener('click', (e) => { if (e.detail === 0 || matchMedia('(hover: none)').matches) open(m.classList.contains('open') ? null : m); else open(m); });
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]'); if (b) { open(null); goTo(b.dataset.go); } else if (!e.target.closest('#fnav')) open(null);
  });
  let near = false, up = false, lastY = 0;
  function navState() {
    const y = scrollY / s, hero = y < secs[0].offsetHeight - 200;
    nav.classList.toggle('solid', !hero);
    nav.classList.toggle('show', hero || near || up || nav.contains(document.activeElement) && document.activeElement.matches(':focus-visible') || menus.some((m) => m.classList.contains('open')));
    const mid = y + innerHeight / s * .4; let cur = pages[0];
    pages.forEach((p) => { if (p.offsetTop <= mid) cur = p; });
    nav.querySelector('.nv-page span').textContent = 'p.' + String(pages.indexOf(cur) + 1).padStart(2, '0');
    nav.querySelectorAll('.nv-g').forEach((g) => g.classList.toggle('on', g.dataset.g === cur.dataset.group));
    nav.querySelectorAll('[data-go]').forEach((b) => b.classList.toggle('on', b.dataset.go === cur.id));
  }
  addEventListener('scroll', () => { if (matchMedia('(hover: none)').matches && Math.abs(scrollY - lastY) > 4) up = scrollY < lastY; lastY = scrollY; navState(); }, { passive: true }); // 손가락 화면은 위로 올릴 때 나온다
  addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; const n = e.clientY < Math.max(120 * s, 60) || !!e.target.closest?.('#fnav'); if (n !== near) { near = n; navState(); } });
  root.addEventListener('pointerleave', () => { near = false; navState(); });
  nav.addEventListener('focusin', navState); nav.addEventListener('focusout', () => setTimeout(navState));

  // ---------- 등장 모션 ----------
  const big = (el) => el.offsetWidth > 1500 && el.children.length > 0;
  function pick(el, sec, out) {
    for (const c of el.children) {
      if (c.matches('.phones, [data-mo], script, .pulse')) { if (c.matches('.phones')) out.push(...c.children); continue; }
      const cs = getComputedStyle(c);
      if (cs.display === 'contents') { pick(c, sec, out); continue; }
      const hasText = c.textContent.trim().length > 0, tall = c.offsetHeight > sec.offsetHeight * .9;
      if (cs.position === 'absolute' && !hasText && (c.offsetWidth >= 1700 || cs.mixBlendMode !== 'normal') && !c.matches('[data-rise]')) continue; // 배경 그림은 그대로
      if (tall && !hasText) continue;
      const painted = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || cs.overflow !== 'visible' && c.matches('[data-pairing]');
      if ((big(c) && !painted || tall && hasText) && !c.matches('p, [data-io]')) pick(c, sec, out);
      else if (c.offsetHeight > 0 || c.offsetWidth > 0) out.push(c);
    }
  }
  if (!STATIC) {
    const reveal = watch([], (el, inn, io) => {
      if (!inn) return; io.unobserve(el);
      el.classList.add('in'); el.addEventListener('animationend', (e) => { if (e.target === el) el.classList.remove('rv', 'in', 'rv-fade'); });
    }, { rootMargin: '0px 0px -10% 0px' });
    secs.forEach((sec) => {
      if (sec.id === '12-logotype' || sec.id === '16-chevron') return;
      const list = [];
      if (sec.id === '31-making') list.push(sec.firstElementChild.firstElementChild.firstElementChild); // 사진과 색 레이어가 겹쳐 있어 통째로 나타난다
      else pick(sec.firstElementChild, sec, list);
      const rows = new Map(); // 같은 줄에 있는 것끼리 왼쪽부터 시차
      list.forEach((el) => {
        const top = Math.round(el.getBoundingClientRect().top / 40), n = rows.get(top) || 0; rows.set(top, n + 1);
        const seq = el.parentElement.closest('[data-steps]');
        el.style.setProperty('--d', (seq ? n * .55 : Math.min(n * .1, .6)) + 's');
        if (getComputedStyle(el).display === 'inline') el.classList.add('rv-fade');
        el.classList.add('rv'); reveal.observe(el);
      });
    });
  }
  watch(secs, (el, inn) => el.classList.toggle('on', inn), { rootMargin: '0px' });

  // ---------- 반복 영상(투명 윙맨 등): 보일 때만 재생 ----------
  // Safari는 투명 webm을 못 그려서 같은 이름의 움직이는 webp로 바꾼다
  const safari = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
  $$('video[data-loop]').forEach((v) => {
    if (!safari || v.getAttribute('src').includes('s24-11')) return; // s24-11은 불투명 영상
    const im = new Image(); im.alt = ''; im.style.cssText = v.style.cssText; im.loading = 'lazy'; im.src = v.getAttribute('src').replace('.webm', '.webp'); v.replaceWith(im);
  });
  watch($$('video[data-loop]'), (v, inn) => { if (inn) v.play().catch(() => {}); else v.pause(); }, { rootMargin: '200px' });

  // ---------- 영상 플레이어: 보이면 소리 없이 미리보기, 누르면 소리와 함께 처음부터, 다시 누르면 멈춤 ----------
  const films = $$('[data-player]').map((el) => {
    const v = document.createElement('video'); Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'none' });
    v.poster = `assets/folio/poster-${el.dataset.player}.jpg`; v.src = `media/${el.dataset.player}.mp4`;
    el.prepend(v); if (el.matches('.film')) el.insertAdjacentHTML('beforeend', '<i class="film-btn"></i>');
    const f = { el, v, held: false };
    const quiet = () => { el.classList.remove('playing'); v.muted = true; v.loop = true; };
    press(el, () => {
      if (el.classList.contains('playing')) { v.pause(); el.classList.remove('playing'); f.held = true; return; }
      films.forEach((o) => { if (o !== f) o.quiet(); });
      if (!f.held) v.currentTime = 0;
      f.held = false; v.muted = false; v.loop = false; el.classList.add('playing'); v.play().catch(quiet);
    });
    v.addEventListener('ended', () => { f.held = false; quiet(); v.play().catch(() => {}); });
    f.quiet = quiet; return f;
  });
  watch(films.map((f) => f.el), (el, inn) => {
    const f = films.find((x) => x.el === el);
    if (!inn) { f.v.pause(); f.quiet(); f.held = false; } else if (!STATIC && !f.held) f.v.play().catch(() => {});
  }, { threshold: .35 });

  // ---------- 폰: 발표 장표와 같은 방식 (영상 = 가상 손가락이 대본대로 / 직접하기 = 직접 누르기) ----------
  let mode = localStorage.getItem('wink-mode') === 'live' ? 'live' : 'video';
  const groups = $$('.phones').map((box) => ({ box, list: $$('.proto', box), seq: box.hasAttribute('data-seq'), on: false, run: 0, built: false }));
  function build(g) {
    if (g.built) return; g.built = true;
    g.list.forEach((el) => {
      el.innerHTML = `<div class="pdev"><div class="pscr"><div class="psb"><b>9:41</b><i class="pisl"></i><span class="plv"><span class="pcell"><i style="height:5.9px"></i><i style="height:8.1px"></i><i style="height:10.3px"></i><i style="height:12.7px"></i></span><i class="pwifi"></i><i class="pbat"></i></span></div>
        <iframe src="proto/index.html?embed&v=${V}" title="WINK 앱 화면"></iframe><i class="phome"></i></div></div>
        <div class="pctl" role="group" aria-label="보기 방식"><button type="button" data-m="video">영상</button><button type="button" data-m="live">직접하기</button><div class="prow"><button type="button" data-m="pause" aria-label="멈춤"><svg class="i-pause" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="2.6" height="9" rx="1" fill="currentColor"/><rect x="7.4" y="1.5" width="2.6" height="9" rx="1" fill="currentColor"/></svg><svg class="i-play" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.8v8.4c0 .5.5.8.9.5l6.6-4.2a.6.6 0 000-1L3.9 1.3c-.4-.3-.9 0-.9.5z" fill="currentColor"/></svg></button><button type="button" data-m="reset" aria-label="처음부터"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 109-9 9 9 0 00-6.7 3L3 8"/><path d="M3 3v5h5"/></svg></button></div></div>`;
      const fr = $('iframe', el);
      el.__d = new Promise((res) => { const t = setInterval(() => { try { const w = fr.contentWindow; if (w && w.WinkDirector && w.__wink) { clearInterval(t); res(w.WinkDirector); } } catch (e) {} }, 80); });
      $('.pctl', el).addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.m === 'reset') start(g); else if (b.dataset.m === 'pause') pause(g, !el.classList.contains('is-paused')); else setMode(b.dataset.m);
      });
    });
    modeUI();
  }
  async function pause(g, on) { for (const el of g.list) { (await el.__d).pause(on); el.classList.toggle('is-paused', on); $('[data-m="pause"]', el).setAttribute('aria-label', on ? '재생' : '멈춤'); } }
  async function start(g) {
    build(g); const my = ++g.run, ds = await Promise.all(g.list.map((e) => e.__d)), ok = () => g.on && g.run === my;
    if (!ok()) return;
    g.list.forEach((e) => { e.classList.remove('is-paused', 'seq-idle'); e.classList.toggle('is-live', mode === 'live'); $('[data-m="pause"]', e).setAttribute('aria-label', '멈춤'); });
    if (mode === 'live') return g.list.forEach((e, i) => ds[i].live(e.dataset.scene));
    if (!g.seq) return g.list.forEach((e, i) => ds[i].play(e.dataset.scene));
    while (ok()) { // 두 폰을 차례로: 앞 폰이 끝나면 다음 폰, 쉬는 폰은 흐리게
      g.list.forEach((e, i) => ds[i].hold(e.dataset.scene));
      for (let i = 0; i < g.list.length && ok(); i++) { g.list.forEach((e, j) => e.classList.toggle('seq-idle', j !== i)); await ds[i].playOnce(g.list[i].dataset.scene); }
      if (ok()) await wait(900);
    }
  }
  async function stop(g) { g.run++; if (!g.built) return; for (const el of g.list) { el.classList.remove('seq-idle'); (await el.__d).stop(); } }
  function modeUI() { root.dataset.mode = mode; $$('.pctl [data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode)); }
  function setMode(m) { mode = m; localStorage.setItem('wink-mode', m); modeUI(); groups.forEach((g) => { if (g.on) start(g); }); }
  const gOf = (box) => groups.find((g) => g.box === box);
  watch(groups.map((g) => g.box), (b, inn, io) => { if (inn) { build(gOf(b)); io.unobserve(b); } }, { rootMargin: '1200px 0px' }); // 가까워지면 미리 연다
  watch(groups.map((g) => g.box), (b, inn) => { const g = gOf(b); if (inn === g.on) return; g.on = inn; if (inn) start(g); else stop(g); }, { threshold: .3 });
  function tint(el) { // 상태바 글자색: 앱 위쪽이 어두우면 흰색
    try {
      for (const n of $('iframe', el).contentDocument.elementsFromPoint(60, 28)) {
        const c = getComputedStyle(n).backgroundColor.match(/[\d.]+/g); if (!c || (c[3] !== undefined && +c[3] < .5)) continue;
        $('.psb', el).classList.toggle('dark', (.299 * c[0] + .587 * c[1] + .114 * c[2]) < 128); break;
      }
    } catch (e) {}
  }
  setInterval(() => groups.forEach((g) => { if (g.on) g.list.forEach(tint); }), 250);
  addEventListener('message', (e) => { if (e.origin === location.origin && e.data === 'wink-open-report') goTo('25-feature07'); }); // 매칭 결과 '리포트 확인하기'

  // ---------- 7일 여정: 네 단계를 차례로 밝힌다 ----------
  const days = $('[data-days]');
  if (!STATIC) {
    let run = 0;
    watch([days], async (el, inn) => {
      const my = ++run; el.classList.toggle('run', inn); [...el.children].forEach((c) => c.classList.remove('lit')); if (!inn) return;
      await wait(500);
      for (const c of el.children) { if (run !== my) return; c.classList.add('lit'); await wait(1300); }
    }, { threshold: .5 });
  }

  // ---------- 페어링 ----------
  const pair = $('[data-pairing]');
  pair.firstElementChild.insertAdjacentHTML('afterend', '<div class="pulse" style="left:828px;top:262px" aria-hidden="true"><i></i><i></i><i></i></div>');
  watch([pair], (el, inn) => { if (inn) el.classList.add('seen'); }, { threshold: .35 });
  const photo = pair.firstElementChild;
  if (!STATIC && !matchMedia('(prefers-reduced-motion: reduce)').matches) addEventListener('scroll', () => {
    const r = pair.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return;
    const k = ((r.top + r.height / 2) / innerHeight - .5) * -36; photo.style.translate = `0 ${k.toFixed(1)}px`; $('.pulse', pair).style.translate = photo.style.translate;
  }, { passive: true });

  // ---------- 윙맨 반응 체험 ----------
  const io = $('[data-io]'), SPOT = { heart: [89.14, 446, 461.35], shy: [312.08, 446, 1055.83], wink: [1143.95, 446, 461.35] }; // Figma 자리 (왼쪽 · 가운데 · 오른쪽)
  function react(k) {
    const free = [SPOT.heart, SPOT.wink], rest = ['heart', 'shy', 'wink'].filter((n) => n !== k);
    if (rest[0] === 'shy') rest.reverse(); // 왼쪽 자리는 하트, 오른쪽 자리는 윙크가 되도록 남은 윙맨 배치
    if (k === 'wink') rest.sort((a) => (a === 'heart' ? -1 : 1));
    const put = (n, [x, y, w]) => { const b = $(`[data-bird="${n}"]`, io); Object.assign(b.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: w + 'px', transform: 'none', zIndex: n === k ? 2 : 1 }); };
    put(k, SPOT.shy);
    if (k === 'heart') { put('shy', free[0]); put('wink', free[1]); } else rest.forEach((n, i) => put(n, free[i]));
    $$('[data-chip]', io).forEach((c) => { c.classList.toggle('on', c.dataset.chip === k); c.setAttribute('aria-pressed', c.dataset.chip === k); });
    const v = $(`[data-bird="${k}"] video`, io); if (v) { v.currentTime = 0; v.play().catch(() => {}); }
  }
  $$('[data-chip]', io).forEach((c) => press(c, () => react(c.dataset.chip)));
  react('shy');

  // ---------- 시나리오 대화 (Figma '시연 시나리오 구체화' 시연 01·03~07) ----------
  const W = 'w', A = 'a';
  const TALK = [
    [[W, '아영아 지금 데이트 가는구나!'], [A, '웅 맞아 오늘 데이트는 망원동에서 하기로 해서 지금 지하철타고 이동중이야.'], [W, '가는 길에 내가 강현이에 대해 말해줄 게 있어.'], [A, '오 뭔데? 궁금해'], [W, '강현이는 요즘 필름 카메라에 푹 빠져 있대. 오늘 사진 한 장 찍어 달라고 해 보는 건 어때?'], [A, '오오 좋은 꿀팁이네. 이따 꼭 한 번 써먹을게!']],
    [[W, '데이트 시작 전에, 오늘의 비밀 미션이야!\n오늘 미션은, 강현이의 윙맨이 3번 날갯짓 하도록 적극적으로 행동하는거야.'], [W, '원하면 오늘은 플러팅 멘트를 더 적극적으로 추천해줄께.\n미션을 성공하면 받는 다음 데이트 우선권도 잊지 마~'], [A, '알겠어. 근데 만나서 어색하면 어떡하지? 막상 긴장된다.'], [W, '어색해도 괜찮아~ 강현이도 처음엔 낯 가리구 긴장 많이 한대! 요즘 넷플릭스에서 재밌게 본 드라마 백일의 거짓말 얘기 먼저 꺼내보~는 건 어때? 강현이두 좋아하니까 바로 대화가 잘 통할거야!']],
    [[W, '지금 대화가 멈췄구나~ 강현이도 지금 심박이 오르는 거보니까 많이 긴장해서 말이 잘 안 나오나 봐'], [W, '강현이가 저번 휴가 때 스위스 다녀왔다는데 어땠는지 물어보면 어때?\n너도 스위스 다녀온 적 있잖아~ 겹치는 경험이 있을지도 몰라!'], [A, '스위스 너무 좋죠. 저도 작년에 다녀왔는데!']],
    [[W, '어? 지금 강현이 화장실 갔구나! 아영아, 나 너한테만 살짝 알려줄 게 있어~'], [W, '너 하나도 눈치 못 챘지? 아까 네가 강현이랑 눈 마주치고 웃었을 때, 강현이가 슬쩍 시선 피한 거!\n근데 그러고 나서 귀가 살짝 빨개지더라?'], [W, '눈 맞추면서 다정하게 웃어주는 사람한테 약한가 봐.']],
    [[A, '강현이랑 조금 더 가까워지고 싶은데 어떻게 하지?'], [W, '아까 사진 보여줄 때 강현이가 너 쪽으로 몸을 기울이더라.\n이번엔 휴대폰을 건네주지 말고, 네가 옆으로 가까이 가서 같이 사진을 넘겨 봐!']],
    [[W, '아영아, 오늘 너를 궁금해하는 사람이 한 명 더 있어. 만나볼래?'], [A, '누군데? 강현이보다 잘 맞을 것 같아?'], [W, '민준이 기억나? 처음엔 조금 낯을 가리는데, 친해지면 장난기가 되게 많대.\n아영이 너처럼 쉬는 날에 예쁜 카페 찾아다니는 것도 좋아하고!'], [A, '그럼 한 번 만나볼래! 데이트 수락한다고 전해줘.'], [W, '오케이~ 확인했어!']],
  ];
  const dlg = document.createElement('dialog'); dlg.id = 'talk'; dlg.setAttribute('aria-labelledby', 'tk-t');
  dlg.innerHTML = '<div class="tk-h"><div><p></p><h3 id="tk-t"></h3></div><button type="button" data-x aria-label="닫기">✕</button></div><div class="tk-b" aria-live="polite"></div><div class="tk-f"><button type="button" data-re>다시 보기</button></div>';
  document.body.appendChild(dlg);
  let talk = 0, cur = 0;
  async function say(i) {
    const my = ++talk, box = dlg.querySelector('.tk-b'); cur = i; box.textContent = '';
    await wait(350);
    for (const [who, text] of TALK[i]) {
      if (talk !== my) return;
      const d = document.createElement('div'); d.className = `tk-m ${who} dots`; d.innerHTML = '<i></i><i></i><i></i>'; box.append(d); box.scrollTo({ top: 1e5, behavior: 'smooth' });
      await wait(700); if (talk !== my) return;
      const m = document.createElement('div'); m.className = `tk-m ${who}`; const n = document.createElement('small'); n.textContent = who === W ? '윙맨' : '아영'; m.append(n, text);
      d.replaceWith(m); box.scrollTo({ top: 1e5, behavior: 'smooth' });
      await wait(Math.min(900 + text.length * 22, 2600));
    }
  }
  $$('[data-talk]').forEach((c) => press(c, () => {
    const [tag, title] = [...c.children].slice(2, 4).map((x) => (x.children.length ? [...x.children].map((p) => p.textContent.trim()).join(' ') : x.textContent.trim()));
    dlg.querySelector('p').textContent = tag; dlg.querySelector('h3').textContent = title; dlg.showModal(); say(+c.dataset.talk);
  }));
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-x]')) dlg.close(); else if (e.target.closest('[data-re]')) say(cur); });
  dlg.addEventListener('close', () => { talk++; });

  fit(); navState();
  addEventListener('resize', () => { fit(); navState(); });
  if (location.hash) document.fonts.ready.then(() => { const el = document.getElementById(location.hash.slice(1)); if (el) scrollTo({ top: el.offsetTop * s, behavior: 'instant' }); });
  root.dataset.ready = '1';
})();
