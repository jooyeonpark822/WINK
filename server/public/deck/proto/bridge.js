/* WINK 장표 ↔ 모바일 프로토타입 연결
 * 원본: https://wink-ui-wheat.vercel.app (화면·동작은 그대로, 장표 안에서만 쓰는 장치를 덧붙임)
 *
 * 장표(deck.js)가 iframe 안의 window.WinkDirector 를 직접 부른다.
 *   play(scene)  : [영상] 모드. 가상 손가락이 장면 대본대로 눌러 보이며 반복 재생
 *   live(scene)  : [직접하기] 모드. 장면 첫 화면에서 멈춰 두고 사람이 직접 누른다
 *   stop()       : 재생 멈춤
 * 장면 대본은 아래 SCENES 에 있다. 한 단계 형식:
 *   { set: {...} }              상태를 바로 바꿈 (화면 이동 포함: { screen: 'feed' })
 *   { tap: '선택자', text }      손가락이 가서 누름 (text가 있으면 그 글자가 들어간 요소)
 *   { type: '선택자', text }     글자를 한 자씩 입력
 *   { drag: '선택자', to: '선택자' } 끌어서 놓기 (지도 탐색) · to 대신 out: true 면 지도 원 밖으로
 *   { fx: 'match' }              매칭 결과 등장 효과(사진 날아듦·하트·꽃가루) 다시 재생
 *   { scroll: 위치px }           화면 본문 스크롤
 *   { wait: ms }
 */
