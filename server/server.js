// 노트북 서버: 브릿지 보드(USB 시리얼)에서 안경 소리/사진을 받고, 호출어("윙크야")가 들리면 Gemini Live와 대화한다.
// 결과는 웹 화면(http://localhost:3000)에 글자와 소리로 보여준다.
// 실행: node server.js   (포트: PORT=3000)
// 글자로 시험: curl -X POST localhost:3000/ask -H "Content-Type: application/json" --data-binary @질문.json
const winkPersonas = require('./winkPersonas'); // 윙맨 성격 3종 (목소리와 말투)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { askGemini } = require('./geminiLive');
const { createWakeDetector } = require('./wakeDetector');
const { startBridgeSerial } = require('./bridgeSerial');
const { createSpeechTempo } = require('./speechTempo'); // 안경 스피커로 보내는 대답 소리의 속도만 올린다 (SPEECH_TEMPO, 기본 1.2배)
// 안경 스피커로 가는 모든 대답 소리는 이 함수를 거친다 (속도만 빠르게, 높이는 그대로). bridge는 아래에서 만들어지며 소리가 나올 때에만 쓴다
const speechTempo = createSpeechTempo({ onAudio: (pcm) => { if (bridge) bridge.sendAudio(pcm); } });
const { createVoiceSession } = require('./voiceSession');
const history = require('./conversationHistory');
const { createCollector } = require('./collector');
const coaching = require('./coaching'); // 소개팅 코칭: 마이크 소리 흐름 기록

// server/.env 파일의 값(GEMINI_API_KEY 등)을 환경변수로 불러온다. 파일이 없으면 건너뛴다.
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const HTTP_PORT = Number(process.env.PORT) || 3000;

// ---- 웹 화면으로 사건 보내기 (SSE: 서버가 브라우저로 계속 흘려보내는 방식) ----
const viewers = new Set();
let lastState = { state: 'idle' };
const bridgeStatus = { serial: false, port: null };
function emit(type, data = {}) {
  if (type === 'state') lastState = data;
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of viewers) res.write(msg);
}

// ---- 호출 방법 ----
// 이 06 버전은 호출어("윙크야") 감지가 기본으로 켜져 있다. (모델: models/wink_ya.onnx, openWakeWord) 컨트롤러 버튼으로도 호출할 수 있다.
// 호출어 감지를 끄려면 server/.env 에 WAKE_WORD=off 를 적는다. (기준은 WAKE_THRESHOLD, 기본 0.5)
const wakeEnabled = String(process.env.WAKE_WORD || 'on').toLowerCase() !== 'off';
let wake;
if (wakeEnabled) {
  const wakeThreshold = process.env.WAKE_THRESHOLD ? Number(process.env.WAKE_THRESHOLD) : undefined;
  wake = createWakeDetector({ threshold: wakeThreshold, debug: !!process.env.WINK_DEBUG });
  if (!wake) {
    console.error('호출어 감지기를 찾을 수 없습니다. server/.venv 에 openwakeword, onnxruntime 을 설치해야 합니다.');
    process.exit(1);
  }
  wake.onReady((word) => emit('wake-ready', { word }));
} else {
  console.log('호출어 감지는 꺼져 있습니다. 컨트롤러 버튼으로 호출하세요. (WAKE_WORD=off 로 꺼 둠)');
  wake = { write() {}, onWake() {}, isReady: () => false, getWord: () => '' }; // 아무것도 하지 않는 자리 채움
}

// ---- 소리 -> 호출어 -> Gemini ----
let bridge = null; // startBridgeSerial의 결과. 아래에서 채운다. (Gemini 대답 소리를 안경 스피커로 보낼 때 쓴다)
// 눈 보드 표정(윙크, 하트, 부끄러움), 머리 동작(끄덕끄덕, 절레절레), 호출어에 대답(듣는 중 listen)용 효과음: server/sfx/*.raw (24kHz, 16비트, 모노). 만들거나 바꾸려면 server/sfx/make_sfx.py
// 효과음은 대답이 아니라서 속도 올리기를 거치지 않고 바로 안경 스피커로 보내고, 효과음 때문에 말할 때 모터(TALK)가 움직이지 않게 한다.
const SFX = {};
for (const name of ['wink', 'heart', 'shy', 'nod', 'shake', 'listen']) {
  try { SFX[name] = fs.readFileSync(path.join(__dirname, 'sfx', `${name}.raw`)); } catch (e) { console.log(`효과음 ${name}을 못 읽었어요: ${e.message}`); }
}
let sfxQuietUntil = 0;   // 이 시각까지는 스피커 소리 시작/끝 알림을 무시한다 (효과음이라 모터를 움직이지 않으려고)
function playSfx(name) {
  if (!bridge || !SFX[name]) return;
  sfxQuietUntil = Date.now() + SFX[name].length / 48 + 1500;
  bridge.sendAudio(SFX[name]);
}
// 눈 보드에 표정 명령(EYE WINK/HEART/SHY)을 보내고 효과음을 낸다. kind: wink | heart | shy
const EYE_COMMAND = { wink: 'EYE WINK', heart: 'EYE HEART', shy: 'EYE SHY' };
function eyeAction(kind) {
  if (!bridge || !EYE_COMMAND[kind]) return false;
  bridge.sendCommand(EYE_COMMAND[kind]);
  playSfx(kind);
  return true;
}

