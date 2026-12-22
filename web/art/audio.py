"""All game audio, made on this Mac: macOS voices for speech, numpy for everything else.
Blender -b -P art/audio.py -- public/snd <tmpdir>     (Blender is only used for its bundled numpy)"""
import numpy as np, json, subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor
OUT, TMP = sys.argv[sys.argv.index('--') + 1:][:2]; os.makedirs(OUT, exist_ok=True); os.makedirs(TMP, exist_ok=True); SR = 32000
rs = np.random.RandomState(4); pool = ThreadPoolExecutor(3); svc = json.load(open('art/services.json'))
def say(key, voice, text, rate=170):
    f = f'{TMP}/{key}.aiff'
    if not os.path.exists(f): subprocess.run(['say', '-v', voice, '-r', str(rate), '-o', f, text], check=True)
    return np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout, np.float32).copy()
def save(name, x, kb=64):
    x = np.atleast_2d(x); x = x / max(1e-6, np.abs(x).max()) * .89
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[0]), '-i', '-', '-b:a', f'{kb}k', f'{OUT}/{name}.mp3'], input=x.T.astype(np.float32).tobytes(), check=True)
def band(x, lo, hi, circ=False):
    n = len(x) if circ else len(x) + 4000; f = np.fft.rfftfreq(n, 1 / SR); g = 1 / (1 + (lo / np.maximum(f, 1)) ** 4) / (1 + (f / hi) ** 4); return np.fft.irfft(np.fft.rfft(x, n) * g, n)[:len(x)]
def hall(sec, seed): r = np.random.RandomState(seed); t = np.arange(int(sec * SR)) / SR; h = r.randn(len(t)) * np.exp(-t * 6.9 / sec); return band(h, 200, 3200)
def conv(x, h, wet, circ=False):
    n = len(x) if circ else len(x) + len(h); hh = h[:n] / np.sqrt((h ** 2).sum()); y = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(hh, n), n); d = np.zeros(n); d[:len(x)] = x; return d * (1 - wet) + y * wet
def pa(x): # horn loudspeakers in a tin-roofed shed
    x = np.tanh(band(x / np.abs(x).max(), 380, 3300) * 3.2); d = np.zeros(len(x) + int(.3 * SR)); d[:len(x)] += x; d[int(.11 * SR):int(.11 * SR) + len(x)] += x * .42; d[int(.23 * SR):int(.23 * SR) + len(x)] += x * .22; return conv(d, hall(1.7, 9), .42)
DH = 'शून्य एक दो तीन चार पाँच छह सात आठ नौ'.split(); DE = 'zero one two three four five six seven eight nine'.split()
jobs = []
for i, s in enumerate(svc):
    jobs.append((f'hi_a{i}', 'Lekha', f"यात्रीगण कृपया ध्यान दें। गाड़ी संख्या {', '.join(DH[int(c)] for c in s['no'])}, {s['hi']}, {s['toHi']} जाने वाली,", 165))
    jobs.append((f'en_a{i}', 'Tara', f"Attention please. Train number {', '.join(DE[int(c)] for c in s['no'])}, {s['name']}, to {s['to']},", 165))
for p in range(1, 5):
    jobs += [(f'hi_arr{p}', 'Lekha', f'प्लेटफॉर्म संख्या {DH[p]} पर आ रही है।', 165), (f'hi_dep{p}', 'Lekha', f'प्लेटफॉर्म संख्या {DH[p]} से रवाना होने वाली है।', 165),
             (f'en_arr{p}', 'Tara', f'is arriving shortly on platform number {DE[p]}.', 165), (f'en_dep{p}', 'Tara', f'is about to depart from platform number {DE[p]}.', 165)]
