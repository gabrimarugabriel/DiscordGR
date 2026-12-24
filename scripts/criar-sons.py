# Cria os sons da soundboard (public/sons). Tudo é feito por conta matemática: nenhum som é copiado de lugar nenhum.
# Uso: python scripts/criar-sons.py   (precisa de numpy e do ffmpeg)
import os, subprocess
import numpy as np
SR = 44100
R = np.random.default_rng(7)
DEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'sons')
t = lambda d: np.arange(int(SR * d)) / SR
fase = lambda f, d: 2 * np.pi * np.cumsum(np.broadcast_to(f, t(d).shape)) / SR
serra = lambda f, d: 2 * ((fase(f, d) / (2 * np.pi)) % 1) - 1
ruido = lambda d: R.uniform(-1, 1, len(t(d)))
cai = lambda d, k: np.exp(-t(d) * k)
def borda(x, a=.008, s=.03):
    x = x.copy(); n, m = int(SR * a), int(SR * s)
    x[:n] *= np.linspace(0, 1, n); x[-m:] *= np.linspace(1, 0, m); return x
def faixa(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(X / np.sqrt(1 + (lo / np.maximum(f, 1)) ** 6) / np.sqrt(1 + (f / hi) ** 6), len(x))
def juntar(d, *partes):
    o = np.zeros(int(SR * d))
    for em, x in partes:
        i = int(SR * em); x = x[:max(0, len(o) - i)]; o[i:i + len(x)] += x
    return o
def eco(x, d=1.2, q=.3, cauda=None):
    r = ruido(d) * cai(d, 5 / d); n = len(x) + (len(r) if cauda is None else int(SR * cauda))
    L = len(x) + len(r); w = np.fft.irfft(np.fft.rfft(x, L) * np.fft.rfft(r, L), L)
    y = np.zeros(max(n, len(x))); y[:len(x)] = x; w = w[:len(y)]; y[:len(w)] += q * w / (abs(w).max() + 1e-9) * abs(x).max(); return y
metal = lambda f, d: faixa(sum(serra(f * k * (1 + .004 * np.sin(2 * np.pi * 5.5 * t(d)) * np.minimum(1, t(d) * 3)), d) for k in (1, 1.004, .996)), 60, min(6000, f * 7))

def corneta():
    toque = lambda d: borda(np.tanh(2 * sum(metal(f, d) for f in (466, 587, 698)) / 3 * (1 - .06 * cai(d, 30))))
    return eco(juntar(1.6, (0, toque(.13)), (.18, toque(.13)), (.36, toque(.13)), (.54, toque(.95))), .5, .15)
def grilos():
    def um(f): return np.concatenate([np.concatenate([np.sin(fase(f, .028)) * np.hanning(len(t(.028))), np.zeros(int(SR * .014))]) for _ in range(5)])
    return eco(juntar(3.2, *[(e, um(4300) * .8) for e in (.1, .75, 1.4, 2.05, 2.7)], *[(e + .3, um(4900) * .3) for e in (.1, 1.4, 2.05)]), .6, .12)
def suspense():
    ac = lambda b, d: sum(metal(b * r, d) for r in (.5, 1, 1.189, 1.498)) * (cai(d, .9)) + 1.5 * np.sin(fase(b / 2, d)) * cai(d, 2)
    return eco(juntar(3, (0, borda(ac(233, .32), .02, .08)), (.42, borda(ac(220, .32), .02, .08)), (.86, borda(ac(185, 2.1), .02, .9))), 1.6, .35)
def pum():
    d = .85; f = 92 + 40 * np.sin(2 * np.pi * 2.1 * t(d)) - 38 * t(d) + 14 * faixa(ruido(d), 1, 30) * 8
    return borda(faixa(np.tanh(4 * serra(np.maximum(35, f), d) * (.6 + .4 * np.sign(np.sin(fase(27, d))))) + .15 * ruido(d), 70, 1500), .01, .12)
def caixa(): return ruido(.16) * cai(.16, 26) * .8 + np.sin(fase(190, .16)) * cai(.16, 30) * .6
prato = lambda d: faixa(ruido(d), 4500, 15000) * cai(d, 3.2)
def rufar():
    e = np.arange(0, 1.7, .042)
    return eco(juntar(3.4, *[(x + R.uniform(0, .005), caixa() * (.25 + .6 * x / 1.7)) for x in e], (1.75, caixa() * 1.4), (1.75, prato(1.5) * 2.2), (1.75, np.sin(fase(70, .5)) * cai(.5, 9))), .6, .12)
sino = lambda f, d: sum(a * np.sin(fase(f * m, d)) * cai(d, 3.5 * m ** .6) for m, a in ((1, 1), (2.76, .5), (5.4, .25)))
def registradora():
    clique = faixa(ruido(.05), 1500, 9000) * cai(.05, 80)
    moedas = [(.62 + R.uniform(0, .45), sino(R.uniform(3200, 5200), .25) * .14) for _ in range(9)]
    return eco(juntar(1.7, (0, clique * 2), (.09, clique * 2), (.17, sino(1568, .9) * .7), (.29, sino(2093, 1.2) * .8), *moedas), .4, .1)
def errou():
    b = lambda d: borda(np.tanh(3 * (np.sign(np.sin(fase(116, d))) + np.sign(np.sin(fase(123, d))))) * .5 + faixa(serra(155, d), 80, 2500) * .4)
    return juntar(1.15, (0, b(.22)), (.32, b(.75)))
def pato():
    def q(f, d):
        p = f * (1 + .25 * np.sin(np.pi * t(d) / d)); s = np.sign(np.sin(fase(p, d)) - .75) + .1 * ruido(d)
        return borda((faixa(s, 850, 1500) * 1.6 + faixa(s, 2300, 3000)) * np.sin(np.pi * t(d) / d) ** .4, .008, .05)
    return eco(juntar(1.15, (0, q(250, .2)), (.3, q(240, .2)), (.6, q(215, .34))), .25, .1)
def disco():
    d = .85; v = np.concatenate([np.linspace(1, 6, int(SR * .16)), np.linspace(-5, -.5, int(SR * .22)), np.linspace(1, 9, len(t(d)) - int(SR * .38)) * np.linspace(1, .1, len(t(d)) - int(SR * .38))])
    base = faixa(ruido(2), 200, 5000) + .9 * faixa(serra(210, 2), 100, 4000); i = (np.cumsum(v) + SR * .3) % (len(base) - 1)
    return borda(np.interp(i, np.arange(len(base)), base) * np.minimum(1, abs(v) / 2), .005, .12)
def vitoria():
    n = [(0, 392, .13), (.15, 392, .13), (.3, 392, .13), (.45, 523, .4), (.88, 466, .2), (1.1, 523, .13), (1.26, 659, 1.4)]
    return eco(juntar(2.8, *[(e, borda((metal(f, d) + .6 * metal(f * .75, d) + .5 * metal(f / 2, d)) * (.5 + .5 * cai(d, 2)), .012, min(.08, d / 3))) for e, f, d in n], (1.26, prato(1.3) * .8), (1.26, np.sin(fase(65, .7)) * cai(.7, 5) * 1.5)), 1.1, .25)
def violino():
    def v(f, d):
        s = serra(f * (1 + .009 * np.sin(2 * np.pi * 5.6 * t(d)) * np.minimum(1, t(d) * 4)), d)
        return borda(faixa(s, 280, 4200) + .8 * faixa(s, 900, 1300), .07, .12)
    n = [(0, 659, .62), (.6, 622, .3), (.9, 587, .62), (1.5, 523, .32), (1.8, 494, .5), (2.28, 440, 1.5)]
    return eco(juntar(3.9, *[(e, v(f, d)) for e, f, d in n], (2.28, v(261.6, 1.5) * .4)), 1.5, .3)
def bum():
    d = 1.8; g = np.sin(fase(38 + 95 * cai(d, 16), d)) * cai(d, 2.2)
    return eco(np.tanh(3 * g) + .5 * juntar(d, (0, faixa(ruido(.12), 200, 3000) * cai(.12, 35))), 1.8, .4, .7)
def torcida():
    d = 3.2; m = np.zeros(len(t(d)))
    for _ in range(46):
        f = R.uniform(170, 520); p = f * (1 + .12 * np.sin(2 * np.pi * R.uniform(.3, 1.2) * t(d) + R.uniform(0, 6)) + .01 * np.sin(2 * np.pi * R.uniform(4, 7) * t(d)))
        m += faixa(serra(p, d), 450, R.uniform(1100, 2600)) * R.uniform(.4, 1)
    palmas = juntar(d, *[(R.uniform(0, d - .1), faixa(ruido(.03), 900, 3500) * cai(.03, 140) * R.uniform(3, 9)) for _ in range(300)])
    return eco((m * .35 + faixa(ruido(d), 500, 3000) * 2.2 + palmas) * np.minimum(1, t(d) * 3) * np.minimum(1, (d - t(d)) / 1.1), .9, .3)
def batidao():
    p = 60 / 130 / 4
    bumbo = np.tanh(2.5 * np.sin(fase(48 + 130 * cai(.3, 32), .3)) * cai(.3, 8))
    tom = lambda f: np.sin(fase(f + 90 * cai(.18, 30), .18)) * cai(.18, 17)
    palma = faixa(ruido(.13), 900, 5000) * cai(.13, 24) * 1.5
    voz = lambda f: borda(faixa(serra(f, .09), 500, 2200)) * 1.1
    L = []
    for c in range(3):
        o = c * 16 * p
        L += [(o + k * p, bumbo) for k in (0, 6, 8, 11)] + [(o + k * p, palma) for k in (4, 12)]
        L += [(o + k * p, tom(f) * .8) for k, f in ((3, 180), (6, 220), (7, 180), (10, 220), (14, 260), (15, 220))]
        L += [(o + k * p, faixa(ruido(.03), 7000, 15000) * cai(.03, 90) * .5) for k in range(0, 16, 2)] + [(o + k * p, voz(f)) for k, f in ((2, 330), (5, 330), (9, 294), (13, 392))]
    return eco(juntar(48 * p + .35, *L, (48 * p, bumbo)), .3, .08)

if __name__ == '__main__':
    os.makedirs(DEST, exist_ok=True)
    for f in (corneta, grilos, suspense, pum, rufar, registradora, errou, pato, disco, vitoria, violino, bum, torcida, batidao):
        x = borda(f(), .002, .08); x = x / abs(x).max()
        # todos com volume parecido
        g = next((g for g in np.arange(1, 5, .25) if np.sqrt((np.tanh(g * x) ** 2).mean()) / np.tanh(g) > .25), 5)
        x = np.tanh(g * x) / np.tanh(g); x *= min(.8, .24 / np.sqrt((x ** 2).mean()))
        arq = os.path.join(DEST, f.__name__ + '.mp3')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-b:a', '112k', arq], input=(x * 32767).astype('<i2').tobytes(), check=True)
        print(f'{f.__name__}: {len(x) / SR:.1f} s, rms {np.sqrt((x ** 2).mean()):.2f}')