const session = createVoiceSession({
  apiKey: GEMINI_API_KEY,
  wake,
  emit,
  onSpeakerAudio: (pcm) => { if (bridge) speechTempo.write(pcm); }, // Gemini 대답 소리 -> 스피커 (노트북 또는 안경, bridgeSerial.js의 SPEAKER_OUT)
  onWake: () => playSfx('listen'), // "윙크야"로 불렀을 때 "응?" 하고 듣고 있다는 효과음 (컨트롤러 버튼으로 부를 때는 안 남)
  minSpeechRms: process.env.VAD_RMS ? Number(process.env.VAD_RMS) : undefined,
});

// 시험용: server/.env 에 WINK_DUMP=파일이름.pcm 을 적으면 들어오는 마이크 소리를 그 파일에 저장한다. (16kHz 16비트 모노, 서버를 켤 때마다 새로 씀)
const dumpFile = process.env.WINK_DUMP ? fs.createWriteStream(path.join(__dirname, process.env.WINK_DUMP)) : null;

// ---- 모터 시험 버튼 (웹 화면 맨 아래) ----
// 안경 보드의 모터(D1 틸트, D0 팬, D2 날개)를 브릿지로 명령을 보내 움직인다. (보드에 올린 안경 코드가 ANGLE1/ANGLE2/WING 명령을 받는다)
// 팬·틸트 동작은 서버가 ANGLE1(틸트), ANGLE2(팬)를 초당 25번 이어서 보내 부드럽게 만든다.
const PAN_HOME = 68;     // 팬 영점(정면). 안경 코드의 SERVO_CENTER와 같아야 한다
const TILT_HOME = 65;    // 틸트 영점(지금 맞춰 둔 자리, 65도). 모든 머리 동작이 여기서 시작하고 여기로 돌아온다. 안경 코드의 SERVO1_HOME과 같아야 한다
const TILT_DOWN = 1;     // 틸트가 아래로 갈 때 각도가 커지면 1, 작아지면 -1. 지금은 영점 65도에서 커질수록 아래다(끄덕끄덕은 95도까지). (반대로 움직이면 이 값만 바꾼다). 안경 코드의 SERVO1_DOWN과 같아야 한다
const PAN_RIGHT = 1;     // 팬이 오른쪽으로 갈 때 각도가 커지면 1, 작아지면 -1. (반대로 움직이면 이 값만 바꾼다)
const NOD_DEG = 30;      // 끄덕끄덕 틸트 폭 (영점 65도에서 아래로 95도까지)
const SHAKE_DEG = 25;    // 절레절레 팬 폭
const LOOKUP_PAN = 30;   // 올려다보기: 영점에서 팬 오른쪽으로
const LOOKUP_TILT = TILT_HOME - TILT_DOWN * 30;  // 올려다보기: 영점에서 위로 30도 (영점 65도에서 35도까지)
const WING_SLOW = 30;    // 날개 느리게 (WING SPEED. 한 번 왕복에 1.9초)
const WING_FAST = 80;    // 날개 빠르게 (한 번 왕복에 0.7초)
const MOTION_HZ = 25;
let pose = { pan: PAN_HOME, tilt: TILT_HOME };  // 서버가 마지막으로 보낸 팬·틸트 자세
let motionTimer = null;

function setPose(pan, tilt, force = false) {
  const p = Math.round(Math.min(180, Math.max(0, pan)));
  const t = Math.round(Math.min(180, Math.max(0, tilt)));
  if (force || p !== pose.pan) bridge.sendCommand(`ANGLE2 ${p}`);
  if (force || t !== pose.tilt) bridge.sendCommand(`ANGLE1 ${t}`);
  pose = { pan: p, tilt: t };
}
function stopMotion() { if (motionTimer) { clearInterval(motionTimer); motionTimer = null; } }
// durationMs 동안 fn(경과 ms)가 돌려주는 {pan, tilt}로 움직이고, 끝나면 onDone을 부른다. 새 동작을 시작하면 하던 동작은 멈춘다.
function animate(durationMs, fn, onDone) {
  stopMotion();
  const start = Date.now();
  let first = true;
  motionTimer = setInterval(() => {
    const t = Date.now() - start;
    if (t >= durationMs) { stopMotion(); if (onDone) onDone(); return; }
    const p = fn(t);
    setPose(p.pan, p.tilt, first);  // 첫 걸음은 두 서보 모두 보낸다 (서버가 아는 자세와 실제가 어긋났을 수 있어서)
    first = false;
  }, 1000 / MOTION_HZ);
}
// 지금 자세에서 목표 자세로 ms 동안 부드럽게 이동
function moveTo(pan, tilt, ms, onDone) {
  const from = { ...pose };
  animate(ms, (t) => {
    const k = 0.5 - 0.5 * Math.cos(Math.PI * t / ms);
    return { pan: from.pan + (pan - from.pan) * k, tilt: from.tilt + (tilt - from.tilt) * k };
  }, () => { setPose(pan, tilt, true); if (onDone) onDone(); });
}
const atHome = () => pose.pan === PAN_HOME && pose.tilt === TILT_HOME;
// 영점이 아니면 영점으로 먼저 간 뒤 동작을 시작한다 (자세가 갑자기 튀지 않게)
const fromHome = (run) => (atHome() ? run() : moveTo(PAN_HOME, TILT_HOME, 500, run));

