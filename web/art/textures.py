"""Tileable PBR textures made from filtered noise. Blender -b -P art/textures.py -- public/tex"""
import bpy, numpy as np, sys
OUT = sys.argv[sys.argv.index('--') + 1]; N = 1024
rs = np.random.RandomState(5)
fx = np.fft.fftfreq(N)[:, None]; fy = np.fft.fftfreq(N)[None]; F = np.sqrt(fx ** 2 + fy ** 2); F[0, 0] = 1
def noise(beta, lo=0, hi=1, ax=1, ay=1):
    f = np.sqrt((fx * ax) ** 2 + (fy * ay) ** 2); f[0, 0] = 1
    s = np.fft.fft2(rs.randn(N, N)) * f ** (-beta) * (F > lo / N) * (F < hi); s[0, 0] = 0
    x = np.real(np.fft.ifft2(s)); x -= x.min(); return x / x.max()
def st(a, b, x): x = np.clip((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x)
def rgb(h): return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
def mix(a, b, t): return a + (b - a) * t[..., None]
def save(name, a, q=88):
    a = np.clip(a, 0, 1); a = a if a.ndim == 3 else np.repeat(a[..., None], 3, 2)
    im = bpy.data.images.new(name, N, N); im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([a[::-1], np.ones((N, N))]).astype(np.float32).ravel())
    im.filepath_raw = f'{OUT}/{name}.jpg'; im.file_format = 'JPEG'; bpy.context.scene.render.image_settings.quality = q; im.save()
def normal(h, k):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.dstack([-dx, dy, np.ones_like(h)]); return n / np.linalg.norm(n, axis=2, keepdims=True) * .5 + .5
def out(name, col, h, rough, k): save(name, col); save(name + '_n', normal(h, k), 92); save(name + '_r', rough)
def tiles(n, gap):
    y, x = np.mgrid[0:N, 0:N] / N * n; ix, iy = x.astype(int) % n, y.astype(int) % n
    d = np.minimum(np.minimum(x % 1, 1 - x % 1), np.minimum(y % 1, 1 - y % 1)); return st(gap * .4, gap, d), ix, iy
fine, mid, big, dirt = noise(.6, 60), noise(1.1, 12), noise(1.7, 2), noise(1.4, 4)
# polished stone concourse floor: 8 x 60 cm tiles
g, ix, iy = tiles(8, .022); v = rs.rand(8, 8)[iy, ix]
c = mix(rgb('A79C88'), rgb('BDB19A'), v); c = mix(c, rgb('8D8674'), (((ix + iy) % 2) * .55)); c *= (.90 + .2 * fine)[..., None]
grime = st(.45, .8, dirt); c = mix(c, rgb('6B6152'), grime * .45); c = mix(rgb('57503F'), c, g)
out('stone', c, g * .5 + fine * .05, .34 + .28 * grime + .1 * mid + (1 - g) * .4, 5)
# platform concrete pavers with oil, dust and paan stains
g, ix, iy = tiles(6, .016); v = rs.rand(6, 6)[iy, ix]
c = mix(rgb('8C8478'), rgb('A09788'), v * .7 + .3 * mid); c *= (.84 + .3 * fine)[..., None]
c = mix(c, rgb('5A5248'), st(.5, .8, dirt) * .6); c = mix(c, rgb('6E2A1C'), st(.79, .86, noise(1.25, 9)) * .55); c = mix(rgb('4A443A'), c, g)
out('paver', c, g * .5 + fine * .22 + mid * .15, .8 + .15 * fine, 6)
# ballast: nearest-stone cells
P = rs.rand(1500, 2); yy, xx = np.mgrid[0:N, 0:N] / N; d1 = np.full((N, N), 9.); d2 = d1.copy(); idx = np.zeros((N, N), int)
for i, (px, py) in enumerate(P):
    dx = np.abs(xx - px); dy = np.abs(yy - py); d = np.minimum(dx, 1 - dx) ** 2 + np.minimum(dy, 1 - dy) ** 2
    m = d < d1; d2 = np.where(m, d1, np.minimum(d2, d)); idx = np.where(m, i, idx); d1 = np.where(m, d, d1)
e = st(0, .009, np.sqrt(d2) - np.sqrt(d1)); t = rs.rand(1500)[idx]
c = mix(rgb('4E443B'), rgb('8B7C6C'), t) * (.75 + .5 * fine)[..., None]; c = mix(rgb('1E1915'), c, e); c = mix(c, rgb('5E3D28'), st(.5, .8, big) * .4)
out('ballast', c, e * (.5 + t * .5), .95 - .05 * e, 7)
# aged lime plaster, white so the game can tint it
c = np.ones((N, N, 3)) * .93; c *= (.94 + .1 * fine)[..., None]; streak = noise(1.2, 3, 1, 1.3, .12)
c = mix(c, rgb('9C8D74'), st(.55, .85, dirt) * .45); c = mix(c, rgb('8A7A62'), st(.6, .9, streak) * .35); peel = st(.80, .83, noise(1.35, 5)); c = mix(c, rgb('B8A88C'), peel * .8)
out('plaster', c, fine * .12 + mid * .2 - peel * .25, .88 + .08 * fine, 5)
# red sandstone blocks, running bond
y, x = np.mgrid[0:N, 0:N] / N; r = (y * 8).astype(int); xo = x * 4 + (r % 2) * .5; bx = xo.astype(int) % 4
d = np.minimum(np.minimum(xo % 1, 1 - xo % 1) * 2, np.minimum(y * 8 % 1, 1 - y * 8 % 1)); g = st(.02, .07, d); v = rs.rand(8, 4)[r, bx]
c = mix(rgb('8E4636'), rgb('B4664C'), v) * (.82 + .34 * fine)[..., None]; c = mix(c, rgb('4F3028'), st(.5, .85, dirt) * .5); c = mix(rgb('A08C78'), c, g)
out('sandstone', c, g * .6 + fine * .25 + v * .1, .9 * np.ones((N, N)), 6)
# painted steel, near white for tinting, chipped to rust
chip = st(.70, .76, noise(1.15, 10)); c = mix(np.ones((N, N, 3)) * .9 * (.95 + .08 * fine)[..., None], rgb('6A3A22') * 1., chip); c = mix(c, rgb('8A6A50'), st(.45, .8, noise(1.3, 4, 1, 1.2, .15)) * .3)
out('steel', c, .5 - chip * .3 + fine * .05, .48 + .4 * chip, 4)
# corrugated sheet: 10 ribs across a tile
rib = np.sin(x * 2 * np.pi * 10) * .5 + .5; rust = st(.5, .8, noise(1.35, 3, 1, .35, 1.1))
c = mix(rgb('8F9694') * np.ones((N, N, 3)), rgb('7A4A2E'), rust * .75) * (.72 + .28 * rib + .1 * fine)[..., None]
out('sheet', c, rib, .55 + .35 * rust, 9)
# planks for benches and sleepers
b = (x * 6).astype(int); gr = noise(1.1, 6, 1, 6, .25); c = mix(rgb('5B3A22'), rgb('8B5E38'), gr * .7 + rs.rand(6)[b] * .3); gap = st(0, .05, np.minimum(x * 6 % 1, 1 - x * 6 % 1)); c = c * (.3 + .7 * gap)[..., None]
out('wood', c, gap * .5 + gr * .3, .7 * np.ones((N, N)), 5)
print('TEXTURES DONE')