jobs.append(('hi_beware', 'Lekha', 'यात्रीगण कृपया ध्यान दें। जेबकतरों से सावधान रहें। अपने सामान की रक्षा स्वयं करें।', 165)); jobs.append(('en_beware', 'Tara', 'Passengers are requested to beware of pickpockets, and to take care of their belongings.', 165))
list(pool.map(lambda j: save(j[0], pa(say(*j)), 48), jobs)); print('ANNOUNCE', len(jobs))
calls = [('v_chai1', 'Aman', 'Chaaai! Garam chaaai! Chai, chai, chai!', 150), ('v_chai2', 'Rishi', 'Chai garam! Garma garam chaaai!', 160), ('v_samosa', 'Aman', 'Samosa! Garam samosa! Das rupaye!', 175), ('v_paani', 'Rishi', 'Paani bottle! Thanda paani!', 170), ('v_coolie', 'Aman', 'Hato hato! Side please, side!', 200)]
for c in calls: save(c[0], conv(band(say(*c), 180, 5000), hall(.9, 3), .25), 56)
# crowd: ~150 snippets of talk from every Indian voice, scattered round a seamless loop
hi = ['अरे सुनो, टिकट ले लिया क्या?', 'ट्रेन कितने बजे आएगी?', 'मम्मी, मुझे चिप्स चाहिए।', 'जल्दी चलो, गाड़ी छूट जाएगी!', 'हाँ हाँ, मैं स्टेशन पहुँच गया हूँ।', 'प्लेटफॉर्म नंबर तीन किधर है भैया?', 'सामान गिन लो, पाँच बैग थे।', 'आज बहुत भीड़ है यार।', 'खाना रखा है ना?', 'सीट मिल जाएगी, चिंता मत करो।']
en = ['Haan bhai, bolo. Main abhi platform pe hoon.', 'Which coach is ours? S seven, na?', 'Arre yaar, train late hai phir se.', 'Papa, kitni der aur?', 'No no, I told you, evening train.', 'Bag dekh ke rakhna.', 'Hello? Hello? Awaaz nahi aa rahi.', 'Excuse me, is this seat taken?', 'Waiting list clear ho gaya kya?', 'Chalo chalo, jaldi karo.']
sn = [(f'c_h{i}_{r}', 'Lekha', t, r) for i, t in enumerate(hi) for r in (165, 215)] + [(f'c_e{i}_{v}', v, t, 190) for i, t in enumerate(en) for v in ('Aman', 'Rishi', 'Tara', 'Soumya')]
raw = list(pool.map(lambda j: say(*j), sn)); n = 26 * SR; mix = np.zeros((2, n)); t = np.arange(n) / SR
for k in range(210):
    x = raw[rs.randint(len(raw))]; q = rs.uniform(.82, 1.22); x = np.interp(np.arange(0, len(x), q), np.arange(len(x)), x); dist = rs.uniform(0, 1); x = band(x, 160, 4200 - 3000 * dist) * (.9 - .68 * dist); pan = rs.uniform(.1, .9); at = rs.randint(n); ix = (at + np.arange(len(x))) % n
    mix[0][ix] += x * np.sqrt(1 - pan); mix[1][ix] += x * np.sqrt(pan)
for c in (0, 1):
    y = conv(mix[c], hall(2.3, 20 + c), .62, True); y /= y.std(); bed = band(rs.randn(n), 120, 700, True); bed /= bed.std(); steps = np.zeros(n)
    for a in rs.randint(0, n, 900): l = 700; e = np.exp(-np.arange(l) / 110) * rs.randn(l) * rs.uniform(.2, 1); steps[(a + np.arange(l)) % n] += e
    mix[c] = y + bed * .22 + band(steps, 300, 2600, True) * .9