// action: nod | shake | lookup | home | wing-slow | wing-fast | wing-stop | wing-home | wing-minus | wing-plus | wing-zero. 알 수 없는 동작이면 false
function runMotor(action) {
  switch (action) {
    case 'nod': // 끄덕끄덕: 틸트만 영점에서 아래로 NOD_DEG까지 3번 (한 번에 0.8초). 효과음 "구! 구! 구우~"
      playSfx('nod');
      fromHome(() => animate(2400, (t) => ({ pan: PAN_HOME, tilt: TILT_HOME + TILT_DOWN * NOD_DEG * (0.5 - 0.5 * Math.cos(2 * Math.PI * t / 800)) }),
        () => setPose(PAN_HOME, TILT_HOME, true)));
      return true;
    case 'shake': // 절레절레: 팬만 좌우로 3번 (한 번에 0.9초). 효과음 "부르르르~ 흥"
      playSfx('shake');
      fromHome(() => animate(2700, (t) => ({ pan: PAN_HOME + SHAKE_DEG * Math.sin(2 * Math.PI * t / 900), tilt: TILT_HOME }),
        () => setPose(PAN_HOME, TILT_HOME, true)));
      return true;
    case 'lookup': // 올려다보기: 영점에서 팬 오른쪽 LOOKUP_PAN도, 틸트를 LOOKUP_TILT도(50도)로. 자세를 유지한다 (원점 버튼으로 돌아온다)
      moveTo(PAN_HOME + PAN_RIGHT * LOOKUP_PAN, LOOKUP_TILT, 700);
      return true;
    case 'home': // 원점: 팬·틸트를 영점으로
      moveTo(PAN_HOME, TILT_HOME, 700);
      return true;
    case 'wing-slow':
      bridge.sendCommand(`WING SPEED ${WING_SLOW}`); bridge.sendCommand('WING SWING');
      return true;
    case 'wing-fast':
      bridge.sendCommand(`WING SPEED ${WING_FAST}`); bridge.sendCommand('WING SWING');
      return true;
    case 'wing-stop': // 정지: 날갯짓을 멈추고 원점으로 돌아간다
      bridge.sendCommand('WING STOP');
      return true;
    case 'wing-home': // 날개 원점: 저장된 원점 각도로 돌아간다
      bridge.sendCommand('WING HOME');
      return true;
    case 'wing-minus': // 원점 맞추기: 날개를 5도 옮긴다 (각도가 작아지는 쪽)
      bridge.sendCommand('WING NUDGE -5');
      return true;
    case 'wing-plus': // 원점 맞추기: 날개를 5도 옮긴다 (각도가 커지는 쪽)
      bridge.sendCommand('WING NUDGE 5');
      return true;
    case 'wing-zero': // 지금 날개 자리를 원점으로 저장한다 (안경 보드가 껐다 켜도 기억한다)
      bridge.sendCommand('WING ZERO');
      return true;
    default:
      return false;
  }
}

// 호출어 보정용 녹음 모으기 (웹 화면의 "호출어 보정 데이터 모으기")
const collector = createCollector({ onChange: (s) => emit('collect', s) });

// 16비트 PCM 소리를 gain배로 줄인다 (소리를 작게 들려주려고)
function scalePcm(pcm, gain) {
  const out = Buffer.alloc(pcm.length - (pcm.length % 2));
  for (let i = 0; i < out.length; i += 2) out.writeInt16LE(Math.round(pcm.readInt16LE(i) * gain), i);
  return out;
}

// 글로 물어보기: 같은 대화 기록을 쓰고, 대답 소리는 안경 스피커로 보내고, 주고받은 내용을 기록에 남긴다
// 장표(/deck)용 신호: 시나리오 버튼·글로 물어보기도 음성 대화처럼 '생각 중 -> 답하는 중 -> 대기' 상태와 자막을 실시간으로 보낸다.
//   상태는 기존 'state' 이벤트를 그대로 쓴다(컨트롤보드 상태 표시도 같이 바뀐다).
//   자막은 컨트롤보드의 '들은 말/대답' 칸에 섞이지 않게 'caption' 이라는 별도 이벤트로 보낸다.
//   caption: { source: 'scenario', role: 'user' | 'wink', text, done }
async function askAndSpeak(text, hint, gain = 1, image = null) {
  let answer = '';
  let answering = false;
  emit('state', { state: 'thinking', source: 'scenario' });
  emit('caption', { source: 'scenario', role: 'user', text, done: true });
  try {
    await askGemini(GEMINI_API_KEY, { text, hint, image, search: true, history: history.recent() }, {
      onOutputText: (t) => {
        answer += t;
        if (!answering) { answering = true; emit('state', { state: 'answering', source: 'scenario' }); }
        emit('caption', { source: 'scenario', role: 'wink', text: t, done: false });
      },
      onOutputAudio: (pcm) => {
        if (!answering) { answering = true; emit('state', { state: 'answering', source: 'scenario' }); }
        if (bridge) speechTempo.write(gain === 1 ? pcm : scalePcm(pcm, gain));
      },
    });
  } finally {
    emit('caption', { source: 'scenario', role: 'wink', text: '', done: true });
    emit('state', { state: 'idle', source: 'scenario' });
  }
  const item = history.add(text, answer);
  if (item) emit('history', item);
  return answer;
}