(function () {
  const app = () => window.__wink;
  // 영상 멈춤: 멈춰 있는 동안은 대본의 기다림(sleep)이 끝나지 않는다
  let paused = false;
  const sleep = async (ms) => { let left = ms; while (left > 0 || paused) { await new Promise((r) => setTimeout(r, 50)); if (!paused) left -= 50; } };
  let token = 0;

  // ---- 장면 대본 (각 플로우 슬라이드에 맞는 부분만) ----
  const BASE = { hist: [], wcPick: null, wcDone: false, styles: [], meggi: false, wingFound: false, wingConnected: false, playing: false,
    pstat: {}, interest: 2, heartOn: false, photoIdx: 0, detail: null, picker: false, picked: [], msgs: [], chatWith: null, typing: false, replyN: 0,
    songQ: '', song: null, reason: '', guessR: 0, guesses: [], guessPick: null, editOpen: false, rtab: 'yeon', dday: 1, day: 4, ticket: false, mrMeggi: false, reqs: false, reqPick: '강현', pickReq: '강현', meggiDay4: false, noCourse: false, toast: null };
  const SCENES = {
    // s2-03 프로필 사진: 얼굴 → 전신 → 추가 사진
    profile: { start: { screen: 'photos', photos: { face: false, body: false, extras: [], seq: 0 } }, steps: [
      { wait: 700 }, { tap: '.slot.empty' }, { wait: 500 }, { tap: '.slot.empty' }, { wait: 500 }, { tap: '.mini:not(.x)' }, { wait: 700 },
      { tap: '.btn' }, { wait: 600 }, { tap: '.best', text: '직업' }, { wait: 400 }, { tap: '.btn' }, { wait: 1600 }] },
    // s2-04 밸런스 게임 → 결과 → 만남 성향 → 메기 제안
    balance: { start: { screen: 'wc' }, steps: [
      { wait: 900 }, { tap: '.wcard', text: '매일' }, { wait: 1900 }, { tap: '.btn' }, { wait: 600 },
      { tap: '.chip', text: '즉흥적인 만남' }, { tap: '.chip', text: '예상 못 한 상황' }, { tap: '.chip', text: '분위기 메이커' }, { tap: '.chip', text: '익숙한 장소' }, { tap: '.chip', text: '진지한 대화' }, { tap: '.chip', text: '챙겨주는 상황' }, { wait: 500 },
      { tap: '.btn' }, { wait: 2600 }] },
    // s2-05 윙맨 연동 → 보이스톤
    wing: { start: { screen: 'wingIntro' }, steps: [
      { wait: 900 }, { tap: '.btn' }, { wait: 2900 }, { tap: '.rowc' }, { wait: 1300 }, { tap: '.btn' }, { wait: 700 },
      { tap: '.vopt', text: '재치' }, { wait: 300 }, { tap: '.circ' }, { wait: 1900 }, { tap: '.btn' }, { wait: 2200 }] },
    // s2-08 반경 탐색: 얼굴/몸 사진 전환 → 프로필 → 관심 → 끌어서 관심 영역에 담기
    explore: { start: { screen: 'explore', mode: 'face' }, steps: [
      { wait: 1200 }, { tap: '.seg button', text: '몸' }, { wait: 1300 }, { tap: '.seg button', text: '얼굴' }, { wait: 800 },
      { tap: '.bub[data-pid="jy"]' }, { wait: 1000 }, { tap: '.pcard' }, { wait: 900 }, { tap: '.btn.pink' }, { wait: 1500 },
      { drag: '.bub[data-pid="c"]', to: '.heart' }, { wait: 2000 }] },
    // s2-09 3:3 매칭: 매칭 전 → 매칭됨 → 그룹 입장
    match: { start: { screen: 'group', groupMatched: false, groupEntered: false }, steps: [
      { wait: 2000 }, { set: { groupMatched: true } }, { wait: 2800 }, { tap: '.btn' }, { wait: 2200 }] },
    // s2-11 일상 공유: 사진 올리기 → 사진 보고 말 걸기 → 1:1 대화
    feed: { start: { screen: 'feed', groupMatched: true, groupEntered: true, courseArrived: false, dayPosts: null }, steps: [
      { wait: 1000 }, { tap: '.fab' }, { wait: 700 }, { tap: '.pitem' }, { tap: '.pitem:nth-child(4)' }, { wait: 400 }, { tap: '[aria-label="올리기"]' }, { wait: 1300 },
      { tap: '.post', text: '강현' }, { wait: 1000 }, { type: '[aria-label="이 사진으로 말 걸기"]', text: '사진 분위기 너무 좋아요!' }, { tap: '.send' }, { wait: 3400 }] },
    // s2-12 밤 이벤트 GUESS WHO
    guess: { start: { screen: 'gw1' }, steps: [
      { wait: 1200 }, { tap: '.btn' }, { wait: 1300 }, { tap: '.btn' }, { wait: 600 },
      { type: '[aria-label="노래 검색"]', text: '잔나비' }, { wait: 300 }, { tap: '.res' }, { wait: 300 },
      { type: '[aria-label="이유 한 줄"]', text: '퇴근길에 꼭 들어요' }, { tap: '.btn' }, { wait: 2600 }, { tap: '.btn' }, { wait: 900 },
      { tap: '.who', text: '서진' }, { wait: 1000 }, { tap: '.who', text: '강현' }, { wait: 1000 }, { tap: '.who', text: '민준' }, { wait: 2600 }] },
    // s3-02 데이트 준비: 코스 도착 알림 → 코스·드레스코드
    course: { start: { screen: 'feed', groupMatched: true, groupEntered: true, courseArrived: true, partner: '강현', dress: 'point' }, steps: [
      { wait: 1200 }, { tap: '.banner' }, { wait: 1400 }, { scroll: 480 }, { wait: 900 }, { scroll: 970 }, { wait: 700 },
      { tap: '.rowc', text: '메인 컬러' }, { wait: 1000 }, { tap: '.btn.pink', text: '이 코스로 할게요' }, { wait: 2400 }] },
    // s3-11 메기 등장: 메기 제안 → 비밀 역할 카드 → 어두운 피드
    meggi: { start: { screen: 'meggi', meggi: false, meggiDay4: true, groupMatched: true, groupEntered: true }, steps: [
      { wait: 900 }, { tap: '.btn.pink' }, { wait: 1300 }, { tap: '.btn.pink', text: '그룹 입장하기' }, { wait: 2600 }] },
    // s3-16 미션 결과: 일반 결과 → 메기 결과 → 확인 → 피드에 데이트 우선권 도착
    result: { start: { screen: 'mresult', mrMeggi: false, groupMatched: true, groupEntered: true }, steps: [
      { wait: 1800 }, { tap: '[data-scr=mresult] .btn' }, { wait: 3200 }] },
    resultM: { start: { screen: 'mresult', mrMeggi: true, meggiDay4: true, groupMatched: true, groupEntered: true }, steps: [
      { wait: 1800 }, { tap: '[data-scr=mresult] .btn' }, { wait: 3200 }] },
    // s3-17 데이트 우선권 사용 (폰 2대 차례로): ① 피드 → 우선권으로 데이트 신청  ② 피드 → 신청 받기
    reqSend: { start: { screen: 'feed', noCourse: true, ticket: true, reqs: false, reqPick: '서진', groupMatched: true, groupEntered: true }, steps: [
      { wait: 900 }, { tap: '.tkfab' }, { wait: 800 }, { tap: '.rqc', text: '강현' }, { wait: 500 }, { tap: '[data-scr=dreq] .btn' }, { wait: 3300 }] },
    reqGet: { start: { screen: 'feed', noCourse: true, ticket: false, reqs: true, pickReq: '민준', groupMatched: true, groupEntered: true }, steps: [
      { wait: 900 }, { tap: '.banner', text: '데이트 신청' }, { wait: 800 }, { tap: '.rqc', text: '강현' }, { wait: 500 }, { tap: '[data-scr=dpick] .btn' }, { wait: 3400 }] },
    // s3-18 데이팅 리포트: 기록 → 연프 리포트 → 데이트 리포트
    report: { start: { screen: 'records' }, steps: [
      { wait: 1000 }, { tap: '.season' }, { wait: 1300 }, { scroll: 420 }, { wait: 1200 }, { tap: '.rtabs button', text: '데이트 리포트' }, { wait: 1300 },
      { tap: '.ddays button', text: '3' }, { wait: 1200 }, { scroll: 360 }, { wait: 1600 }] },

    // ---- 웹 포트폴리오(portfolio.html) 전용 장면 ----
    // Feature 01: 밸런스 게임 → 만남 성향 → 윙맨 탐색(레이더) → W-0412 연결
    taste: { start: { screen: 'wc' }, steps: [
      { wait: 900 }, { tap: '.wcard', text: '매일' }, { wait: 1700 }, { tap: '.btn' }, { wait: 500 },
      { tap: '.chip', text: '즉흥적인 만남' }, { tap: '.chip', text: '분위기 메이커' }, { tap: '.chip', text: '진지한 대화' }, { wait: 400 },
      { tap: '.btn' }, { wait: 1300 }, { tap: '.link', text: '일반 참가자' }, { wait: 900 }, { tap: '.btn' }, { wait: 2900 }, { tap: '.rowc' }, { wait: 2600 }] },
    // Feature 02: 얼굴/몸 전환 → 프로필 → 관심 → 끌어서 관심에 담기 → 원 밖으로 끌어 내보내기
    exploreF: { start: { screen: 'explore', mode: 'face' }, steps: [
      { wait: 1200 }, { tap: '.seg button', text: '몸' }, { wait: 1300 }, { tap: '.seg button', text: '얼굴' }, { wait: 800 },
      { tap: '.bub[data-pid="jy"]' }, { wait: 1000 }, { tap: '.pcard' }, { wait: 900 }, { tap: '.btn.pink' }, { wait: 1500 },
      { drag: '.bub[data-pid="c"]', to: '.heart' }, { wait: 1800 }, { drag: '.bub[data-pid="b"]', out: true }, { wait: 1800 }] },
    // Feature 04: ① 질문에 답하고 노래 보내기  ② 추리 → 정답 공개
    guessQ: { start: { screen: 'gw1' }, steps: [
      { wait: 1000 }, { tap: '.btn' }, { wait: 1100 }, { tap: '.btn' }, { wait: 600 },
      { type: '[aria-label="노래 검색"]', text: '잔나비' }, { wait: 300 }, { tap: '.res' }, { wait: 300 },
      { type: '[aria-label="이유 한 줄"]', text: '퇴근길에 꼭 들어요' }, { tap: '.btn' }, { wait: 2600 }] },
    guessA: { start: { screen: 'gwGuess' }, steps: [
      { wait: 1100 }, { tap: '.who', text: '서진' }, { wait: 1000 }, { tap: '.who', text: '강현' }, { wait: 1000 }, { tap: '.who', text: '민준' }, { wait: 3200 }] },
    // Feature 05: 코스 + 드레스 코드 ? 안내 모달
    courseF: { start: { screen: 'feed', groupMatched: true, groupEntered: true, courseArrived: true, partner: '강현', dress: 'point' }, steps: [
      { wait: 1000 }, { tap: '.banner' }, { wait: 1400 }, { scroll: 480 }, { wait: 900 }, { scroll: 970 }, { wait: 600 },
      { tap: '.dchelp' }, { wait: 2200 }, { tap: '#wd-dcm button', within: '#wd-dcm' }, { wait: 500 },
      { tap: '.rowc', text: '메인 컬러' }, { wait: 900 }, { tap: '.btn.pink', text: '이 코스로 할게요' }, { wait: 2400 }] },
    // Feature 08: ① 호감 투표 → 확인 중 → 결과  ② 매칭 결과
    vote: { start: { screen: 'vote', vote: '민준', anon: true }, steps: [
      { wait: 1000 }, { tap: '.vc', text: '서진' }, { wait: 500 }, { tap: '.vc', text: '강현' }, { wait: 700 }, { tap: '.tgl' }, { wait: 700 }, { tap: '.tgl' }, { wait: 600 },
      { tap: '[data-scr=vote] .btn' }, { wait: 3400 }] },
    matched: { start: { screen: 'voteMatch', vote: '강현' }, steps: [
      { fx: 'match' }, { wait: 3600 }, { tap: '.btn.pink', text: '지금 연결하기' }, { wait: 2800 }] }
  };

  // ---- 가상 손가락 ----
  const finger = document.createElement('div');
  finger.id = 'wd-finger';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(finger));
  if (document.body) document.body.appendChild(finger);
  const st = document.createElement('style');
  st.textContent = `
  #wd-finger{position:fixed;left:50%;top:110%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;z-index:9999;pointer-events:none;
    background:rgba(255,84,169,.28);border:2px solid rgba(255,255,255,.95);box-shadow:0 4px 18px rgba(255,84,169,.35);opacity:0;
    transition:left .55s cubic-bezier(.3,.7,.2,1),top .55s cubic-bezier(.3,.7,.2,1),opacity .3s,transform .16s}
  #wd-finger.on{opacity:1} #wd-finger.press{transform:scale(.78);background:rgba(255,84,169,.5)}
  #wd-finger.drag{transition:opacity .3s,transform .16s}
  .wd-ripple{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:2px solid #FF54A9;z-index:9998;pointer-events:none;animation:wdR .5s ease-out forwards}
  @keyframes wdR{from{opacity:.9;transform:scale(.6)}to{opacity:0;transform:scale(1.9)}}
  html.wd-video .app *{cursor:default!important}
  html.wd-paused *, html.wd-paused *::before, html.wd-paused *::after{animation-play-state:paused!important}
  html.wd-live, html.wd-live *{cursor:none!important}
  html.wd-embed{--sat:60px;--sab:34px} html.wd-embed *{scrollbar-width:none} html.wd-embed *::-webkit-scrollbar{display:none} html.wd-embed .link{font-weight:500} html.wd-embed .chip{height:43px} html.wd-embed [data-scr=style] h1{margin-top:0!important} html.wd-embed [data-scr=style] .body>div{margin-top:45px!important} html.wd-embed [data-scr=wc] .body.mid:before{flex:0 0 6px} html.wd-embed [data-scr=wc] h1{margin-top:6px!important} html.wd-embed [data-scr=wc] .wc{margin-top:40px} html.wd-embed [data-scr=wc] .wcard{gap:24px} html.wd-embed [data-scr=meggi] .body{transform:translateY(-59px)} html.wd-embed [data-scr=course] .body>div:first-child{margin-top:27px!important} html.wd-embed [data-scr=course] .wchip{height:31px;padding:6px 12px 6px 10px;gap:4px;border-radius:1000px;background:#FFE0F0;font-size:12px;line-height:19px;font-weight:500;letter-spacing:0} html.wd-embed [data-scr=course] .body>div:first-child .wchip svg{width:14px;height:14px} html.wd-embed [data-scr=course] h1{margin-top:16px!important} html.wd-embed [data-scr=course] .tk{margin-top:40px;padding:22px 24px;border-radius:26px;background:#1A1C22} html.wd-embed [data-scr=course] .tk>div:first-child{gap:10px!important} html.wd-embed [data-scr=course] .tk>div:first-child .av{width:32px!important;height:32px!important;border:1.5px solid #1A1C22} html.wd-embed [data-scr=course] .tk>div:first-child .av+.av{margin-left:-8px!important} html.wd-embed [data-scr=course] .tk>p:nth-of-type(1){margin-top:20px!important;font-size:12px;line-height:17px} html.wd-embed [data-scr=course] .tk>p:nth-of-type(2){margin-top:4px!important;font-size:36px!important;line-height:50px!important} html.wd-embed [data-scr=course] .tk>div:nth-of-type(2){margin-top:20px!important;padding:12px 16px!important;border-radius:16px!important;background:rgba(255,255,255,.08)!important;gap:12px!important} html.wd-embed [data-scr=course] .tk>div:nth-of-type(2) svg{width:20px;height:20px} html.wd-embed [data-scr=course] .tk>div:nth-of-type(2) .t-13{line-height:17px} html.wd-embed [data-scr=course] .tk>div:nth-of-type(2) .t-15m{line-height:20px;margin-top:2px} html.wd-embed [data-scr=course] .tk .perf{margin:20px 0} html.wd-embed [data-scr=course] .tk .perf:before,html.wd-embed [data-scr=course] .tk .perf:after{width:20px;height:20px;top:-11px} html.wd-embed [data-scr=course] .tk .perf:before{left:-34px} html.wd-embed [data-scr=course] .tk .perf:after{right:-34px} html.wd-embed [data-scr=course] .tk>div:last-child>span{gap:2px} html.wd-embed [data-scr=course] .body>div[style*='space-between']{margin:40px 0 12px!important} html.wd-embed [data-scr=course] .body>div[style*='space-between'] .t-13r{color:#484E57} html.wd-embed [data-scr=course] .body>div:not([role])[style*='flex-direction: column; gap: 8px']>.rowc{height:64px;min-height:0;padding:0 16px;border-radius:20px;gap:16px} html.wd-embed [data-scr=course] .rowc .ico{width:40px;height:40px;border-radius:12px} html.wd-embed [data-scr=course] .rowc .ico svg{width:20px;height:20px} html.wd-embed [data-scr=course] .card{padding:24px!important;border-radius:26px} html.wd-embed [data-scr=course] .tl{padding-left:24px} html.wd-embed [data-scr=course] .tl:before{left:3.5px;top:14px;bottom:62px} html.wd-embed [data-scr=course] .tl .pt{padding:0 0 24px;gap:4px} html.wd-embed [data-scr=course] .tl .pt:has(+.mission){padding-bottom:12px} html.wd-embed [data-scr=course] .tl .pt:last-child{padding-bottom:0} html.wd-embed [data-scr=course] .tl .pt:before{left:-24px;top:4px;width:8px;height:8px;background:#818892} html.wd-embed [data-scr=course] .tl .mission{margin:0 0 24px;padding:12px 16px;border-radius:12px;background:#FFF3F9;gap:2px} html.wd-embed [data-scr=course] .body>div:has(>.dchelp){margin:40px 0 16px!important} html.wd-embed [data-scr=course] .dchelp{width:24px;height:24px} html.wd-embed [data-scr=course] .dchelp svg{width:24px;height:24px} html.wd-embed [data-scr=course] .coral{height:120px;padding:20px 24px;border-radius:16px;display:flex;flex-direction:column;justify-content:center} html.wd-embed [data-scr=course] .coral .t-21{font-weight:500;letter-spacing:-0.015em} html.wd-embed [data-scr=course] .coral .t-13r{margin-top:8px!important;font-size:14px;line-height:22px;letter-spacing:-0.01em} html.wd-embed [data-scr=course] [role=radiogroup]{margin-top:12px!important;gap:8px!important} html.wd-embed [data-scr=course] [role=radiogroup] .rowc{height:74px;min-height:0;padding:0 24px;border-radius:20px} html.wd-embed [data-scr=course] .card .t-13,html.wd-embed [data-scr=course] .rowc .t-13{line-height:19px} html.wd-embed [data-scr=course] .card .t-15m,html.wd-embed [data-scr=course] .rowc .t-15m{line-height:22px} html.wd-embed [data-scr=course] [role=radiogroup] .rt{gap:1px} html.wd-embed [data-scr=course] [role=radiogroup] .chk,html.wd-embed [data-scr=course] [role=radiogroup] .radio{width:24px;height:24px} html.wd-embed [data-scr=course] .body>.rowc:has(img.av){margin-top:40px!important;min-height:75px;padding:16px;border-radius:20px;gap:12px} html.wd-embed [data-scr=course] .body>.rowc:has(img.av) img.av{width:40px!important;height:40px!important} html.wd-embed [data-scr=course] .body>.rowc:has(img.av) .wchip{height:29px;padding:5px 10px 5px 8px!important;gap:2px;font-weight:300} html.wd-embed [data-scr=course] .body>.rowc:has(img.av) .wchip svg{width:12px;height:12px} html.wd-embed [data-scr=course] .btn{height:50px} html.wd-embed [data-scr=feed] .body{padding-top:26px!important} html.wd-embed [data-scr=mresult] .top{margin-top:-2px} html.wd-embed .evt{height:36px;padding:0 18px 0 12px;gap:4px;border-radius:18px;font-weight:500;letter-spacing:-0.005em} html.wd-embed .evt svg{width:16px;height:16px} html.wd-embed [data-scr=feed] .days{margin-top:24px;padding:6px;border-radius:20px} html.wd-embed [data-scr=feed] .day{height:52px;border-radius:14px} html.wd-embed [data-scr=feed] .banner{margin-top:24px;padding:16px 20px 16px 16px;gap:16px;min-height:92px} html.wd-embed [data-scr=feed] .grid2{margin-top:24px;gap:16px} .pwrap{position:relative} .pwrap>.post{width:100%;z-index:1} .pback{position:absolute;inset:0;width:90.5%;height:100%;margin:auto;object-fit:cover;border-radius:20px;transform:translate(-9px,-7px) rotate(-4deg);filter:brightness(.55);opacity:.95;pointer-events:none} .dchelp{border:0;background:none;padding:0;width:20px;height:24px;display:flex;align-items:center;justify-content:center;cursor:pointer} #wd-dcm{position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.5);display:flex;align-items:center;padding:0 24px;animation:fadeIn .25s both} #wd-dcm .card{width:100%;background:#fff;border-radius:28px;padding:32px 24px 24px;display:flex;flex-direction:column;gap:24px;color:#1A1C22;letter-spacing:0} #wd-dcm h2{margin:0;font-size:20px;line-height:28px;font-weight:500} #wd-dcm .ds{margin:8px 0 0;font-size:14px;line-height:21px;font-weight:300;color:#656C76} #wd-dcm ol{list-style:none;margin:0;padding:20px;border-radius:20px;background:#F3F4F6;display:flex;flex-direction:column;gap:16px} #wd-dcm li{display:flex;gap:12px} #wd-dcm li i{flex:none;width:24px;height:24px;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;font-style:normal;font-size:10px;font-weight:500;color:#656C76} #wd-dcm li b{display:block;font-size:14px;line-height:21px;font-weight:500} #wd-dcm li span{display:block;margin-top:2px;font-size:12px;line-height:18px;font-weight:300;color:#656C76} #wd-dcm button{height:54px;border:0;border-radius:27px;background:#1A1C22;color:#fff;font:inherit;font-size:16px;font-weight:500;letter-spacing:-0.01em} html.wd-embed [data-scr=meggi] .body>div.t-15{margin-top:38px!important;gap:16.5px!important;padding:24px 32px!important;border-radius:24px!important;background:#1A1C22!important;font-size:14px;line-height:21px} html.wd-embed [data-scr=meggi] .body>div.t-15>div{gap:8px!important} html.wd-embed [data-scr=meggi] .body>div.t-15 .lime{width:24px;font-weight:700;color:#F3FF82} html.wd-embed [data-scr=meggi] .qbox{width:64px;height:64px;border-radius:20px;background:#1A1C22;color:#F3FF82;font-size:20px;font-weight:700} html.wd-embed [data-scr=meggi] .back{background:#1A1C22} html.wd-embed [data-scr=meggi] h1{margin-top:32px!important} html.wd-embed [data-scr=meggi] .sub{font-size:14px;color:#A5ABB3} html.wd-embed [data-scr=meggi] .link{height:54px} html.wd-embed [data-scr=ready] .foot{gap:5px!important} html.wd-embed [data-scr=ready] .foot .btn{margin-top:16px} html.wd-embed .vopt{font-size:14px} html.wd-embed .vopt.on{font-weight:500} html.wd-embed [data-scr=voice] .body>div:last-child{margin-bottom:30px} html.wd-embed [data-scr=secret] .body{display:block;padding-top:46px} html.wd-embed [data-scr=secret] .secret{width:306px;height:401px;min-height:0;padding:32px 22px 0;border-radius:36px;justify-content:flex-start;background:#1A1C22;box-sizing:border-box} html.wd-embed [data-scr=secret] .secret .t-13{font-size:12px;line-height:19px;color:#F3FF82} html.wd-embed [data-scr=secret] h1{margin-top:60px!important} html.wd-embed [data-scr=secret] .secret .t-15l{margin-top:21px!important;font-size:14px;line-height:21.5px;color:#A5ABB3!important} html.wd-embed [data-scr=secret] .foot{padding-bottom:44px} html.wd-embed [data-scr=report] .rtabs{margin-top:9px} html.wd-embed [data-scr=report] .body:has(.ddays){padding-top:63px!important} html.wd-embed .foot{padding-bottom:52px} html.wd-embed .vs{font-size:12px} html.wd-embed [data-scr=wingSearch] .body{transform:translateY(-33px)} html.wd-embed [data-scr=ready] .body{transform:translateY(-11px)} html.wd-embed [data-scr=voice] .body.mid:before,html.wd-embed [data-scr=voice] .body.mid:after{flex:0 0 0} html.wd-embed [data-scr=voice] h1{margin-top:6px!important} html.wd-embed [data-scr=voice] .body>div:last-child{margin-top:auto!important} html.wd-embed [data-scr=group] .body{transform:translateY(38px)} html.wd-embed [data-scr=group] .foot{padding-bottom:108px!important} html.wd-embed .tabbar{left:21px;right:21px;height:62px;padding:4px} html.wd-embed,html.wd-embed body{background:#FAFAFB} html.wd-embed .app{max-width:none}
  /* 35 코스 수정 바텀시트: Figma 06a Bottom Sheet(1772:9468) 간격 */
  html.wd-embed .sheet:has(textarea){padding:12px 24px 58px} html.wd-embed .sheet:has(textarea) .handle{margin:0 auto;width:36px;height:5px;border-radius:3px;background:#D9DBE0}
  html.wd-embed .sheet:has(textarea) h2{margin-top:24px!important;font-size:20px;line-height:28px;font-weight:600} html.wd-embed .sheet:has(textarea) h2+p{margin-top:8px!important;font-size:13px;line-height:18px}
  html.wd-embed .sheet:has(textarea) .lab{margin:24px 0 12px!important;font-size:12px;line-height:17px}
  html.wd-embed .sheet:has(textarea) .chip{height:40px;padding:8px 16px;font-size:14px;line-height:22px;font-weight:600} html.wd-embed .sheet:has(textarea) .chip[style*="20px"]{border-radius:999px!important}
  html.wd-embed .sheet:has(textarea) textarea{display:block;height:88px!important;border-radius:16px!important;padding:16px!important;font-size:14px!important;line-height:20px!important}
  html.wd-embed .sheet:has(textarea) .btn{margin-top:32px!important;height:50px;font-size:16px;font-weight:600}
  /* 26 이상형 VS·결과·만남 성향: Figma 01e·01g·01h (×1.34) */
  html.wd-embed [data-scr=wc] .wcstep{font-size:14px;line-height:1.55;font-weight:300;color:#656C76;margin:0}
  html.wd-embed [data-scr=wc] .wcstep+h1{margin-top:8px!important}
  html.wd-embed [data-scr=wc] .wc{gap:16px}
  html.wd-embed [data-scr=wc] .wcard .ph{aspect-ratio:auto;height:240px;border-radius:28px;box-shadow:0 6px 16px rgba(0,0,0,.08)}
  html.wd-embed [data-scr=wc] .wcard span{font-size:14px;line-height:1.55;font-weight:500;color:#484E57}
  html.wd-embed [data-scr=wc] .vs{top:120px;width:40px;height:40px;font-size:12px}
  html.wd-embed [data-scr=wcResult] .body.mid:before{flex:0 0 0!important} html.wd-embed [data-scr=wcResult] h1{margin-top:14px!important}
  html.wd-embed [data-scr=wcResult] .sub{margin-top:8px;font-size:14px;color:#656C76}
  html.wd-embed [data-scr=style] .sub{margin-top:8px}
  html.wd-embed [data-scr=style] .body>div{display:grid!important;grid-template-columns:1fr 1fr;gap:16px!important;max-width:none!important;margin-top:48px!important}
  html.wd-embed [data-scr=style] .chip{height:38px;padding:0 16px;border-radius:12px;font-size:14px;font-weight:600}
  html.wd-embed [data-scr=style] .chip:nth-child(odd){justify-self:end} html.wd-embed [data-scr=style] .chip:nth-child(even){justify-self:start}
  html.wd-embed [data-scr=style]:after{content:'';position:absolute;left:0;right:0;top:430px;height:311px;background:linear-gradient(rgba(250,250,251,0) 14.8%,#FAFAFB 47.4%);pointer-events:none;z-index:1}
  html.wd-embed [data-scr=style] .foot{position:relative;z-index:2}
  /* 27 보이스톤: Figma 01n 간격 (300→402, ×1.34) */
  html.wd-embed [data-scr=voice] .body.mid>h1{margin-top:14px!important}
  html.wd-embed [data-scr=voice] img.float{height:129px!important;margin:auto!important}
  html.wd-embed [data-scr=voice] .bubble{margin-top:0;padding:24px;border-radius:26px;gap:16px}
  html.wd-embed [data-scr=voice] .bubble:before{content:'';position:absolute;left:50%;top:-15px;translate:-50% 0;border:12px solid transparent;border-top:0;border-bottom:16px solid #fff}
  html.wd-embed [data-scr=voice] .bubble p{font-size:16px;line-height:1.55}
  html.wd-embed [data-scr=voice] .body .bubble+div:last-child{margin-top:24px!important} html.wd-embed [data-scr=voice] .body.mid{padding-bottom:0} html.wd-embed [data-scr=voice] .foot{padding-top:18px;padding-bottom:46px}
  html.wd-embed [data-scr=voice] .vopt{padding:16px 0;border-radius:16px;gap:16px;font-size:14px;line-height:1.55}
  html.wd-embed [data-scr=voice] .vopt img{height:64.5px}
  /* 31 3:3 그룹: Figma 03·03-2 간격 */
  html.wd-embed [data-scr=group] .body:has(.qgrid)>*{position:relative;top:-23px} html.wd-embed [data-scr=group] .qgrid{width:100%;box-sizing:border-box;padding:0 16px;column-gap:16px;row-gap:8px}
  html.wd-embed [data-scr=group] .qgrid div{aspect-ratio:auto;height:128.6px;border-radius:28px;background:#F3F4F6;color:#A5ABB3;font-size:20px;font-weight:500}
  html.wd-embed [data-scr=group] .qgrid+h2{margin-top:48px!important}
  html.wd-embed [data-scr=group] .qgrid~.sub{margin-top:16px}
  html.wd-embed [data-scr=group] .body:has(.mgrid)>*{position:relative;top:-32px} html.wd-embed [data-scr=group] .mgrid{width:100%;box-sizing:border-box;padding:0 20px;grid-template-columns:repeat(3,96px);justify-content:space-between;column-gap:0;row-gap:8px}
  html.wd-embed [data-scr=group] .mgrid img{width:96px;aspect-ratio:3/4;border-radius:28px;box-shadow:0 6px 16px rgba(0,0,0,.08)}
  html.wd-embed [data-scr=group] .mgrid img:nth-child(-n+3){margin-left:-4px} html.wd-embed [data-scr=group] .mgrid img:nth-child(n+4){margin-left:4px}
  html.wd-embed [data-scr=group] .mgrid+h2{margin-top:44px!important}
  /* 30 지도: Figma 02 지도 탐색 핀 크기(70~78)·모서리 24·관심 카드 96 */
  html.wd-embed [data-scr=explore] .bub{width:var(--s,62px);height:var(--s,62px);border-radius:24px} html.wd-embed [data-scr=explore] .bub img{border-radius:24px;box-shadow:0 6px 16px rgba(0,0,0,.08)}
  html.wd-embed [data-scr=explore] .heart{width:96px;height:96px;border-radius:28px;top:47.6%}
  /* 53 리포트: Figma 05a·05b·05c 간격 */
  html.wd-embed [data-scr=report] .rstats{border-radius:26px;padding:24px 0;height:98px;box-sizing:border-box} html.wd-embed [data-scr=report] .rstats .t-21{font-size:20px;line-height:29px} html.wd-embed [data-scr=report] .rstats .t-13r{font-size:12px;line-height:19px}
  html.wd-embed [data-scr=report] .lab{margin-top:40px!important;margin-bottom:4px!important;font-size:12px;line-height:19px}
  html.wd-embed [data-scr=report] .lab+.card{border-radius:26px;padding:0 24px!important}
  html.wd-embed [data-scr=report] .lab+.card>.t-15{font-size:14px;line-height:21px;min-height:56px!important;border-bottom-color:#E6E8EB!important}
  html.wd-embed [data-scr=report] .lab+.card>div[style*="padding: 14px"]{padding:24px 0!important;gap:8px!important;border-bottom-color:#E6E8EB!important}
  html.wd-embed [data-scr=report] .lab+.card .t-17l{font-size:16px;line-height:25px} html.wd-embed [data-scr=report] .lab+.card .t-13{font-size:12px;line-height:19px}
  html.wd-embed [data-scr=report] .ddays{margin-top:-36px;height:64px;padding:6px;border-radius:20px;box-sizing:border-box} html.wd-embed [data-scr=report] .ddays button{height:52px;border-radius:14px;font-size:20px;line-height:29px} html.wd-embed [data-scr=report] .ddays button small{font-size:12px;line-height:19px}
  html.wd-embed [data-scr=report] .ddays+h1{margin-top:35px!important}
  html.wd-embed [data-scr=report] .ddays+h1+div{display:none!important}
  html.wd-embed [data-scr=report] .ddays+h1+div+.card{margin-top:32px;border-radius:26px;padding:24px 24px 30px!important}
  html.wd-embed [data-scr=report] .tl{padding-left:24px} html.wd-embed [data-scr=report] .tl:before{left:-5px;top:29px;bottom:28px}
  html.wd-embed [data-scr=report] .tl .pt{padding:0;gap:4px} html.wd-embed [data-scr=report] .tl .pt:before{left:-32px;top:28px;width:7px;height:7px}
  html.wd-embed [data-scr=report] .tl .pt>.t-13l{font-size:12px!important;line-height:19px} html.wd-embed [data-scr=report] .tl .pt>.t-15m{font-size:14px;line-height:21px;font-weight:600} html.wd-embed [data-scr=report] .tl .pt>.t-13{font-size:12px;line-height:19px;color:#484E57}
  html.wd-embed [data-scr=report] .tl .pt.pk{margin-top:16px;padding-bottom:24px!important;margin-bottom:24px;border-bottom:1px solid #E6E8EB} html.wd-embed [data-scr=report] .tl .pt.pk:before{top:56px}
  html.wd-embed [data-scr=report] .tl .alert{margin:0!important;border-radius:20px;padding:12px 16px 16px;background:#FFF2F9} html.wd-embed [data-scr=report] .tl .alert>span{gap:0!important}
  html.wd-embed [data-scr=report] .tl .alert .t-13l{font-size:12px;line-height:19px} html.wd-embed [data-scr=report] .tl .alert .t-15m{margin-top:8px;font-size:14px;line-height:21px;font-weight:600} html.wd-embed [data-scr=report] .tl .alert .t-13{margin-top:4px;font-size:12px;line-height:19px;color:#484E57}`;
  document.head.appendChild(st);
  if (new URLSearchParams(location.search).has('embed')) document.documentElement.classList.add('wd-embed');

  const alive = (t) => { if (t !== token) throw new Error('stopped'); };
  function find(sel, text, within) {
    const root = document.querySelector(within ? '#root ' + within : '#root') || document;
    const list = [...root.querySelectorAll(sel)].filter((e) => e.offsetParent !== null || e.getClientRects().length);
    return text ? list.find((e) => e.textContent.replace(/\s+/g, ' ').includes(text)) : list[0];
  }
  async function moveTo(el, t) {
    const r = el.getBoundingClientRect();
    finger.classList.add('on');
    finger.style.left = r.left + r.width / 2 + 'px'; finger.style.top = r.top + r.height / 2 + 'px';
    await sleep(600); alive(t);
    return r;
  }
  async function tap(step, t) {
    const el = await waitFor(step.tap, step.text, step.within, t);
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); await sleep(120);
    const r = await moveTo(el, t);
    finger.classList.add('press');
    const rp = document.createElement('i'); rp.className = 'wd-ripple'; rp.style.left = r.left + r.width / 2 + 'px'; rp.style.top = r.top + r.height / 2 + 'px';
    document.body.appendChild(rp); setTimeout(() => rp.remove(), 600);
    await sleep(160); alive(t);
    el.click();
    finger.classList.remove('press');
    await sleep(260); alive(t);
  }
  async function waitFor(sel, text, within, t) {
    for (let i = 0; i < 30; i++) { const el = find(sel, text, within); if (el) return el; await sleep(100); alive(t); }
    throw new Error('not found: ' + sel + ' ' + (text || ''));
  }
  async function type(step, t) {
    const el = await waitFor(step.type, null, null, t);
    await moveTo(el, t);
    finger.classList.add('press'); await sleep(140); finger.classList.remove('press');
    let v = '';
    for (const ch of step.text) {
      v += ch;
      const cur = document.querySelector('#root ' + step.type) || el;
      cur.value = v; cur.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(70); alive(t);
    }
    await sleep(250);
  }
  async function drag(step, t) {
    const el = await waitFor(step.drag, null, null, t), to = step.out ? null : await waitFor(step.to, null, null, t);
    const a = await moveTo(el, t);
    let b = to && to.getBoundingClientRect();
    if (step.out) { // 지도 원 밖(가운데에서 바깥쪽)으로 끌기
      const r = document.querySelector('#root .ring').getBoundingClientRect(), dx = a.left + a.width / 2 - (r.left + r.width / 2), dy = a.top + a.height / 2 - (r.top + r.height / 2), k = r.width / 2 * 1.12 / (Math.hypot(dx, dy) || 1);
      b = { left: r.left + r.width / 2 + dx * k, top: r.top + r.height / 2 + dy * k, width: 0, height: 0 };
    }
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2, bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const ev = (type, x, y, tg) => tg.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, isPrimary: true, pointerType: 'touch' }));
    finger.classList.add('press', 'drag');
    ev('pointerdown', ax, ay, el);
    const N = 26;
    for (let i = 1; i <= N; i++) {
      const k = i / N, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const x = ax + (bx - ax) * e, y = ay + (by - ay) * e;
      finger.style.left = x + 'px'; finger.style.top = y + 'px';
      ev('pointermove', x, y, document); await sleep(24); alive(t);
    }
    ev('pointerup', bx, by, document);
    finger.classList.remove('press', 'drag');
    await sleep(300);
  }
  async function scroll(step, t) {
    const b = [...document.querySelectorAll('#root .body')].find((e) => e.offsetParent !== null);
    if (b) b.scrollTo({ top: step.scroll, behavior: 'smooth' });
    await sleep(700); alive(t);
  }
  function reset(scene) {
    const a = app(); if (!a) return;
    a.clearAll();
    const init = Object.assign({}, BASE, scene.start);
    if (init.dayPosts === null) delete init.dayPosts;
    a.setState(init);
    a.enter && a.enter(init.screen);
    document.querySelectorAll('#root .body').forEach((b) => b.scrollTo(0, 0));
    finger.classList.remove('on', 'press');
    finger.style.left = '50%'; finger.style.top = '110%';
  }
  async function run(name, t, once) {
    const scene = SCENES[name]; if (!scene) return;
    for (;;) {
      reset(scene); await sleep(50);
      try {
        for (const s of scene.steps) {
          alive(t);
          if (s.wait) await sleep(s.wait);
          else if (s.set) app().setState(s.set), s.set.screen && app().enter(s.set.screen);
          else if (s.tap) await tap(s, t);
          else if (s.type) await type(s, t);
          else if (s.drag) await drag(s, t);
          else if (s.scroll !== undefined) await scroll(s, t);
          else if (s.fx) matchFx();
          alive(t);
        }
      } catch (e) { if (t !== token) return; console.warn('[WinkDirector]', name, e.message); await sleep(800); }
      finger.classList.remove('on');
      if (once) return;
      await sleep(900); if (t !== token) return;
    }
  }
  // 직접하기: 내 마우스 커서를 영상 모드의 분홍 동그라미 손가락으로 보여준다
  const isLive = () => document.documentElement.classList.contains('wd-live');
  document.addEventListener('pointermove', (e) => {
    if (!isLive()) return;
    finger.classList.add('on', 'drag'); finger.style.left = e.clientX + 'px'; finger.style.top = e.clientY + 'px';
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (!isLive()) return;
    finger.classList.add('on', 'drag', 'press'); finger.style.left = e.clientX + 'px'; finger.style.top = e.clientY + 'px';
    const rp = document.createElement('i'); rp.className = 'wd-ripple'; rp.style.left = e.clientX + 'px'; rp.style.top = e.clientY + 'px';
    document.body.appendChild(rp); setTimeout(() => rp.remove(), 600);
  }, true);
  document.addEventListener('pointerup', () => { if (isLive()) finger.classList.remove('press'); }, true);
  document.documentElement.addEventListener('pointerleave', () => { if (isLive()) finger.classList.remove('on', 'press'); });
  // 드레스 코드 ? → 안내 모달 (Figma 06a-5)
  document.addEventListener('click', (e) => {
    if (e.target.closest('.dchelp')) {
      if (document.getElementById('wd-dcm')) return;
      const m = document.createElement('div'); m.id = 'wd-dcm';
      m.innerHTML = '<div class="card" role="dialog" aria-label="드레스 코드란?"><div><h2>드레스 코드란?</h2><p class="ds">드레스 코드를 맞춰 입고, 서로를 발견해보세요.<br>두 분의 윙크를 맞대면 데이트가 시작돼요.</p></div>'
        + '<ol><li><i>1</i><div><b>추천 컬러를 확인해요</b><span>코스 분위기에 맞춰 WINK가 골라드려요</span></div></li>'
        + '<li><i>2</i><div><b>컬러를 골라 입고 만나요</b><span>포인트 하나만, 또는 메인 컬러로</span></div></li>'
        + '<li><i>3</i><div><b>서로를 찾으면 윙크를 맞대요</b><span>약속 장소에서</span></div></li></ol><button>확인</button></div>';
      document.body.appendChild(m);
    } else if (e.target.id === 'wd-dcm' || e.target.closest('#wd-dcm button')) {
      document.getElementById('wd-dcm').remove();
    }
  });
  // ---- 최종 선택: 투표하기 → 확인 중 → 매칭 결과 (Figma 웹포폴 Feature 08 어노테이션) ----
  const fxSt = document.createElement('style');
  fxSt.textContent = `
  #wd-vote{position:fixed;inset:0;z-index:9990;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;background:#FAFAFB;font-size:17px;font-weight:500;color:#1A1C22;animation:wdF .25s both}
  #wd-vote i{width:44px;height:44px;border-radius:50%;border:4px solid #FFE0F0;border-top-color:#FF54A9;animation:wdS .8s linear infinite}
  @keyframes wdF{from{opacity:0}} @keyframes wdS{to{transform:rotate(1turn)}}
  html.wd-match [data-scr=voteMatch] img.tilt{animation:wdL .7s cubic-bezier(.2,.9,.3,1.15) both} html.wd-match [data-scr=voteMatch] img.tilt+img.tilt{animation-name:wdRt}
  html.wd-match [data-scr=voteMatch] .heartbadge{animation:wdH .5s .6s cubic-bezier(.3,1.8,.5,1) both}
  @keyframes wdL{from{opacity:0;translate:-220px 40px;rotate:-24deg}} @keyframes wdRt{from{opacity:0;translate:220px 40px;rotate:24deg}} @keyframes wdH{from{opacity:0;scale:0}}
  .wd-conf{position:fixed;left:50%;top:40%;z-index:60;pointer-events:none;animation:wdC 1.7s .65s cubic-bezier(.15,.7,.4,1) both}
  @keyframes wdC{0%{opacity:0;transform:none}8%{opacity:1}70%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) rotate(var(--r))}}`;
  document.head.appendChild(fxSt);
  let voteT = 0;
  function clearFx() { clearTimeout(voteT); document.querySelectorAll('#wd-vote, .wd-conf').forEach((e) => e.remove()); document.documentElement.classList.remove('wd-match'); }
  function matchFx() {
    clearFx(); void document.body.offsetWidth;
    document.documentElement.classList.add('wd-match');
    const cs = ['#FF54A9', '#FFB3D9', '#E6F56A', '#FFE0F0', '#FF8AC6'];
    for (let i = 0; i < 34; i++) {
      const c = document.createElement('i'), w = 6 + Math.random() * 7; c.className = 'wd-conf';
      c.style.cssText = `width:${w}px;height:${w * (i % 3 ? 1.5 : 1)}px;border-radius:${i % 3 ? 2 : 9}px;background:${cs[i % 5]};--x:${(Math.random() - .5) * 380}px;--y:${-190 + Math.random() * 480}px;--r:${Math.random() * 900 - 450}deg`;
      document.body.appendChild(c); setTimeout(() => c.remove(), 2600);
    }
  }
  window.addEventListener('click', (e) => {
    if (!document.documentElement.classList.contains('wd-embed') || !e.target.closest) return;
    if (e.target.closest('[data-scr=vote] .foot .btn')) {
      e.stopPropagation(); e.preventDefault(); clearFx();
      const v = document.createElement('div'); v.id = 'wd-vote'; v.setAttribute('role', 'status'); v.innerHTML = '<i></i>투표 결과를 확인하고 있어요'; document.body.appendChild(v);
      voteT = setTimeout(() => { app().go('voteMatch'); matchFx(); }, 1500);
    } else if (e.target.closest('[data-scr=voteMatch] .btn.pink')) {
      e.stopPropagation(); e.preventDefault(); app().toast(app().state.vote + '님과 연결됐어요');
    } else if (e.target.closest('[data-scr=voteMatch] .link') && isLive() && window.parent !== window) {
      window.parent.postMessage('wink-open-report', location.origin);
    }
  }, true);
  // 원본 앱의 초기 상태 복원용
  let initial = null;
  window.WinkDirector = {
    scenes: Object.keys(SCENES),
    play(name) { paused = false; document.documentElement.classList.remove('wd-paused'); const t = ++token; document.documentElement.classList.remove('wd-live'); document.documentElement.classList.add('wd-video'); if (!initial) initial = JSON.stringify(app().state); restore(); run(name, t); },
    live(name) { ++token; finger.classList.remove('on', 'press', 'drag'); document.documentElement.classList.remove('wd-video'); document.documentElement.classList.add('wd-live'); if (!initial) initial = JSON.stringify(app().state); restore(); reset(SCENES[name] || { start: {} }); },
    playOnce(name) { paused = false; document.documentElement.classList.remove('wd-paused', 'wd-live'); const t = ++token; document.documentElement.classList.add('wd-video'); if (!initial) initial = JSON.stringify(app().state); restore(); return run(name, t, true); },
    hold(name) { ++token; finger.classList.remove('on', 'press', 'drag'); document.documentElement.classList.remove('wd-live'); document.documentElement.classList.add('wd-video'); if (!initial) initial = JSON.stringify(app().state); restore(); reset(SCENES[name] || { start: {} }); },
    pause(on) { paused = on; document.documentElement.classList.toggle('wd-paused', on); },
    stop() { clearFx(); const dm = document.getElementById('wd-dcm'); dm && dm.remove(); paused = false; document.documentElement.classList.remove('wd-paused'); ++token; document.documentElement.classList.remove('wd-live'); const a = app(); a && a.clearAll(); finger.classList.remove('on', 'press', 'drag'); }
  };
  function restore() { clearFx(); const dm = document.getElementById('wd-dcm'); dm && dm.remove(); const a = app(); if (a && initial) { a.clearAll(); a.setState(JSON.parse(initial)); } }
  // 장표에 넣을 때는 시작 스플래시 자동 이동을 막는다
  if (document.documentElement.classList.contains('wd-embed')) {
    const wait = setInterval(() => { if (app()) { clearInterval(wait); app().clearAll(); if (!initial) initial = JSON.stringify(app().state); window.dispatchEvent(new Event('wink-ready')); } }, 30);
  }
})();

// 직접하기 모드에서 폰 안을 누른 뒤에도 장표 키(→ ← M G 등)가 먹도록 바깥 장표로 넘겨준다
document.addEventListener('keydown', (e) => {
  if (window.parent === window || (e.target.closest && e.target.closest('input, textarea'))) return;
  e.preventDefault();
  window.parent.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, shiftKey: e.shiftKey }));
});
