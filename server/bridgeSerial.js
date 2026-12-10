// 노트북 서버 코드: 브릿지 보드(USB 시리얼)에서 안경 보드가 보낸 프레임을 읽는다.
// 시리얼 읽기는 파이썬 프로그램(serialReader.py, pyserial)이 맡고, 여기서는 그 출력에서 프레임을 해석한다.
// (node의 serialport는 Windows에서 초당 16KB쯤에서 막혀서 소리가 대부분 사라졌다. pyserial은 초당 약 780KB)
// 프레임 형식은 firmware/glasses 와 같다: [AA 55 A5 5A] [종류 1바이트] [길이 4바이트, little-endian] [데이터]
//   종류 1 = 카메라 JPEG 한 장, 2 = 마이크 PCM 조각(16kHz, 16비트, 모노), 3 = 컨트롤러 버튼 (데이터 1바이트: 1=누름, 0=뗌)
//   종류 4 = 안경 스피커 소리 조각(24kHz, 16비트, 모노). 노트북 -> 안경 방향이라 이 파일이 만들어 보낸다. (sendAudio)
// 포트는 server/.env 의 SERIAL_PORT(예: COM6)로 정할 수 있고, 없으면 Espressif(ESP32) 보드를 자동으로 찾는다.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const MAGIC = Buffer.from([0xaa, 0x55, 0xa5, 0x5a]);
const HEADER_SIZE = 9;
const MAX_PAYLOAD = 2 * 1024 * 1024; // 이보다 크면 잘못 읽은 것으로 보고 다시 맞춘다
const TYPE_VIDEO = 1;
const TYPE_AUDIO = 2;
const TYPE_BUTTON = 3;
const TYPE_SPEAKER = 4;               // 노트북 -> 안경 스피커 소리
const SPEAKER_CHUNK_BYTES = 960;      // 20ms 분량 (24000Hz x 2바이트 x 0.02초)
const SPEAKER_CHUNK_MS = 20;
const SPEAKER_TAIL_MS = 300;          // 마지막 소리를 보낸 뒤 안경에서 다 재생될 때까지 더 기다리는 여유
const SPEAKER_LEAD_MS = 200;          // 재생 속도보다 이만큼만 앞서서 보낸다 (안경 보드의 버퍼가 넘치지 않게)
// 대답 소리와 효과음을 어디로 낼지: laptop(기본) = 노트북 스피커, glasses = 안경 스피커. (server/.env의 SPEAKER_OUT=glasses로 되돌린다)
// 노트북으로 낼 때는 소리를 바로 넘기고 재생이 끝날 시각을 계산해서 "말하는 동안 모터 움직이기"(onSpeaking)를 알린다.
const SPEAKER_OUT = String(process.env.SPEAKER_OUT || 'laptop').toLowerCase() === 'glasses' ? 'glasses' : 'laptop';
const STATS_MS = 10000;               // 이 간격으로 받은 양을 점검한다
const AUDIO_BYTES_PER_SEC = 32000;    // 16kHz x 16비트 모노
const AUDIO_WARN_RATIO = 0.8;         // 소리가 기대치의 80% 아래면 경고