// ---- 시나리오별 버튼 (웹 화면, 모터 시험 아래) ----
// kind 'gemini': prompt는 그 상황을 말로 물을 때의 대표 질문 한 줄이다. 답하는 방식(두 문장, 첫 문장 고정 등)은 scenarioReplies.js 한 곳에만 있다 (소리는 안경 스피커, 글자는 화면). 귓속말 톤과 작은 소리는 아래 WHISPER_TONE, WHISPER_GAIN이 맡는다.
// kind 'motor': 안경 모터/삑 소리로 표현한다. 윙크, 하트, 부끄러움은 눈 보드(전자 눈)에도 한 줄 명령(EYE WINK, EYE HEART, EYE SHY)을 같이 보낸다.
//   눈 명령은 브릿지가 눈 보드로만 전달한다. 눈 보드가 Wi-Fi에 없으면 눈은 그냥 안 움직이고 모터만 움직인다. run()이 true를 돌려주면 성공
const SCENE_DEG = 5;  // 시나리오별 버튼에서 머리(팬·틸트)가 움직이는 폭. 약간씩만
// 귓속말 톤: 목소리 말투는 지침(hint)으로 알려 준다. 시나리오별 버튼의 말하는 대답에 쓴다
const WHISPER_TONE = '지금은 상대 몰래 사용자 귀에만 들리게 하는 귓속말 상황이야. 소리 크기는 내가 따로 줄여 줄 테니 속삭이거나 숨소리를 내지 말고, 목소리 톤, 말투, 성격, 억양은 위에서 정한 윙맨 성격 그대로 자연스럽게 말해.';
const WHISPER_GAIN = 0.45;  // 귓속말 대답은 소리를 이 비율로 줄여서 안경 스피커로 보낸다 (1이면 그대로)
const SCENARIOS = {
  playlist: { kind: 'gemini', prompt: '상대 기다리는 중인데 상대가 고른 플레이리스트 뭐야?' },
  charm: { kind: 'gemini', prompt: '상대 매력 포인트 알려줘' },
  pairing: { kind: 'motor', label: '페어링 신호(삑 + 끄덕)', run: () => { bridge.sendCommand('BEEP');
    fromHome(() => animate(1600, (t) => ({ pan: PAN_HOME, tilt: TILT_HOME + TILT_DOWN * SCENE_DEG * (0.5 - 0.5 * Math.cos(2 * Math.PI * t / 800)) }), () => setPose(PAN_HOME, TILT_HOME, true)));
    return true; } },
  topics: { kind: 'gemini', prompt: '대화가 끊겨서 어색해. 대화 주제 추천해 줘' },
  wink: { kind: 'motor', label: '윙크(눈이 윙크 + 고개를 살짝 갸웃)', run: () => { playSfx('wink');
    bridge.sendCommand('EYE WINK');
    fromHome(() => animate(900, (t) => ({ pan: PAN_HOME + PAN_RIGHT * SCENE_DEG * Math.sin(Math.PI * t / 900), tilt: TILT_HOME + TILT_DOWN * SCENE_DEG * Math.sin(Math.PI * t / 900) }), () => setPose(PAN_HOME, TILT_HOME, true)));
    return true; } },
  hearts: { kind: 'motor', label: '하트 날리기(눈에서 하트 + 날개를 빠르게 퍼덕)', run: () => { playSfx('heart');
    bridge.sendCommand('EYE HEART');
    bridge.sendCommand(`WING SPEED ${WING_FAST}`); bridge.sendCommand('WING SWING');
    setTimeout(() => bridge && bridge.sendCommand('WING STOP'), 3000);
    return true; } },
  ments: { kind: 'gemini', prompt: '상대한테 할 플러팅 멘트 알려줘' },
  flutter: { kind: 'motor', label: '설렐 때 빠른 날갯짓', run: () => {
    bridge.sendCommand(`WING SPEED ${WING_FAST}`); bridge.sendCommand('WING SWING');
    setTimeout(() => bridge && bridge.sendCommand('WING STOP'), 2500);
    return true; } },
  shy: { kind: 'motor', label: '부끄러울 때(눈 + 고개 숙이고 절레절레)', run: () => { playSfx('shy');
    bridge.sendCommand('EYE SHY');
    moveTo(PAN_HOME, TILT_HOME + TILT_DOWN * SCENE_DEG, 500, () => animate(1800, (t) => ({ pan: PAN_HOME + SCENE_DEG * Math.sin(2 * Math.PI * t / 600), tilt: TILT_HOME + TILT_DOWN * SCENE_DEG }),
      () => moveTo(PAN_HOME, TILT_HOME, 600)));
    return true; } },
  partner_data: { kind: 'gemini', prompt: '상대 화장실 갔어. 상대가 내 어떤 행동이나 말에 설렜는지, 나한테 호감이 얼마나 있는지 알려줘' },  // 상대 디바이스 데이터는 아직 없어서 coaching.js의 시연용 데이터 규칙(SIMULATE_DATA)으로 말한다
  mission: { kind: 'gemini', prompt: '비밀 미션 줘' },
  megi: { kind: 'gemini', prompt: '메기랑 데이트할래?' },
  megi_yes: { kind: 'gemini', prompt: '메기와의 데이트를 수락했어' },
  megi_no: { kind: 'gemini', prompt: '메기와의 데이트를 거절했어' },
  flirt: { kind: 'gemini', camera: true, prompt: '저 사람한테 플러팅하고 싶어.' },  // 안경 카메라가 마지막으로 찍은 사진을 함께 보낸다 (플러팅 코치 지침: flirtCoach.js)
  more: { kind: 'gemini', prompt: '데이트 끝나기 직전이야. 한 번 더 만날지 나한테 물어봐줘' },
};

