"""눈 보드 표정(윙크, 하트, 부끄러움)과 머리 동작(끄덕끄덕, 절레절레)용 효과음을 만든다 (생명체가 내는 작은 울음소리 느낌, 말은 없다).
사용: python3 make_sfx.py  (numpy, scipy 필요)  결과: wink/heart/shy/nod/shake .raw(24kHz, 16비트, 모노, 헤더 없음) + 들어 볼 수 있는 .wav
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


# ---- 머리 동작 효과음 (위의 음절 조각을 다시 쓰지 않고 새로 합성한 소리. 느낌은 같은 작은 생명체 소리) ----
from scipy.signal import butter
rng2 = np.random.default_rng(11)

def tcurve(points, dur):
    """[(시간 비율, 값), ...]를 dur초 길이 곡선으로"""
    n = int(SR * dur); t = np.arange(n) / SR
    return np.interp(t, [p[0] * dur for p in points], [p[1] for p in points]), t

def env_adsr(n, att, rel, curve=2.0):
    t = np.arange(n) / SR; dur = n / SR
    return np.clip(t / att, 0, 1) ** 0.7 * np.clip((dur - t) / rel, 0, 1) ** curve

def coo(points, dur, amp=1.0, trem_hz=0, trem_d=0, bright=0.4, breath=0.04):
    """부드러운 "구" 울음: 홀수 배음 위주(오카리나 같은 둥근 소리) + 입 모양 울림"""
    f, t = tcurve(points, dur)
    f = f * (1 + 0.006 * np.sin(2 * np.pi * 5.5 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) + bright * np.sin(3 * ph) / 3 + bright * 0.5 * np.sin(5 * ph) / 5 + 0.2 * np.sin(2 * ph)
    b, a = iirpeak(1100 / (SR / 2), 2.5)
    x = x + lfilter(b, a, x) * 0.8
    if trem_hz:
        x = x * (1 - trem_d + trem_d * (0.5 + 0.5 * np.sin(2 * np.pi * trem_hz * t)))
    nz = lfilter(*butter(2, [2500 / (SR / 2), 6000 / (SR / 2)], 'band'), rng2.standard_normal(len(t)))
    x = x + breath * nz / (np.std(nz) + 1e-9)
    return amp * env_adsr(len(t), 0.015, min(0.06, dur * 0.4), 1.5) * x / (np.max(np.abs(x)) + 1e-9)

def trill(points, dur, amp=1.0, rate=28, depth=0.85):
    """"부르르" 입술 떨기: 낮은 울음에 빠른 떨림 + 음높이도 같이 조금 흔들림"""
    f, t = tcurve(points, dur)
    f = f * (1 + 0.03 * np.sin(2 * np.pi * rate * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = sum(np.sin(k * ph) / k ** 1.3 for k in range(1, 12))
    b, a = iirpeak(700 / (SR / 2), 3)
    x = x * 0.4 + lfilter(b, a, x) * 1.5
    x = x * (1 - depth + depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t)) ** 1.6)
    return amp * env_adsr(len(t), 0.02, 0.08, 1.5) * x / (np.max(np.abs(x)) + 1e-9)

# 끄덕끄덕: "구! 구! 구우~" 둥근 울음 세 번 (서버의 끄덕끄덕은 0.8초마다 고개가 가장 아래: 0.4, 1.2, 2.0초)
save('nod', place(2.4, [
    (0.30, coo([(0, 640), (0.4, 720), (1, 560)], 0.16, 0.9)),
    (1.10, coo([(0, 680), (0.4, 770), (1, 600)], 0.16, 0.9)),
    (1.90, coo([(0, 720), (0.3, 840), (1, 700)], 0.26, 1.0, trem_hz=9, trem_d=0.25)),
]))

# 절레절레: "부르르르~" 입술 떨기가 좌우로 갈 때마다 높았다 낮았다, 끝에 짧게 "흥" (서버의 절레절레는 0.9초마다 좌우, 모두 2.7초)
save('shake', place(2.9, [
    (0.05, trill([(0, 420), (0.25, 470), (0.5, 400), (0.75, 450), (1, 380)], 2.45, 0.9)),
    (2.58, coo([(0, 520), (1, 380)], 0.14, 0.45, breath=0.12)),
]))

# ---- 호출어("윙크야")에 대답하는 효과음 ----
# 듣는 중: "응?" 끝이 올라가는 짧은 둥근 울음 (부르면 바로 돌아보며 "듣고 있어" 하는 느낌). 0.45초로 짧게 해서 바로 말을 시작해도 겹치지 않게 한다
rng2 = np.random.default_rng(7)  # 위 소리들이 바뀌지 않게, 이 소리만 따로 숨소리 난수를 쓴다
save('listen', place(0.45, [
    (0.0, coo([(0, 560), (0.45, 540), (1, 860)], 0.36, 1.0, breath=0.03)),
]))