// handlers: { onAudio(Buffer), onVideo(Buffer), onButton(pressed: boolean), onStatus(connected, portPath), onSpeaking(on: boolean) }
//   onSpeaking: 안경 스피커로 대답 소리가 나가기 시작하면 true, 마지막 소리까지 재생이 끝나면 false
// debug: true면 10초마다 받은 양을 항상 보여준다 (아니면 문제가 있을 때만)
function startBridgeSerial({ portPath, log = console.log, debug = false, ...handlers }) {
  const { onAudio = () => {}, onVideo = () => {}, onButton = () => {}, onStatus = () => {}, onSpeaking = () => {} } = handlers;
  const python = process.platform === 'win32'
    ? path.join(__dirname, '.venv', 'Scripts', 'python.exe')
    : path.join(__dirname, '.venv', 'bin', 'python');
  const script = path.join(__dirname, 'serialReader.py');
  if (!fs.existsSync(python) || !fs.existsSync(script)) {
    log('시리얼 읽기 프로그램(serialReader.py)이나 server/.venv 를 찾을 수 없습니다.');
    return { stop() {} };
  }

  const args = [script];
  if (portPath) args.push('--port', portPath);
  // PYTHONIOENCODING: Windows에서 파이썬의 한글 안내가 깨지지 않게 UTF-8로 내보낸다.
  // stdin: 안경 스피커로 보낼 프레임을 serialReader.py에 넘기는 길
  const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  let buf = Buffer.alloc(0);
  let lastWarn = '';
  let connected = false;
  // 10초 통계: USB로 받은 바이트, 종류별 프레임 수, 프레임이 아니라서 버린 바이트(데이터가 깨졌다는 신호)
  const zero = () => ({ bytes: 0, audio: 0, audioBytes: 0, video: 0, button: 0, skipped: 0, bad: 0 });
  let stats = zero();

  function parse() {
    for (;;) {
      const at = buf.indexOf(MAGIC);
      if (at < 0) {
        const keep = Math.min(buf.length, MAGIC.length - 1); // 헤더가 잘려 들어왔을 수 있어 끝 3바이트는 남긴다
        stats.skipped += buf.length - keep;
        buf = buf.subarray(buf.length - keep);
        return;
      }
      if (at > 0) { stats.skipped += at; buf = buf.subarray(at); }
      if (buf.length < HEADER_SIZE) return;
      const type = buf[4];
      const len = buf.readUInt32LE(5);
      if (len > MAX_PAYLOAD) { stats.bad++; buf = buf.subarray(MAGIC.length); continue; }
      if (buf.length < HEADER_SIZE + len) return;
      const payload = Buffer.from(buf.subarray(HEADER_SIZE, HEADER_SIZE + len));
      buf = buf.subarray(HEADER_SIZE + len);
      if (type === TYPE_AUDIO) { stats.audio++; stats.audioBytes += len; onAudio(payload); }
      else if (type === TYPE_VIDEO) { stats.video++; onVideo(payload); }
      else if (type === TYPE_BUTTON) { stats.button++; onButton(payload.length ? payload[0] !== 0 : true); } // 데이터 1바이트: 1=누름, 0=뗌
      else stats.bad++;
    }
  }

  child.stdout.on('data', (chunk) => {
    stats.bytes += chunk.length;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    parse();
  });

  setInterval(() => {
    const s = stats;
    stats = zero();
    if (!connected) return;
    const sec = STATS_MS / 1000;
    const audioPct = Math.round((s.audioBytes / (AUDIO_BYTES_PER_SEC * sec)) * 100);
    const line = `[시리얼 ${sec}초] 받은 ${Math.round(s.bytes / 1024)}KB | 소리 ${s.audio}조각(기대치의 ${audioPct}%) | 사진 ${s.video}장 | 버튼 ${s.button} | 버린 바이트 ${s.skipped} | 이상한 헤더 ${s.bad}`;
    if (s.bytes === 0) log(`[시리얼 ${sec}초] 브릿지에서 받은 데이터가 없습니다. 안경 보드가 켜져 있고 Dating Wi-Fi에 붙었는지 확인하세요.`);
    else if (audioPct < AUDIO_WARN_RATIO * 100 || s.skipped > 0 || s.bad > 0) log(`${line}  <- 소리가 모자라거나 데이터가 깨졌습니다`);
    else if (debug) log(line);
  }, STATS_MS).unref();

  readline.createInterface({ input: child.stderr }).on('line', (line) => {
    if (line.startsWith('OPEN ')) {
      lastWarn = '';
      buf = Buffer.alloc(0);
      connected = true;
      const port = line.slice(5).trim();
      log(`브릿지 보드 연결됨 (${port})`);
      onStatus(true, port);
    } else if (line.startsWith('CLOSED')) {
      connected = false;
      log('브릿지 보드 연결이 끊겼습니다.');
      onStatus(false, null);
    } else {
      const msg = line.replace(/^WAIT /, '');
      if (msg !== lastWarn) { lastWarn = msg; log(msg); } // 같은 안내는 한 번만
    }
  });
  child.stdin.on('error', () => {}); // 프로그램이 끝난 뒤 쓰면 나는 오류는 무시한다
  child.on('error', (e) => log(`시리얼 읽기 프로그램을 시작하지 못했습니다: ${e.message}`));

  // ---- 안경 스피커로 소리 보내기 ----
  // Gemini는 대답 소리를 실시간보다 빠르게 몰아서 준다. 그대로 보내면 안경 보드의 버퍼가 넘치므로,
  // 20ms 조각으로 잘라 두었다가 재생 속도에 맞춰(약 0.2초 앞서서) 내보낸다.
  let speakerQueue = [];
  let speakerNextAt = 0;
  let speakerTimer = null;
  let speakerBytesSent = 0;
  let speaking = false;          // 안경 스피커에서 대답 소리가 나오고 있는 중
  let speakingEndTimer = null;

  function setSpeaking(on) {
    if (speaking === on) return;
    speaking = on;
    try { onSpeaking(on); } catch (e) { log(`onSpeaking 오류: ${e.message}`); }
  }

  // 노트북 스피커: 소리가 오는 즉시 ffmpeg(macOS AudioToolbox)에 통째로 넘긴다. ffmpeg가 제 속도로 재생하고, 입력을 닫아도 남은 소리를 끝까지 재생한다.
  // (예전에는 안경처럼 20ms 조각을 실시간으로 넣었는데, 서버가 잠깐만 바빠도 소리가 비어서 대답이 끊겼다)
  // 재생이 끝날 시각(laptopPlayEnd)을 계산해서, 그때 "말하기 끝"을 알리고 ffmpeg 입력을 닫는다.
  // (일찍 닫으면 다음 소리가 새 ffmpeg로 나와서 두 소리가 겹친다. 하나를 계속 켜 두면 오래 쉰 뒤 소리가 안 나왔다)
  let laptopPlayer = null;
  let laptopPlayEnd = 0;
  let laptopCloseTimer = null;
  function playOnLaptop(pcm) {
    if (!laptopPlayer) {
      const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1',
        '-i', 'pipe:0', '-f', 'audiotoolbox', '-'], { stdio: ['pipe', 'ignore', 'inherit'] });
      p.stdin.on('error', () => {});
      p.on('error', (e) => log(`노트북 스피커 오류: ${e.message} (ffmpeg가 필요해요)`));
      p.on('close', () => { if (laptopPlayer === p) laptopPlayer = null; });
      laptopPlayer = p;
      laptopPlayEnd = Date.now() + 100;   // ffmpeg가 켜지는 데 걸리는 시간
    }
    laptopPlayer.stdin.write(pcm);
    laptopPlayEnd = Math.max(laptopPlayEnd, Date.now()) + pcm.length / 48;   // 24kHz 16비트 모노 = 1ms에 48바이트
    speakerBytesSent += pcm.length;
    clearTimeout(speakingEndTimer);
    setSpeaking(true);
    const left = laptopPlayEnd - Date.now();
    speakingEndTimer = setTimeout(() => setSpeaking(false), left + SPEAKER_TAIL_MS);
    clearTimeout(laptopCloseTimer);
    laptopCloseTimer = setTimeout(() => { const p = laptopPlayer; laptopPlayer = null; if (p) p.stdin.end(); }, left + 500);
  }

  function sendSpeakerChunk(chunk) {
    const header = Buffer.alloc(HEADER_SIZE);
    MAGIC.copy(header, 0);
    header[4] = TYPE_SPEAKER;
    header.writeUInt32LE(chunk.length, 5);
    child.stdin.write(Buffer.concat([header, chunk]));
    speakerBytesSent += chunk.length;
  }

  function pumpSpeaker() {
    const now = Date.now();
    if (!speakerQueue.length) {
      clearInterval(speakerTimer);
      speakerTimer = null;
      // 안경 버퍼에 남은 소리가 다 나올 때까지 기다렸다가 "말하기 끝"을 알린다
      const wait = Math.max(0, speakerNextAt - now) + SPEAKER_TAIL_MS;
      clearTimeout(speakingEndTimer);
      speakingEndTimer = setTimeout(() => setSpeaking(false), wait);
      speakerNextAt = 0;
      return;
    }
    if (!speakerNextAt || speakerNextAt < now) speakerNextAt = now;
    while (speakerQueue.length && speakerNextAt - now < SPEAKER_LEAD_MS) {
      clearTimeout(speakingEndTimer);
      setSpeaking(true);
      sendSpeakerChunk(speakerQueue.shift());
      speakerNextAt += SPEAKER_CHUNK_MS;
    }
  }

  // 안경에 한 줄 명령을 보낸다. (예: "TALK", "WING SWING") 브릿지 보드가 그대로 안경에 전달한다.
  // 소리 프레임 사이에 한 번의 write로 들어가므로 프레임이 섞이지 않는다. 줄은 15글자 이하여야 한다.
  function sendCommand(line) {
    if (!connected) return;
    child.stdin.write(Buffer.from(String(line).replace(/[\r\n]/g, '') + '\n'));
  }

  // pcm: Gemini 대답 소리 조각 (24kHz, 16비트, 모노)
  // 노트북 스피커로 낼 때는 브릿지 연결과 상관없이 바로 재생한다.
  function sendAudio(pcm) {
    if (!pcm || !pcm.length) return;
    if (SPEAKER_OUT === 'laptop') {
      const even = pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm;   // 16비트 단위로만
      if (even.length) playOnLaptop(Buffer.from(even));
      return;
    }
    if (!connected) return;
    for (let i = 0; i < pcm.length; i += SPEAKER_CHUNK_BYTES) {
      let chunk = pcm.subarray(i, Math.min(i + SPEAKER_CHUNK_BYTES, pcm.length));
      if (chunk.length % 2) chunk = chunk.subarray(0, chunk.length - 1); // 16비트 단위로만 보낸다
      if (chunk.length) speakerQueue.push(Buffer.from(chunk));
    }
    if (!speakerTimer) speakerTimer = setInterval(pumpSpeaker, SPEAKER_CHUNK_MS / 2);
  }
  process.on('exit', () => { try { child.kill(); } catch {} try { if (laptopPlayer) laptopPlayer.kill(); } catch {} });
  log(`스피커 출력: ${SPEAKER_OUT === 'laptop' ? '노트북 스피커' : '안경 스피커'} (SPEAKER_OUT)`);

  return { stop() { try { child.kill(); } catch {} }, sendAudio, sendCommand };
}

module.exports = { startBridgeSerial };