// ---- 브릿지 보드 (USB 시리얼) ----
bridge = startBridgeSerial({
  portPath: process.env.SERIAL_PORT || undefined,
  debug: !!process.env.WINK_DEBUG,
  // 녹음 중에는 소리를 파일에만 모으고, 호출어 감지/Gemini로는 보내지 않는다
  onAudio: (pcm) => { if (dumpFile) dumpFile.write(pcm); if (collector.isActive()) collector.write(pcm); else { session.onAudio(pcm); coaching.onAudio(pcm, session.getState() === 'idle'); } },
  onVideo: session.onVideo,
  onButton: (pressed) => { if (!collector.isActive()) session.onButton(pressed); },
  onStatus: (connected, port) => { bridgeStatus.serial = connected; bridgeStatus.port = port; emit('bridge', bridgeStatus); },
  // 안경 스피커에서 대답이 나오는 동안 모터를 움직이고, 끝나면 영점으로 돌려놓는다. (안경 보드가 이 명령을 받아 처리한다)
  onSpeaking: (on) => {
    if (!bridge) return;
    if (Date.now() < sfxQuietUntil) return;   // 효과음이 나오는 동안은 말하는 모터 동작을 시작하거나 멈추지 않는다
    console.log(on ? '대답 소리가 스피커로 나가기 시작 -> 모터 시작 (TALK, WING SWING)' : '대답 소리 재생이 끝남 -> 모터 정지 (STOP, WING STOP)');
    stopMotion();  // 시험 버튼으로 움직이던 동작은 멈춘다
    if (on) { bridge.sendCommand('TALK'); bridge.sendCommand('WING SWING'); }  // 팬·틸트 흔들기 + 날개 오가기
    else { bridge.sendCommand('STOP'); bridge.sendCommand('WING STOP'); pose = { pan: PAN_HOME, tilt: TILT_HOME }; }      // 팬·틸트 영점 + 날개는 그 자리에 멈춤
  },
});