save('crowd', np.tanh(mix / mix.std() * .3), 112); print('CROWD')
def tn(d): return np.arange(int(d * SR)) / SR
t = tn(2.6); env = np.minimum(1, t / .06) * np.minimum(1, np.maximum(0, (2.3 - t)) / .3); horn = sum(np.tanh(1.8 * np.sin(2 * np.pi * f * t * (1 + .002 * np.sin(2 * np.pi * 5 * t)) + p)) for f, p in ((311, 0), (370, 1), (466, 2), (156, .5))) * env
save('horn', conv(band(horn + rs.randn(len(t)) * .12 * env, 150, 4200), hall(2.2, 5), .35), 72)
n = 6 * SR; t = np.arange(n) / SR; rum = band(rs.randn(n), 28, 170, True); rum /= rum.std(); hiss = band(rs.randn(n), 900, 3800, True); hiss /= hiss.std(); cl = np.zeros(n)
for k in range(8):
    for d in (0, .13, .34, .47): a = int((k * .75 + d) * SR); l = 2600; cl[(a + np.arange(l)) % n] += np.exp(-np.arange(l) / 420) * (np.sin(np.arange(l) / SR * 2 * np.pi * 190) + rs.randn(l) * .7)
save('train', np.tanh((rum * .8 + hiss * .08 + cl * 1.5) * .5), 72)
t = tn(3.2); f = 2650 - 500 * t / 3.2 + 40 * np.sin(2 * np.pi * 7 * t); sq = np.sin(2 * np.pi * np.cumsum(f) / SR) * .5 + np.sin(2 * np.pi * np.cumsum(f * 1.51) / SR) * .3; e = np.minimum(1, t / .5) * np.maximum(0, 1 - t / 3.2) ** .6; save('brake', conv(sq * e * (.7 + .3 * rs.rand(len(t))) + band(rs.randn(len(t)), 2000, 7000) * e * .3, hall(1.8, 6), .4), 64)
t = tn(2.4); ch = sum((t > a) * np.exp(-np.maximum(0, t - a) * 3) * (np.sin(2 * np.pi * f * (t - a)) + .3 * np.sin(4 * np.pi * f * (t - a))) for f, a in ((784, 0), (988, .32), (1175, .64), (784, 1.0))); save('chime', conv(ch, hall(1.8, 8), .35), 64)
def thump(d, f0, f1, nz): t = tn(d); return np.sin(2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t * 30)) / SR) * np.exp(-t * 6 / d) + band(rs.randn(len(t)), 250, 2600) * np.exp(-t * 30) * nz
save('thud', thump(.32, 170, 55, 1.4)); save('bump', thump(.16, 210, 95, 1.6)); [save(f'step{i}', band(rs.randn(int(.09 * SR)) * np.exp(-tn(.09)[:int(.09 * SR)] * 60), 250 + i * 60, 2400)) for i in range(3)]
t = tn(.55); save('cloth', band(rs.randn(len(t)), 700, 5200) * np.sin(np.pi * t / .55) ** 2 * (.6 + .4 * np.sin(t * 60))); t = tn(.4); save('skid', band(rs.randn(len(t)), 900, 3600) * np.exp(-t * 7) + np.sin(2 * np.pi * (1150 - 500 * t) * t) * np.exp(-t * 9) * .25)
t = tn(.9); wh = np.sin(2 * np.pi * (2750 + 130 * np.sign(np.sin(2 * np.pi * 38 * t))) * t) * np.minimum(1, t / .02) * np.minimum(1, (.9 - t) / .08); save('whistle', conv(wh + band(rs.randn(len(t)), 2000, 5000) * .15, hall(1.4, 7), .25)); save('chor', conv(band(say('chor', 'Aman', 'Chor! Chor! Pakdo!', 210), 250, 5000), hall(1.1, 2), .25))
for i, (v, x) in enumerate((('Aman', 'Arre!'), ('Rishi', 'Oye!'), ('Tara', 'Dekh ke chalo!'), ('Soumya', 'Arre baba!'), ('Aman', 'Andhe ho kya?'))): save(f'angry{i}', conv(band(say(f'ang{i}', v, x, 205), 200, 5000), hall(.8, 1), .18))
print('SFX DONE')
