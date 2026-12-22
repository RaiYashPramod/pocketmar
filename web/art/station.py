"""Station, bridge, roof, engine and coach. Reads art/layout.json (dumped from src/world.js) so walls match gameplay.
Blender -b -P art/station.py -- public [preview_dir]    All coordinates here are game coordinates: x, y up, z."""
import bpy, json, math, sys, random
from mathutils import Vector as V, Matrix
A = sys.argv[sys.argv.index('--') + 1:]; L = json.load(open('art/layout.json')); random.seed(3)
bpy.ops.wm.read_factory_settings(use_empty=True)
B, TR, TH = L['BR'], L['TRACKS'], L['TRACK_HALF']
MAT = {}
COL = dict(stone='FFFFFF', paver='FFFFFF', ballast='FFFFFF', sandstone='FFFFFF', wood='FFFFFF', sheet='FFFFFF', plaster_cream='EAD9B0', plaster_white='F2EDE0', plaster_maroon='7A2E26', plaster_blue='3F6A8C',
  steel_green='4C6F66', steel_grey='8D9396', steel_yellow='E2AE22', steel_dark='34383B', steel_blue='2C4F86', steel_red='A8322A', steel_white='E9E6DC', steel_silver='B9BEC2', steel_rail='A59C92', steel_rust='6E4A36',
  steel_cream='E8DCBB', steel_livery='27508F', steel_livery2='C9B987', flat_glass='16202A', flat_black='15171A', flat_yellow='F0B81E', flat_white='F4F2EA', flat_red='C22F25', flat_green='2F7A46', flat_orange='D9741E', flat_brown='4A2F20', flat_cream='E9D9AE', flat_blue='2B5FA5', glow_tube='FFFDF0', glow_head='FFF3C8', sky_panel='DDE9EE')
