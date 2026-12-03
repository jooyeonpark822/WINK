"""눈 보드 표정(윙크, 하트, 부끄러움)용 효과음을 만든다 (생명체가 내는 작은 울음소리 느낌, 말은 없다).
사용: python3 make_sfx.py  (numpy, scipy 필요)  결과: wink/heart/shy .raw(24kHz, 16비트, 모노, 헤더 없음) + 들어 볼 수 있는 .wav
server.js가 .raw를 안경 스피커로 보낸다. 소리를 바꾸려면 이 파일을 고쳐서 다시 실행한다. (참고: Pollen Robotics Microduck 소개 글의 "말 대신 작고 이상한 소리로 소통, 비서보다 생명체에 가까운" 느낌)
"""
import numpy as np, wave, os, sys
from scipy.signal import iirpeak, lfilter
SR = 24000
OUT = os.path.dirname(os.path.abspath(__file__))
rng = np.random.default_rng(3)

# 모음(입 모양)별 공명 주파수(Hz): 소리에 "목소리 같은 울림"을 준다
VOW = {'u': (330, 900), 'o': (450, 850), 'a': (800, 1300), 'e': (500, 2000), 'i': (300, 2300)}

def source(f0, dur, vib_hz=0, vib_d=0, jitter=0.012):
    n = int(SR * dur); t = np.arange(n) / SR
    f = np.interp(t, np.linspace(0, dur, len(f0)), f0)
    if vib_hz: f = f * (1 + vib_d * np.sin(2 * np.pi * vib_hz * t))
    wob = np.convolve(rng.standard_normal(n), np.ones(int(SR*0.02))/int(SR*0.02), mode='same')
    f = f * (1 + jitter * wob / (np.std(wob) + 1e-9) * 0.5)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.zeros(n)
    for k in range(1, 26):
        m = (f * k < 7500)
        s += m * np.sin(k * ph) / (k ** 1.1)
    return s, t

def formant(x, vow):
    y = x * 0.25
    for fc in VOW[vow]:
        b, a = iirpeak(fc / (SR / 2), 7)
        y = y + lfilter(b, a, x) * 1.6
    return y

def syl(f0, dur, v0, v1=None, amp=1.0, vib_hz=0, vib_d=0, breath=0.05, att=0.01, rel=0.04):
    x, t = source(np.array(f0, float), dur, vib_hz, vib_d)
    v1 = v1 or v0
    a = formant(x, v0); b = formant(x, v1)
    mix = (t / dur)
    y = a * (1 - mix) + b * mix
    noise = rng.standard_normal(len(t)); b2, a2 = iirpeak(4500 / (SR / 2), 1.2); noise = lfilter(b2, a2, noise)
    y = y + breath * noise * np.std(y) / (np.std(noise) + 1e-9)
    env = np.minimum(1, t / att) * np.minimum(1, (dur - t) / rel)
    return amp * env * y / (np.max(np.abs(y)) + 1e-9)

def place(total, parts):
    out = np.zeros(int(SR * total))
    for s, w in parts:
        i = int(SR * s); out[i:i + len(w)] += w[:max(0, len(out) - i)]
    return out

def save(name, x, peak=0.6):
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    pcm = (x * 32767).astype('<i2')
    open(os.path.join(OUT, name + '.raw'), 'wb').write(pcm.tobytes())
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    print(name, round(len(x) / SR, 2), '초')

# 윙크: "뿌잉?" (장난스럽게 올라가는 짧은 울음) + "뾰!"
save('wink', place(1.1, [
    (0.00, syl([560, 760, 1150], 0.20, 'u', 'i', 0.9, vib_hz=14, vib_d=0.03)),
    (0.26, syl([1250, 1500, 1050], 0.13, 'e', 'o', 0.8)),
    (0.62, syl([1700, 1900], 0.07, 'i', 'i', 0.35)),
]))

# 하트: "구루루~"(떨리는 기쁜 소리) → "삐요~" → 팡 하는 "퐁!"을 두 번, 사이사이 작은 짹짹
def heart_cycle(t0):
    return [
        (t0 + 0.00, syl([700, 900, 1500], 0.38, 'o', 'i', 0.9, vib_hz=26, vib_d=0.10)),
        (t0 + 0.42, syl([1100, 1700], 0.14, 'e', 'i', 0.7)),
        (t0 + 0.62, syl([520, 260], 0.12, 'o', 'u', 1.0, breath=0.12)),
        (t0 + 0.78, syl([2100, 2500], 0.06, 'i', 'i', 0.35)),
        (t0 + 0.86, syl([1900, 2300], 0.06, 'i', 'i', 0.3)),
    ]
save('heart', place(2.3, heart_cycle(0.05) + heart_cycle(1.1)))

# 부끄러움: "으응~"(말랑하게 떨리며 내려오는 구구) + 작은 "삐삑"
save('shy', place(1.2, [
    (0.00, syl([760, 640, 500], 0.52, 'u', 'o', 0.8, vib_hz=8, vib_d=0.07)),
    (0.62, syl([1500, 1650], 0.07, 'i', 'i', 0.5)),
    (0.74, syl([1700, 1850], 0.08, 'i', 'i', 0.45)),
]))
