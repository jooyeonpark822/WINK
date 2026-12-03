// 노트북 서버 코드: 안경 스피커로 보내는 대답 소리를 "높이는 그대로, 속도만" 빠르게 한다 (ffmpeg의 atempo).
// Gemini는 "빠르게 말해"라는 지침을 따르지 않아서 속도만 따로 올린다. 음성변조(높이 변경)가 아니다.
// 대답 소리 조각이 이어서 들어오는 동안 ffmpeg 한 개로 이어서 처리하고, 0.6초 동안 새 조각이 없으면 끝낸다.
// ffmpeg가 없거나 오류가 나면 원래 소리를 그대로 보낸다(대답이 끊기지 않게).
// 속도: 환경변수 SPEECH_TEMPO (기본 1.2, 1이면 끄기). ffmpeg 위치: FFMPEG_PATH (기본은 PATH의 ffmpeg).
const { spawn, spawnSync } = require('child_process');

const SAMPLE_RATE = 24000;       // Gemini 대답 소리 (24kHz, 16비트, 모노)
const IDLE_END_MS = 600;

function createSpeechTempo({ onAudio, log = console.log }) {
  const ratio = Number(process.env.SPEECH_TEMPO || 1.2);
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  let usable = ratio > 1.001 && ratio <= 2;
  if (usable) {
    const r = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' });
    if (r.error || r.status !== 0) {
      usable = false;
      log(`속도 올리기(SPEECH_TEMPO=${ratio})를 쓸 수 없습니다: ffmpeg를 찾지 못했어요. 원래 속도로 말합니다. (ffmpeg를 설치하거나 FFMPEG_PATH를 정하세요)`);
    } else {
      log(`대답 소리 속도 ${ratio}배 (높이는 그대로)`);
    }
  }

  let proc = null;
  let idleTimer = null;

  function start() {
    const p = spawn(ffmpeg, ['-loglevel', 'error', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', '-i', 'pipe:0',
      '-af', `atempo=${ratio}`, '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let carry = Buffer.alloc(0);
    p.stdout.on('data', (d) => {                              // 16비트 단위로만 넘긴다
      const all = Buffer.concat([carry, d]);
      const n = all.length - (all.length % 2);
      carry = all.subarray(n);
      if (n) onAudio(all.subarray(0, n));
    });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { usable = false; log(`속도 올리기 오류: ${e.message}. 원래 속도로 말합니다.`); if (proc === p) proc = null; });
    p.on('close', () => { if (proc === p) proc = null; });
    return p;
  }

  function write(pcm) {
    if (!usable || !pcm || !pcm.length) { onAudio(pcm); return; }
    if (!proc) proc = start();
    if (!proc) { onAudio(pcm); return; }
    proc.stdin.write(pcm);
    clearTimeout(idleTimer);
    const p = proc;
    idleTimer = setTimeout(() => { try { p.stdin.end(); } catch {} if (proc === p) proc = null; }, IDLE_END_MS);
  }

  return { write };
}

module.exports = { createSpeechTempo };