def lin(h): return [((c / 12.92) if c < .04045 else ((c + .055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))] + [1]
def mat(n):
    if n not in MAT:
        m = MAT[n] = bpy.data.materials.new(n); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = lin(COL[n]); m.diffuse_color = lin(COL[n])
        b.inputs['Roughness'].default_value = .15 if 'glass' in n else .6
        if n.startswith('glow'): b.inputs['Emission Color'].default_value = lin(COL[n]); b.inputs['Emission Strength'].default_value = 2
    return MAT[n]
class Group:
    def __init__(s, name): s.name, s.v, s.f, s.m = name, [], [], []; s.off = V((0, 0, 0))
    def quad(s, pts, m): i = len(s.v); s.v += [V(p) + s.off for p in pts]; s.f.append(tuple(range(i, i + len(pts)))); s.m.append(m)
    def box(s, x, y, z, w, h, d, m, r=None, top=None):
        """Centre + size. r = (axis, angle). top = scale of the top face, for tapered shapes."""
        i = len(s.v); R = Matrix.Rotation(r[1], 3, r[0]) if r else None
        for sy in (-1, 1):
            t = top if top and sy > 0 else 1
            for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = V((sx * w / 2 * t, sy * h / 2, sz * d / 2 * t)); s.v.append((R @ p if R else p) + V((x, y, z)) + s.off)
        for f in ((0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)): s.f.append(tuple(i + k for k in f)); s.m.append(m)
    def cyl(s, a, b, r, m, n=10, r2=None):
        a, b = V(a), V(b); d = (b - a).normalized(); u = d.orthogonal().normalized(); w = d.cross(u); i = len(s.v); r2 = r if r2 is None else r2
        for p, q in ((a, r), (b, r2)):
            for k in range(n): t = 2 * math.pi * k / n; s.v.append(p + (u * math.cos(t) + w * math.sin(t)) * q + s.off)
        for k in range(n): j = (k + 1) % n; s.f.append((i + k, i + j, i + n + j, i + n + k)); s.m.append(m)
        s.f.append(tuple(i + n - 1 - k for k in range(n))); s.f.append(tuple(i + n + k for k in range(n))); s.m += [m, m]
    def bar(s, a, b, t, m): # square strut between two points
        a, b = V(a), V(b); d = b - a; s.cyl(a, b, t * .7, m, 4)
    def build(s):
        me = bpy.data.meshes.new(s.name); me.from_pydata([(p.x, -p.z, p.y) for p in s.v], [], s.f); names = sorted(set(s.m))
        for n in names: me.materials.append(mat(n))
        uv = me.uv_layers.new(name='uv')
        for p in me.polygons:
            p.material_index = names.index(s.m[p.index]); n = p.normal; a = max(range(3), key=lambda k: abs(n[k]))
            for l in p.loop_indices:
                c = me.vertices[me.loops[l].vertex_index].co; uv.data[l].uv = (c.x, c.y) if a == 2 else (c.y, c.z) if a == 0 else (c.x, c.z)
            p.use_smooth = False
        me.validate(); o = bpy.data.objects.new(s.name, me); bpy.context.collection.objects.link(o); return o
S, F, RO, BR, FAN = Group('solid'), Group('floor'), Group('roof'), Group('bridge'), Group('extras')
edges = [-48] + [t + k * TH for t in TR for k in (-1, 1)] + [48]
# ---------- floors ----------
F.quad([(-48, 0, -2), (-48, 0, 44), (48, 0, 44), (48, 0, -2)], 'stone')
for i in range(0, len(edges), 2):
    a, b = edges[i], edges[i + 1]; F.quad([(a, 0, -72), (a, 0, -2), (b, 0, -2), (b, 0, -72)], 'paver')
    for e, s in ((a, 1), (b, -1)):
        if abs(e) == 48: continue
        S.box(e + s * .15, .012, -37, .3, .024, 70, 'flat_white'); S.box(e + s * .95, .014, -37, .42, .028, 70, 'steel_yellow') # tactile strip
        for z in range(-71, -2, 1): S.box(e + s * .95, .032, z, .30, .012, .62, 'steel_yellow')
        S.box(e - s * .02, -.1, -37, .12, .2, 70, 'plaster_white'); S.box(e + s * .02, -.7, -37, .1, 1.2, 70, 'plaster_maroon')
for t in TR:
    F.quad([(t - 3, -1.12, -72), (t - 3, -1.12, -2), (t + 3, -1.12, -2), (t + 3, -1.12, -72)], 'ballast'); S.box(t, -.6, -2, 6, 1.2, .1, 'plaster_maroon')
    for z in range(117): S.box(t, -1.06, -71.6 + z * .6, 2.5, .16, .24, 'wood')
    for s in (-.84, .84): S.box(t + s, -.92, -37, .14, .03, 70, 'steel_rust'); S.box(t + s, -.86, -37, .03, .12, 70, 'steel_rust'); S.box(t + s, -.80, -37, .075, .045, 70, 'steel_rail')
    for s in (-.84, .84): S.box(t + s, -.35, -3.1, .28, .9, .3, 'steel_red'); S.cyl((t + s, -.1, -3.25), (t + s, -.1, -3.7), .17, 'steel_dark') # buffer stop
    S.box(t, -.05, -3.1, 2.4, .34, .3, 'flat_red'); S.box(t, -.05, -3.27, .5, .34, .02, 'flat_white')
# ---------- outer shell ----------
def wall(x, z, w, d, h=8.6):
    S.box(x, .2, z, w + .1, .4, d + .1, 'plaster_maroon'); S.box(x, .95, z, w + .04, 1.1, d + .04, 'plaster_maroon'); S.box(x, 1.54, z, w + .12, .09, d + .12, 'plaster_white'); S.box(x, (h + 1.5) / 2, z, w, h - 1.5, d, 'plaster_cream'); S.box(x, h, z, w + .3, .3, d + .3, 'plaster_white')
wall(-48.4, -14, .8, 116); wall(48.4, -14, .8, 116); wall(0, -72.4, 96, .8)
for s in (-1, 1):
    for z in range(-66, 44, 8): S.box(s * 47.85, 4.3, z, .35, 8.6, .8, 'plaster_white')
    for z in range(-62, 44, 8): # arched ventilators
        S.box(s * 47.96, 5.6, z, .1, 2.4, 3.2, 'flat_glass'); S.box(s * 47.9, 5.6, z, .1, .08, 3.2, 'steel_green'); [S.box(s * 47.9, 5.6, z + k * .8, .1, 2.4, .07, 'steel_green') for k in range(-2, 3)]
x = -48
for g in L['GATES'] + [None]: # sandstone frontage with arched gateways
    e = 48 if g is None else g - 3; w = e - x; c = (x + e) / 2
    S.box(c, 4.3, 44.5, w, 8.6, 1, 'sandstone'); S.box(c, .4, 44, w, .8, .3, 'plaster_maroon'); S.box(c, 8.7, 44.4, w, .3, 1.4, 'plaster_white')
    n = int(w // 6)
    for k in range(n):
        q = x + (k + .5) * w / n; S.box(q, 4.6, 43.97, 2.2, 3, .1, 'flat_glass'); S.box(q, 3.0, 43.9, 2.7, .2, .4, 'plaster_white'); S.box(q, 6.2, 43.9, 2.7, .25, .4, 'plaster_white'); [S.box(q + d, 4.6, 43.9, .06, 3, .06, 'steel_green') for d in (-.55, 0, .55)]
    if g is not None:
        S.box(g, 7.1, 44.5, 6, 3.2, 1, 'sandstone')
        for k in range(12): # voussoir arch
            t = math.pi * (k + .5) / 12; S.box(g + math.cos(t) * 2.85, 4.1 + math.sin(t) * 1.35, 44, .5, .8, 1.2, 'plaster_white', ('Z', t - math.pi / 2))
        for s in (-1, 1): S.box(g + s * 2.95, 2.2, 44.1, .35, 4.4, 1.1, 'plaster_white')
        for d in (-1.8, -.6, .6, 1.8): S.cyl((g + d, 0, 44.6), (g + d, 1, 44.6), .06, 'steel_yellow')
        S.box(g, .01, 45.5, 6, .02, 3, 'paver'); x = g + 3
# ---------- things that stand on the floor ----------
def goods(x0, x1, y, z, d, cols, hmax=.26):
    x = x0
    while x < x1 - .06:
        w = random.uniform(.07, .16); h = random.uniform(.12, hmax); S.box(x + w / 2, y + h / 2, z + random.uniform(-.02, .02), w * .92, h, d, random.choice(cols)); x += w
PK = ['flat_red', 'flat_yellow', 'flat_green', 'flat_orange', 'flat_blue', 'flat_white', 'flat_brown']
def stall(o):
    x, z, w, d = o['x'], o['z'], o['w'], o['d']; lab = o['label']; c = dict(CHAI='steel_red', SAMOSA='steel_green', BOOKS='steel_blue', PAAN='steel_green', KAPDA='steel_yellow')[lab]; f = z + d / 2; b = z - d / 2
    S.box(x, .52, f - .3, w, 1.04, .6, c); S.box(x, 1.06, f - .28, w + .1, .06, .72, 'steel_silver'); S.box(x, .1, f + .01, w, .2, .04, 'flat_black')
    for k in range(int(w / .8)): S.box(x - w / 2 + .4 + k * .8 + (w % .8) / 2, .58, f + .012, .66, .6, .03, 'steel_white')
    S.box(x, 1.25, b + .06, w, 2.5, .1, c)
    for s in (-1, 1): S.box(x + s * (w / 2 - .05), 1.25, z, .1, 2.5, d, c)
    S.box(x, 2.52, z, w + .2, .1, d + .2, 'steel_silver'); S.box(x, 2.78, f + .02, w + .1, .5, .12, c); S.box(x, 2.2, f + .42, w + .1, .04, .95, 'sheet', ('X', .32))
    for y in (1.35, 1.72, 2.08): S.box(x, y, b + .3, w - .25, .03, .36, 'steel_silver'); goods(x - w / 2 + .15, x + w / 2 - .15, y + .015, b + .3, .22, PK)
    S.box(x, 2.44, z, w * .6, .06, .1, 'glow_tube')
    if lab == 'CHAI':
        S.box(x - w * .28, 1.16, f - .25, .7, .14, .45, 'flat_black'); S.cyl((x - w * .28, 1.23, f - .25), (x - w * .28, 1.55, f - .25), .17, 'steel_silver', 14, .13); S.cyl((x - w * .28 + .12, 1.34, f - .2), (x - w * .28 + .34, 1.5, f - .12), .03, 'steel_silver')
        for i in range(5):
            for j in range(3): S.cyl((x + .1 + i * .1, 1.09, f - .4 + j * .1), (x + .1 + i * .1, 1.19, f - .4 + j * .1), .03, 'flat_brown', 7, .04)
        for i in range(3): S.cyl((x + w * .34, 1.09, f - .45 + i * .2), (x + w * .34, 1.36, f - .45 + i * .2), .08, 'flat_orange' if i % 2 else 'flat_cream', 10)
    if lab == 'SAMOSA':
        for i in range(4): S.box(x - w / 2 + .7 + i * 1.15, 1.13, f - .28, .9, .05, .5, 'steel_silver'); [S.cyl((x - w / 2 + .42 + i * 1.15 + a * .15, 1.15, f - .42 + q * .15), (x - w / 2 + .42 + i * 1.15 + a * .15, 1.26, f - .42 + q * .15), .075, 'flat_orange' if i % 2 else 'flat_yellow', 5, .01) for a in range(4) for q in range(3)]
        S.box(x, 1.42, f - .02, w, .62, .02, 'sky_panel')
    if lab == 'BOOKS':
        for i in range(int(w / .3)): S.box(x - w / 2 + .2 + i * .3, 1.14, f - .32, .24, .05 + .1 * random.random(), .34, random.choice(PK))
        for r in range(2): [S.box(x - w / 2 + .2 + i * .27, .35 + r * .42, f + .05, .22, .32, .02, random.choice(PK), ('X', -.12)) for i in range(int(w / .27))]
    if lab == 'KAPDA':
        S.bar((x - w / 2, 2.0, f - .1), (x + w / 2, 2.0, f - .1), .03, 'steel_silver')
        for i in range(int(w / .2)): S.box(x - w / 2 + .15 + i * .2, 1.6, f - .1, .05, .72, .4, random.choice(PK + ['plaster_maroon', 'plaster_blue']), None, .7)
    if lab == 'PAAN':
        for i in range(9): S.cyl((x - w / 2 + .3 + i * .4, 1.09, f - .3), (x - w / 2 + .3 + i * .4, 1.3, f - .3), .09, random.choice(PK), 10)
def bench(x, z):
    for s in (-.95, .95): S.box(x + s, .22, z, .07, .44, .5, 'steel_dark'); S.box(x + s, .68, z - .26, .06, .5, .06, 'steel_dark', ('X', -.12))
    for k in range(4): S.box(x, .45, z - .18 + k * .13, 2.2, .035, .115, 'steel_blue')
    for k in range(3): S.box(x, .62 + k * .14, z - .265 - k * .016, 2.2, .115, .03, 'steel_blue')
for o in L['obstacles']:
    x, z, w, d, h, k = o['x'], o['z'], o['w'], o['d'], o['h'], o['kind']
    if k == 'pillar' and o.get('bridge'):
        BR.box(x, B['y'] / 2 - .3, z, .34, B['y'] - .5, .5, 'steel_grey'); S.box(x, .3, z, .7, .6, .7, 'plaster_maroon'); BR.box(x, B['y'] - .75, z, .5, .35, 4.6, 'steel_grey')
    elif k == 'pillar' and w < 1: # riveted steel column with brackets
        S.box(x, .55, z, .9, 1.1, .9, 'plaster_maroon'); S.box(x, 1.12, z, .98, .08, .98, 'plaster_white')
        for s in (-1, 1): S.box(x + s * .2, 5, z, .06, 7.8, .5, 'steel_green'); S.box(x, 5, z + s * .22, .34, 7.8, .04, 'steel_green'); RO.bar((x + s * .2, 6.9, z), (x + s * 2.2, 8.75, z), .11, 'steel_green'); RO.bar((x, 6.9, z + s * .2), (x, 8.75, z + s * 2), .1, 'steel_green')
        for y in range(12): [S.box(x + s * .235, 1.5 + y * .6, z + q, .02, .05, .05, 'steel_green') for s in (-1, 1) for q in (-.18, .18)]
    elif k == 'pillar':
        S.box(x, .5, z, 1.3, 1, 1.3, 'plaster_maroon'); S.box(x, 1.04, z, 1.4, .1, 1.4, 'plaster_white'); S.box(x, 5, z, 1.1, 8, 1.1, 'plaster_cream')
        for y, q in ((8.3, 1.35), (8.55, 1.6), (8.8, 1.9)): S.box(x, y, z, q, .26, q, 'plaster_white')
    elif k == 'stall': stall(o)
    elif k == 'bench': bench(x, z)
    elif k in ('ticket', 'booth', 'hq'):
        c = dict(ticket='plaster_cream', booth='plaster_white', hq='plaster_blue')[k]; f = -1 if k == 'hq' else 1; zf = z + f * d / 2
        S.box(x, .5, z, w + .06, 1, d + .06, 'plaster_maroon'); S.box(x, h / 2 + .5, z, w, h - 1, d, c); S.box(x, h, z, w + .7, .22, d + .7, 'plaster_white'); S.box(x, h - .45, zf + f * .45, w + .3, .07, 1, 'sheet', ('X', f * .16))
        n = 4 if k == 'ticket' else 2
        for i in range(n):
            q = x - w / 2 + (i + .5) * w / n; ww = 1.5
            S.box(q, 1.75, zf, ww, 1.2, .08, 'flat_glass'); S.box(q, 1.12, zf + f * .15, ww + .2, .07, .5, 'steel_silver'); [S.box(q - ww / 2 + j * ww / 8, 1.75, zf + f * .06, .022, 1.2, .022, 'steel_silver') for j in range(9)]
            for e in (-1, 1): S.box(q + e * (ww / 2 + .04), 1.75, zf + f * .03, .09, 1.3, .1, 'wood')
            if k == 'ticket' : [S.cyl((q + e * .8, 0, zf + 1.3 + j * .9), (q + e * .8, 1, zf + 1.3 + j * .9), .03, 'steel_silver', 8) for e in (-1,) for j in (0, 1)]
# ---------- lived-in clutter against walls and columns ----------
def bin_(x, z):
    for s, c in ((-.22, 'flat_blue'), (.22, 'flat_green')): S.cyl((x + s, .12, z), (x + s, .72, z), .17, c, 12, .2); S.cyl((x + s, .72, z), (x + s, .78, z), .21, c, 12)
for x, z in ((-12, 33), (12, 33), (-36, 33), (36, 33), (-24.9, -44), (.95, -44), (24.9, -44), (-24.9, -8)): bin_(x + .0, z + .95)
for s in (-1, 1): # drinking water, tiled, with taps
    q = s * 47.2; z = 18; S.box(q, .55, z, 1.0, 1.1, 5, 'plaster_white'); S.box(q - s * .05, 1.13, z, .9, .06, 5, 'steel_silver'); S.box(q + s * .4, 1.6, z, .2, 1.1, 5, 'plaster_blue'); [S.cyl((q + s * .3, 1.42, z - 2 + i * .8), (q + s * .05, 1.38, z - 2 + i * .8), .03, 'steel_silver', 7) for i in range(6)]
for z0 in (-20, -66): # parcel carts
    x = 46.6; S.box(x, .55, z0, 1.2, .08, 2.4, 'wood'); [S.cyl((x + a * .5 - .04, .25, z0 + b * .8), (x + a * .5 + .04, .25, z0 + b * .8), .25, 'steel_dark', 12) for a in (-1, 1) for b in (-1, 1)]; [S.box(x + random.uniform(-.2, .2), .85 + j * .5, z0 - .6 + i * .6, .75, .5, .55, random.choice(['flat_brown', 'flat_cream', 'wood'])) for i in range(3) for j in range(2)]
for x in (-24, 0, 24):
    for z in (-21, -58): S.box(x, 2.3, z + .52, 1.1, .8, .05, 'steel_blue') # small enamel plates
# ---------- shed roof: four gabled bays with trusses, corrugated sheet, skylights ----------
bays = [(-48, -24), (-24, 0), (0, 24), (24, 48)]; ys, yr = 8.8, 12.4
for a, b in bays:
    c = (a + b) / 2
    for z in [-71.5 + i * 6.95 for i in range(11)]:
        RO.bar((a, ys, z), (b, ys, z), .09, 'steel_green'); pts = [(a + (b - a) * i / 8, ys + (yr - ys) * (1 - abs(i - 4) / 4)) for i in range(9)]
        for i in range(8): RO.bar((*pts[i], z), (*pts[i + 1], z), .12, 'steel_green')
        for i in range(1, 8): RO.bar((pts[i][0], ys, z), (*pts[i], z), .06, 'steel_green'); RO.bar((pts[i][0], ys, z), (*pts[i + (1 if i < 4 else -1)], z), .05, 'steel_green')
    for s, e in ((a, c), (b, c)):
        for i in range(4): # purlins
            t = (i + .5) / 4; RO.box(s + (e - s) * t, ys + (yr - ys) * t + .14, -37, .1, .12, 70, 'steel_green')
        for (t0, t1, m) in ((-.02, .46, 'sheet'), (.46, .80, 'sky_panel'), (.80, 1.02, 'sheet')):
            P = lambda t, z: (s + (e - s) * t, ys + .22 + (yr - ys) * t, z)
            if m == 'sheet': RO.quad([P(t0, -72.5), P(t0, -1), P(t1, -1), P(t1, -72.5)], m)
            else: [RO.quad([P(t0, z), P(t0, z + 5.6), P(t1, z + 5.6), P(t1, z)], 'sky_panel') or RO.quad([P(t0, z + 5.6), P(t0, z + 6.95), P(t1, z + 6.95), P(t1, z + 5.6)], 'sheet') for z in [-72.5 + i * 6.95 for i in range(10)]]
    RO.box(a if a > -48 else a + .3, ys + .05, -37, .5, .22, 71, 'steel_grey')
# concourse roof: concrete beams with a glazed lantern along the middle
for x in (-36, -12, 12, 36): RO.box(x, 9.2, 21, .7, .7, 46, 'plaster_white')
for z in (-1, 10, 22, 34, 43.6): RO.box(0, 9.2, z, 96, .6, .6, 'plaster_white')
for z0, z1 in ((-1.5, 6), (13, 19), (26, 31), (38, 45)): RO.box(0, 9.65, (z0 + z1) / 2, 97, .18, z1 - z0, 'plaster_cream')
for z0, z1 in ((6, 13), (19, 26), (31, 38)):
    RO.quad([(-48, 9.7, z0), (-48, 9.7, z1), (48, 9.7, z1), (48, 9.7, z0)], 'sky_panel'); [RO.box(x, 9.72, (z0 + z1) / 2, .08, .1, z1 - z0, 'steel_green') for x in range(-46, 48, 4)]
for x in range(-42, 48, 12):
    for z in (3, 16, 28.5, 40): RO.box(x, 8.7, z, 1.5, .07, .16, 'steel_white'); RO.box(x, 8.65, z, 1.3, .05, .06, 'glow_tube'); [RO.cyl((x + e, 8.7, z), (x + e, 9.5, z), .012, 'steel_dark', 4) for e in (-.6, .6)]
for i in range(0, len(edges), 2):
    c = (edges[i] + edges[i + 1]) / 2
    for z in range(-68, -4, 7): RO.box(c + 1.8, 5.2 if not -33 < z < -22 else 5.0, z, .16, .07, 1.5, 'steel_white') if not -32 < z < -23 else None; RO.box(c + 1.8, 5.15, z, .06, .05, 1.3, 'glow_tube') if not -32 < z < -23 else None; RO.cyl((c + 1.8, 5.2, z), (c + 1.8, 8.8, z), .015, 'steel_dark', 4) if not -32 < z < -23 else None
# ceiling fan, spun by the game
G = Group('fan'); G.cyl((0, 0, 0), (0, 1.6, 0), .02, 'steel_dark', 6); G.cyl((0, -.08, 0), (0, .08, 0), .16, 'steel_cream', 14)
for k in range(3): t = 2 * math.pi * k / 3; G.box(math.cos(t) * .62, -.03, math.sin(t) * .62, 1.0, .015, .17, 'steel_cream', ('Y', -t))
# ---------- footbridge ----------
y, z0, z1, bx = B['y'], B['z0'], B['z1'], B['x']; zc = (z0 + z1) / 2
BR.box(0, y - .06, zc, bx * 2, .12, z1 - z0, 'paver')
for z in (z0, z1): BR.box(0, y - .38, z, bx * 2, .56, .14, 'steel_grey'); BR.box(0, y - .1, z, bx * 2, .06, .3, 'steel_grey'); BR.box(0, y - .66, z, bx * 2, .06, .3, 'steel_grey')
for x in range(-45, 46, 3): BR.box(x, y - .3, zc, .12, .3, z1 - z0, 'steel_grey')
def rail(a, b, step=.16): # posts, three rails and thin uprights from a to b
    a, b = V(a), V(b); n = max(1, round((b - a).length / 1.5))
    for i in range(n + 1): p = a.lerp(b, i / n); BR.box(p.x, p.y + .58, p.z, .07, 1.16, .07, 'steel_yellow')
    for h in (.12, .62, 1.14): BR.bar(a + V((0, h, 0)), b + V((0, h, 0)), .035 if h < 1 else .05, 'steel_yellow')
    m = round((b - a).length / step)
    for i in range(m): p = a.lerp(b, (i + .5) / m); BR.box(p.x, p.y + .62, p.z, .018, 1.0, .018, 'steel_grey')
rail((-bx, y, z0), (bx, y, z0)); ends = [-bx] + [s + k * B['half'] for s in B['stairs'] for k in (-1, 1)] + [bx]
for i in range(0, len(ends), 2):
    if ends[i + 1] - ends[i] > .2: rail((ends[i], y, z1), (ends[i + 1], y, z1))
for x in range(-45, 46, 6): # canopy
    for z in (z0, z1): BR.box(x, y + 1.35, z, .09, 2.7, .09, 'steel_grey')
    BR.bar((x, y + 2.7, z0), (x, y + 3.05, zc), .07, 'steel_grey'); BR.bar((x, y + 3.05, zc), (x, y + 2.7, z1), .07, 'steel_grey')
CA = Group('canopy')
for s, e in ((z0 - .4, zc), (z1 + .4, zc)): CA.quad([(-bx - .3, y + 2.7, s), (bx + .3, y + 2.7, s), (bx + .3, y + 3.1, e), (-bx - .3, y + 3.1, e)], 'sheet')
for x in range(-42, 46, 6): CA.box(x, y + 2.85, zc, 1.2, .05, .08, 'glow_tube')
N, zf, run, hw = 34, B['foot'], B['foot'] - z1, B['half']
for s in B['stairs']:
    for i in range(N): # real treads, painted nosing
        hy = y * (i + 1) / N; zz = zf - run * (i + .5) / N; BR.box(s, hy - .09, zz, hw * 2, .18, run / N + .02, 'paver'); BR.box(s, hy + .004, zz + run / N / 2 - .02, hw * 2, .012, .05, 'steel_yellow')
    for k in (-1, 1):
        X = s + k * hw; BR.bar((X, -.1, zf), (X, y - .3, z1), .2, 'steel_grey'); rail((X, .05, zf - .1), (X, y, z1)); BR.quad([(X, 0, zf), (X, 0, z1), (X, y - .4, z1)], 'plaster_white')
    BR.quad([(s - hw, 0, z1), (s + hw, 0, z1), (s + hw, y - .4, z1), (s - hw, y - .4, z1)], 'plaster_white')
# ---------- rolling stock, centred on the origin, floor of the pit is y -1.12, faces +z ----------
def bogie(g, z, r=.46):
    for a in (-1.15, 1.15):
        for s in (-1, 1): g.cyl((s * .72, -.8 + r, z + a), (s * .86, -.8 + r, z + a), r, 'steel_rail', 18); g.box(s * 1.05, -.8 + r, z + a, .22, .3, .34, 'steel_dark')
    for s in (-1, 1): g.box(s * 1.05, -.2, z, .16, .24, 3.3, 'steel_dark'); [g.cyl((s * 1.05, -.45, z + q), (s * 1.05, -.05, z + q), .11, 'steel_rust', 10) for q in (-.35, .35)]
C = Group('coach'); half = 7.75; W = 1.55
def side(g, z, yy, w, h, m, out=0): [g.box(s * (W + out), yy, z, .05, h, w, m) for s in (-1, 1)]
C.box(0, .12, 0, W * 2 - .04, .24, half * 2, 'steel_dark'); C.box(0, 1.5, 0, W * 2 - .24, 2.6, half * 2 - .3, 'flat_black')
doors, wins = (-6.6, 6.6), [-5.0 + i * 1.11 for i in range(10)]; zs = sorted([(d, 1.0) for d in doors] + [(w, .78) for w in wins])
side(C, 0, .62, half * 2, .76, 'steel_livery') if False else None
prev = -half
for z, w in zs + [(half + .5, 1)]: # body skin leaves real openings for windows and doors
    a = z - w / 2 if z < half else half; side(C, (prev + a) / 2, 1.5, a - prev, 2.5, 'steel_livery'); side(C, (prev + a) / 2, 2.42, a - prev, .16, 'steel_livery2', .006); side(C, (prev + a) / 2, .98, a - prev, .1, 'steel_livery2', .006)
    if z < half:
        side(C, z, 2.58, w, .34, 'steel_livery')
        if w < .9: side(C, z, .74, w, .98, 'steel_livery'); side(C, z, 1.24, w + .08, .05, 'steel_silver', .02); [side(C, z, 1.38 + k * .2, w, .022, 'steel_silver', -.01) for k in range(5)]; side(C, z, 2.28, w, .26, 'steel_livery2', -.03)
        else: [g_ for g_ in [side(C, z + e * .56, 1.4, .035, 1.7, 'steel_yellow', .06) for e in (-1, 1)]]; [side(C, z, .05 - k * .27, .8, .04, 'steel_dark', .06 + k * .02) for k in range(3)]; side(C, z, 1.4, .05, 2.1, 'steel_red', -.35)
        prev = z + w / 2
for k in range(9): t0, t1 = math.pi * k / 9, math.pi * (k + 1) / 9; C.quad([(math.cos(t0) * 1.58, 2.74 + math.sin(t0) * .62, -half), (math.cos(t0) * 1.58, 2.74 + math.sin(t0) * .62, half), (math.cos(t1) * 1.58, 2.74 + math.sin(t1) * .62, half), (math.cos(t1) * 1.58, 2.74 + math.sin(t1) * .62, -half)], 'steel_silver')
for z in range(-6, 7, 2): C.cyl((0, 3.3, z), (0, 3.48, z), .2, 'steel_grey', 10); 
for s in (-1, 1): C.box(0, 1.6, s * half, W * 2, 2.9, .1, 'steel_livery'); C.box(0, 1.4, s * (half + .12), 1.1, 2.2, .25, 'flat_black'); C.box(0, 3.0, s * half, 2.2, .5, .1, 'steel_livery'); bogie(C, s * 5); [C.cyl((q, .1, s * half), (q, .1, s * (half + .22)), .16, 'steel_dark') for q in (-.85, .85)]
C.box(0, -.25, 0, 1.8, .5, 3.2, 'steel_dark')
E = Group('engine'); hl = 7.6
E.box(0, .15, 0, 3, .3, hl * 2 - .4, 'steel_dark'); E.box(0, 1.65, 0, 3.0, 2.7, hl * 2 - 2.4, 'steel_white'); E.box(0, 1.0, 0, 3.03, .7, hl * 2 - 2.4, 'steel_red'); E.box(0, 3.08, 0, 2.5, .2, hl * 2 - 3, 'steel_grey')
for i in range(8): side(E, -4.2 + i * 1.2, 2.2, .9, .7, 'steel_dark', -.04); [side(E, -4.2 + i * 1.2, 1.95 + k * .12, .9, .03, 'steel_grey', -.02) for k in range(5)]
for s in (-1, 1):
    n = lambda q: s * (hl - q)
    def cab(pts, m): # profile extruded across the nose
        for (y0, a), (y1, b) in zip(pts, pts[1:]): E.quad([(-1.5, y0, n(a)), (1.5, y0, n(a)), (1.42, y1, n(b)), (-1.42, y1, n(b))][::s], m)
    cab([(.0, 0), (.75, 0)], 'steel_red'); cab([(.75, 0), (1.35, .04)], 'steel_white'); cab([(1.35, .04), (1.7, .1)], 'steel_red'); cab([(1.7, .1), (2.75, .62)], 'flat_glass'); cab([(2.75, .62), (3.18, 1.3)], 'steel_white')
    for k in (-1, 1): E.quad([(k * 1.5, 0, n(0)), (k * 1.5, 1.7, n(.1)), (k * 1.42, 2.75, n(.62)), (k * 1.42, 3.18, n(1.3)), (k * 1.5, 3.0, n(1.5)), (k * 1.5, 0, n(1.5))][::k * s], 'steel_white'); E.box(k * 1.0, 1.05, n(-.03), .34, .26, .08, 'glow_head'); E.box(k * .55, 1.05, n(-.02), .16, .2, .06, 'flat_red'); E.cyl((k * .85, .1, n(.1)), (k * .85, .1, n(-.32)), .2, 'steel_dark', 14); E.box(k * 1.51, 1.9, n(1.0), .03, .6, .5, 'flat_glass')
    E.box(0, 2.2, n(.36), .07, 1.15, .06, 'steel_white', ('X', -s * .46)); E.box(0, 2.98, n(.85), .5, .2, .3, 'glow_head'); E.box(0, -.3, n(.2), 2.7, .5, .12, 'steel_dark'); bogie(E, s * 4.4, .54); E.bar((-.5, 3.2, s * 3.6), (.0, 3.75, s * 2.6), .05, 'steel_red'); E.bar((-.5, 3.75, s * 2.6), (.5, 3.75, s * 2.6), .05, 'steel_dark')
objs = [g.build() for g in (F, S, RO, BR, CA, G, C, E)]
for o in objs: print('OBJ', o.name, sum(len(p.vertices) - 2 for p in o.data.polygons))
# ---------- soft contact shading baked onto the floor ----------
fl = objs[0]; u2 = fl.data.uv_layers.new(name='ao')
for p in fl.data.polygons:
    for l in p.loop_indices: c = fl.data.vertices[fl.data.loops[l].vertex_index].co; u2.data[l].uv = ((c.x + 48) / 96, (c.y + 44) / 116)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.use_denoising = False
pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices(); [setattr(d, 'use', True) for d in pr.devices]; sc.cycles.device = 'GPU'
w = sc.world = bpy.data.worlds.new('w'); w.light_settings.distance = 3.5
im = bpy.data.images.new('ao', 1536, 1856); im.colorspace_settings.name = 'Non-Color'
for m in fl.data.materials: n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = im; m.node_tree.nodes.active = n
for o in (objs[2], objs[4], objs[5], objs[6], objs[7]): o.hide_render = True
fl.data.uv_layers.active = u2; u2.active_render = True; bpy.context.view_layer.objects.active = fl; fl.select_set(True)
bpy.ops.object.bake(type='AO', margin=2, uv_layer='ao'); im.filepath_raw = A[0] + '/tex/floor_ao.jpg'; im.file_format = 'JPEG'; im.save(); print('AO baked')
for m in fl.data.materials: m.node_tree.nodes.remove(m.node_tree.nodes.active)
fl.data.uv_layers['uv'].active_render = True
bpy.ops.object.select_all(action='SELECT'); bpy.ops.export_scene.gltf(filepath=A[0] + '/station.glb', export_format='GLB', export_animations=False, use_selection=True, export_yup=True, export_draco_mesh_compression_enable=False)
bpy.ops.wm.save_as_mainfile(filepath='//station.blend' if False else 'art/station.blend')