// ---- 시연 시나리오 (웹 화면 /demo) ----
// WINK 대사는 Gemini에게 "그대로 말해 줘"로 지금 윙맨 목소리를 만들고, 한 번 만든 소리는 기억해 둔다(발표 때 바로 나오게).
// 윙맨 성격을 바꾸면 그 성격 목소리로 새로 만든다. 서버를 다시 켜면 다시 만든다.
const { SCENARIOS: DEMO_SCENARIOS, REACTIONS: DEMO_REACTIONS } = require('./demoScenarios');
// 시연 02 반응의 실제 동작. 브릿지가 없어도 효과음과 목소리는 노트북에서 나온다(모터와 눈 보드 명령은 브릿지가 있을 때만 간다).
const DEMO_REACTIONS_RUN = {
  heart: () => SCENARIOS.hearts.run(),   // 하트 눈 + 효과음 + 빠른 날갯짓 3초 (시나리오별 버튼 "하트 날리기"와 같음)
  shy: () => {                           // 부끄러운 눈 + 효과음 + 빠른 날갯짓 2.5초
    playSfx('shy');
    bridge.sendCommand('EYE SHY');
    bridge.sendCommand(`WING SPEED ${WING_FAST}`); bridge.sendCommand('WING SWING');
    setTimeout(() => bridge && bridge.sendCommand('WING STOP'), 2500);
  },
  wink: () => SCENARIOS.wink.run(),      // 윙크 눈 + 효과음 + 고개 살짝 갸웃 (시나리오별 버튼 "윙크"와 같음)
};
const TEMPO_RATIO = Number(process.env.SPEECH_TEMPO || 1.2);
const demoVoiceCache = new Map();  // 키: 시나리오:줄:성격 -> Promise<{ pcm, said }>
function demoVoice(sc, i) {
  const p = winkPersonas.getCurrent();
  const key = `${sc.id}:${i}:${p.id}`;
  if (!demoVoiceCache.has(key)) {
    const job = (async () => {
      // Gemini가 짧은 대사를 제 말로 바꿔 말할 때가 있다(예: "오케이~ 확인했어!" -> "응! 알겠어~").
      // 받아쓴 글을 대본과 비교해서(띄어쓰기·문장부호는 무시) 다르면 최대 3번까지 다시 만든다.
      const norm = (t) => String(t).replace(/[\s~!?.,'"“”‘’…·]/g, '');
      const want = sc.lines[i].text;
      let best = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const chunks = []; let said = '';
        try {
          await askGemini(GEMINI_API_KEY, { text: `다음 문장을 한 글자도 바꾸지 말고 그대로 한 번만 말해줘: ${want}`, persona: p },
            { onOutputAudio: (pcm) => chunks.push(pcm), onOutputText: (t) => { said += t; } });
        } catch (e) { if (attempt === 3 && !best) throw e; continue; }
        const pcm = Buffer.concat(chunks);
        if (!pcm.length) continue;
        const same = norm(said) === norm(want);
        console.log(`시연 대사 목소리 준비 (${sc.id} ${i + 1}번째 줄, ${(pcm.length / 48000).toFixed(1)}초${same ? '' : `, 대본과 달라서 다시 만듦 ${attempt}/3`}): ${said.trim()}`);
        best = { pcm, said: said.trim() };
        if (same) return best;
      }
      if (!best) throw new Error('Gemini가 목소리를 만들지 않았어요.');
      return best;   // 3번 모두 달랐으면 마지막 것을 쓴다 (서버 기록에 남는다)
    })();
    job.catch(() => demoVoiceCache.delete(key));  // 실패하면 다음에 다시 만든다
    demoVoiceCache.set(key, job);
  }
  return demoVoiceCache.get(key);
}
// 대사를 스피커로 내보내고, 장표(/deck)와 컨트롤보드에도 "답하는 중" 상태와 자막을 보낸다
function speakDemo(text, pcm) {
  emit('state', { state: 'answering', source: 'scenario' });
  emit('caption', { source: 'scenario', role: 'wink', text, done: false });
  if (bridge) speechTempo.write(pcm);
  setTimeout(() => {
    emit('caption', { source: 'scenario', role: 'wink', text: '', done: true });
    emit('state', { state: 'idle', source: 'scenario' });
  }, pcm.length / 48 / TEMPO_RATIO + 300);
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }

  // 발표 시연 페이지: 모터 움직여 보기 + 눈 그래픽 보기 (server/public/demo.html)
  if (url === '/demo' || url === '/demo/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'demo.html')).pipe(res);
  }
  // 시연 시나리오: GET /demo/scenarios (대본), POST /demo/say?id=s01&line=0 (WINK 대사를 말하기), POST /demo/prepare?id=s01 (WINK 대사 목소리를 미리 만들기)
  if (url === '/demo/scenarios' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(DEMO_SCENARIOS));
  }
  // 시연 02 반응: GET /demo/reactions (목록), POST /demo/react?id=heart|shy|away|wink
  if (url === '/demo/reactions' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(DEMO_REACTIONS));
  }
  if (url === '/demo/react' && req.method === 'POST') {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const item = DEMO_REACTIONS.items.find((r) => r.id === id);
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    if (!item || !DEMO_REACTIONS_RUN[id]) return json(400, { ok: false, error: '알 수 없는 반응입니다.' });
    if (item.say && session.getState() !== 'idle') return json(409, { ok: false, error: 'WINK가 듣거나 답하는 중이에요. 끝난 뒤에 눌러 주세요.' });
    Promise.resolve(DEMO_REACTIONS_RUN[id](item))
      .then(() => json(200, { ok: true, motors: !!bridgeStatus.serial }))
      .catch((err) => json(502, { ok: false, error: err.message }));
    return;
  }
  if ((url === '/demo/say' || url === '/demo/prepare') && req.method === 'POST') {
    const q = new URL(req.url, 'http://x').searchParams;
    const sc = DEMO_SCENARIOS.find((s) => s.id === q.get('id'));
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    if (!sc) return json(400, { ok: false, error: '알 수 없는 시나리오입니다.' });
    if (url === '/demo/prepare') {
      const idx = sc.lines.map((l, i) => (l.who === 'wink' ? i : -1)).filter((i) => i >= 0);
      // 시연 02에서 말하는 반응(자리 비움 알림)도 같이 준비한다
      const extra = DEMO_REACTIONS.items.filter((r) => r.say).map((r) => ({ id: `react-${r.id}`, lines: [{ text: r.say }] }));
      (async () => { for (const i of idx) await demoVoice(sc, i); for (const e of extra) await demoVoice(e, 0); })()
        .then(() => json(200, { ok: true, count: idx.length }))
        .catch((err) => json(502, { ok: false, error: err.message }));
      return;
    }
    const i = Number(q.get('line'));
    if (!sc.lines[i] || sc.lines[i].who !== 'wink') return json(400, { ok: false, error: 'WINK 대사가 아닙니다.' });
    if (session.getState() !== 'idle') return json(409, { ok: false, error: 'WINK가 듣거나 답하는 중이에요. 끝난 뒤에 눌러 주세요.' });
    demoVoice(sc, i).then((v) => { speakDemo(sc.lines[i].text, v.pcm); json(200, { ok: true, ms: Math.round(v.pcm.length / 48 / TEMPO_RATIO) }); })
      .catch((err) => json(502, { ok: false, error: err.message }));
    return;
  }

  // 시연 페이지의 눈 그림: 눈 보드 SD 카드용 그림을 그대로 쓴다. 새로 만든 그림(firmware/eyes/sd_images/eyes)을 먼저 찾고,
  // 없으면 팀 보정판 그림(저장소 맨 위의 eyes/, git에는 올리지 않음)에서 찾는다. 예) /demo/eyes/open_L.png
  const eyeImg = url.match(/^\/demo\/eyes\/([a-z0-9_]+)\.png$/i);
  if (eyeImg) {
    const dirs = [path.join(__dirname, '..', 'firmware', 'eyes', 'sd_images', 'eyes'), path.join(__dirname, '..', 'eyes')];
    const file = dirs.map((d) => path.join(d, `${eyeImg[1]}.png`)).find((f) => fs.existsSync(f));
    if (!file) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' });
    return fs.createReadStream(file).pipe(res);
  }

  // 발표 장표: server/public/deck/ 안의 파일을 /deck/... 로 보여준다 (컨트롤보드 '/'와는 별개 페이지)
  if (url === '/deck' || url.startsWith('/deck/')) {
    if (url === '/deck') { res.writeHead(301, { Location: '/deck/' }); return res.end(); }
    const deckRoot = path.join(__dirname, 'public', 'deck');
    let rel = decodeURIComponent(url.slice('/deck/'.length)) || 'index.html';
    const file = path.normalize(path.join(deckRoot, rel));
    if (!file.startsWith(deckRoot + path.sep)) { res.writeHead(403); return res.end(); }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };
    return fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end(); }
      const type = types[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const range = req.headers.range;  // 영상은 구간 요청(Range)을 지원해야 브라우저에서 넘겨보기/재생이 매끄럽다
      if (range && /^bytes=\d*-\d*$/.test(range)) {
        let [a, b] = range.slice(6).split('-');
        let start = a === '' ? Math.max(0, st.size - Number(b)) : Number(a);
        let end = a !== '' && b !== '' ? Math.min(Number(b), st.size - 1) : st.size - 1;
        if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
        res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });  // 장표를 고치면 새로고침만으로 바로 보이게
      fs.createReadStream(file).pipe(res);
    });
  }

  // 다른 노트북에서 연 발표 장표(deck)가 이 서버의 카메라 사진과 알림을 받을 수 있게 허락한다 (CORS).
  // 읽기만 하는 /events, /frame.jpg 에만 붙인다. 모터·대화 버튼은 열지 않는다.
  const CORS = { 'Access-Control-Allow-Origin': '*' };

  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...CORS });
    res.write(`event: state\ndata: ${JSON.stringify(lastState)}\n\n`);
    res.write(`event: bridge\ndata: ${JSON.stringify(bridgeStatus)}\n\n`);
    res.write(`event: wake-mode\ndata: ${JSON.stringify({ enabled: wakeEnabled })}\n\n`);
    res.write(`event: history-all\ndata: ${JSON.stringify(history.all())}\n\n`);
    res.write(`event: collect\ndata: ${JSON.stringify(collector.status())}\n\n`);
    if (wake.isReady()) res.write(`event: wake-ready\ndata: ${JSON.stringify({ word: wake.getWord() })}\n\n`);
    viewers.add(res);
    req.on('close', () => viewers.delete(res));
    return;
  }

  // 눈 보드 표정 버튼: POST /eye?action=wink|heart|shy  (눈 보드에 표정 명령 + 효과음. 안경 모터는 움직이지 않는다)
  if (url === '/eye' && req.method === 'POST') {
    const action = new URL(req.url, 'http://x').searchParams.get('action');
    let status = 200;
    let error;
    if (!EYE_COMMAND[action]) { status = 400; error = `알 수 없는 표정입니다: ${action}`; }
    else if (!bridgeStatus.serial) { status = 409; error = '브릿지 보드가 연결되지 않았습니다.'; }
    else eyeAction(action);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(error ? { ok: false, error } : { ok: true, action }));
  }

  // 날개 시험용: POST /servo/wing?cmd=SET%2030 처럼 WING 명령을 그대로 보낸다 (WING 뒤의 글자만 받는다)
  if (url === '/servo/wing' && req.method === 'POST') {
    const cmd = String(new URL(req.url, 'http://x').searchParams.get('cmd') || '').toUpperCase();
    const ok = /^(SWING|STOP|HOME|ZERO|POS|SET -?\d{1,3}|NUDGE -?\d{1,3}|SPEED \d{1,3})$/.test(cmd) && bridge && bridgeStatus.serial;
    if (ok) bridge.sendCommand(`WING ${cmd}`);
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: !!ok, cmd }));
  }

  // 모터 시험 버튼: POST /servo/test?action=nod|shake|lookup|home|wing-slow|wing-fast|wing-stop|wing-home|wing-minus|wing-plus|wing-zero
  if (url === '/servo/test' && req.method === 'POST') {
    const action = new URL(req.url, 'http://x').searchParams.get('action');
    let status = 200;
    let error;
    if (!bridgeStatus.serial) { status = 409; error = '브릿지 보드가 연결되지 않았습니다.'; }
    else if (!runMotor(action)) { status = 400; error = `알 수 없는 동작입니다: ${action}`; }
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(error ? { ok: false, error } : { ok: true, action }));
  }

  // 윙맨 성격: GET /persona (목록과 지금 선택), POST /persona?id=cool|soft|witty (선택), POST /persona/preview?id=... (예시 대사를 그 목소리로 안경 스피커에 들려주기)
  if (url === '/persona' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ current: winkPersonas.getCurrent().id, list: winkPersonas.list() }));
  }
  if ((url === '/persona' || url === '/persona/preview') && req.method === 'POST') {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const p = winkPersonas.get(id);
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    if (!p) return json(400, { ok: false, error: '알 수 없는 성격입니다.' });
    if (url === '/persona') { winkPersonas.setCurrent(id); return json(200, { ok: true, current: id }); }
    if (!bridgeStatus.serial) return json(409, { ok: false, error: '브릿지 보드가 연결되지 않았습니다. (소리는 안경 스피커로 나와요)' });
    if (session.getState() !== 'idle') return json(409, { ok: false, error: 'WINK가 듣거나 답하는 중이에요. 끝난 뒤에 눌러 주세요.' });
    // 대화 기록에는 남기지 않는다. 고른 성격이 아니라 미리 듣는 성격의 목소리와 말투를 쓴다
    askGemini(GEMINI_API_KEY, { text: `다음 문장을 한 글자도 바꾸지 말고 그대로 한 번만 말해줘: ${p.line}`, persona: p }, { onOutputAudio: (pcm) => { if (bridge) speechTempo.write(pcm); } })
      .then(() => json(200, { ok: true, line: p.line }))
      .catch((err) => json(502, { ok: false, error: err.message }));
    return;
  }

  // 시나리오별 버튼: POST /scenario?id=playlist|charm|...  (SCENARIOS 참고)
  if (url === '/scenario' && req.method === 'POST') {
    const sc = SCENARIOS[new URL(req.url, 'http://x').searchParams.get('id')];
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    if (!sc) return json(400, { ok: false, error: '알 수 없는 버튼입니다.' });
    if (sc.kind === 'motor') {
      if (!bridgeStatus.serial) return json(409, { ok: false, error: '브릿지 보드가 연결되지 않았습니다.' });
      sc.run();
      return json(200, { ok: true, text: sc.label });
    }
    if (session.getState() !== 'idle') return json(409, { ok: false, error: 'WINK가 듣거나 답하는 중이에요. 끝난 뒤에 눌러 주세요.' });
    // 카메라 버튼은 귓속말 지침을 붙이면 사진 속 사람을 못 알아봐서("안 보여") 지침 없이 소리만 작게 한다
    askAndSpeak(sc.prompt, sc.camera ? undefined : WHISPER_TONE, WHISPER_GAIN, sc.camera ? session.getFrame() : null).then((answer) => json(200, { ok: true, text: answer })).catch((err) => json(502, { ok: false, error: err.message }));
    return;
  }

  // 호출어 보정 녹음: /collect/start?label=pos|neg , /collect/stop
  if (url === '/collect/start' && req.method === 'POST') {
    const label = new URL(req.url, 'http://x').searchParams.get('label');
    // 대화 중에는 시작하지 않는다 (듣는 중에 소리가 끊기지 않게)
    const ok = session.getState() === 'idle' && collector.start(label);
    res.writeHead(ok ? 200 : 409, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok }));
  }
  if (url === '/collect/stop' && req.method === 'POST') {
    collector.stop();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end('{"ok":true}');
  }

  if (url === '/frame.jpg') {
    const jpeg = session.getFrame();
    if (!jpeg) { res.writeHead(404, CORS); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', ...CORS });
    return res.end(jpeg);
  }

  // 대화 기록 지우기 (새 대화 시작). Gemini는 이전 대화를 잊는다.
  if (url === '/history/clear' && req.method === 'POST') {
    history.clear();
    console.log('대화 기록을 지웠습니다.');
    emit('history-all', []);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end('{"ok":true}');
  }

  if (url === '/ask' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
    req.on('end', async () => {
      let text = '';
      try { text = String(JSON.parse(body).text || '').trim(); } catch {}
      if (!text) { res.writeHead(400); return res.end('text가 필요합니다.'); }
      try {
        const answer = await askAndSpeak(text);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ text: answer }));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(HTTP_PORT, () => console.log(`서버 실행 중: http://localhost:${HTTP_PORT}`));
