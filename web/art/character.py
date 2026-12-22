"""Builds the rigged thief character. Run: Blender -b --factory-startup -P art/character.py -- <preview_dir>
Units metres, Z up, faces -Y (becomes +Z in three.js), character's left is +X."""
import bpy, bmesh, sys, math
from mathutils import Vector as V, Matrix, Quaternion
ARGS = sys.argv[sys.argv.index('--') + 1:]; OUT, MODE = ARGS[0], ARGS[1]
KIND = ARGS[2] if MODE == 'export' else (ARGS[3] if len(ARGS) > 3 else 'kurta')
FEM = KIND in ('sari', 'salwar'); SHIRT = KIND in ('shirt', 'young', 'police', 'coolie'); TUCK = KIND in ('shirt', 'police')
SHOES = KIND in ('shirt', 'young', 'police'); LONGSL = KIND in ('kurta', 'elder', 'salwar')
bpy.ops.wm.read_factory_settings(use_empty=True)
pi = math.pi

COL = dict(skin='A9683F', skin_dk='8A4F30', kurta='1F8A83', trim='F2B632', pants='EFE3C8', hair='1C1311',
           white='FFFDF5', ink='1A1012', scarf='C93A2B', scarf2='F6E7C6', sole='5A3420', mouth='5B1A1C', nail='DDA88A', leather='6B3A22', metal='C9A24A')
def lin(h):
    c = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return [(x / 12.92 if x < .04045 else ((x + .055) / 1.055) ** 2.4) for x in c] + [1]
MATS = {}
for n, h in COL.items():
    m = MATS[n] = bpy.data.materials.new(n); m.use_nodes = True; m.diffuse_color = lin(h)
    b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = lin(h); b.inputs['Roughness'].default_value = .75

# ---------- skeleton ----------
J = dict(hips=(0, 0, .80), spine=(0, .005, .93), chest=(0, .01, 1.07), neck=(0, .012, 1.255), head=(0, .0, 1.33), top=(0, 0, 1.8),
         clav=(.035, .01, 1.20), sh=(.165, .01, 1.195), elb=(.318, .02, 1.005), wri=(.455, -.005, .83), knu=(.508, -.012, .757), tip=(.548, -.022, .70),
         hip=(.092, 0, .78), knee=(.10, -.012, .435), ank=(.104, .012, .09), ball=(.112, -.12, .03), toe=(.115, -.185, .03))
J = {k: V(v) for k, v in J.items()}
HS = 1.32
def hsc(p, w): return w + (p - w) * HS
J['knu'], J['tip'] = hsc(J['knu'], J['wri']), hsc(J['tip'], J['wri'])
def mir(p, s): return V((p.x * s, p.y, p.z))
# Hand, built on the left side in unscaled units and mirrored/scaled on use.
HD = (V((.508, -.012, .757)) - J['wri']).normalized(); HF = V((0, -1, 0))   # along the hand; towards the thumb side
HP = HD.cross(HF).normalized(); HP = HP if HP.x < 0 else -HP                  # palm direction (faces the thigh)
HF = HP.cross(HD).normalized() * (1 if HP.cross(HD).y < 0 else -1)
def hp(a, f, p): return J['wri'] + HD * a + HF * f + HP * p
FING = [('idx', .036, .090, .076, .10), ('mid', .0125, .095, .086, .02), ('rng', -.0115, .092, .079, -.05), ('pky', -.033, .083, .060, -.14)]
SEG = (0, .43, .74, 1.0)
def fj(k):  # four joints of finger k, relaxed: slight fan and slight curl
    _, f, a, l, fan = FING[k]
    return [hp(a + l * t, f + l * t * fan, .001 + l * .20 * t * t) for t in SEG]
THJ = [hp(.022, .034, .006), hp(.055, .066, .014), hp(.090, .078, .020)]
def fn(k, j, n): return FING[k][0] + 'abc'[j] + n
BONES = [('root', V((0, 0, 0)), V((0, 0, .2)), None), ('hips', J['hips'], J['spine'], 'root'), ('spine', J['spine'], J['chest'], 'hips'),
         ('chest', J['chest'], J['neck'], 'spine'), ('neck', J['neck'], J['head'], 'chest'), ('head', J['head'], J['top'], 'neck'),
         ('lids', V((0, -.135, 1.565)), V((0, -.235, 1.565)), 'head'), ('pupils', V((0, -.2, 1.56)), V((0, -.3, 1.56)), 'head'),
         ('brows', V((0, -.19, 1.66)), V((0, -.29, 1.66)), 'head'), ('mouth', V((0, -.175, 1.425)), V((0, -.275, 1.425)), 'head'),
         ('scarf', V((.07, -.13, 1.19)), V((.08, -.17, .96)), 'chest')]
for s, n in ((1, 'L'), (-1, 'R')):
    q = lambda k: mir(J[k], s)
    BONES += [('clav' + n, q('clav'), q('sh'), 'chest'), ('arm' + n, q('sh'), q('elb'), 'clav' + n), ('fore' + n, q('elb'), q('wri'), 'arm' + n),
              ('hand' + n, q('wri'), q('knu'), 'fore' + n),
              ('thigh' + n, q('hip'), q('knee'), 'hips'), ('shin' + n, q('knee'), q('ank'), 'thigh' + n),
              ('foot' + n, q('ank'), q('ball'), 'shin' + n), ('toe' + n, q('ball'), q('toe'), 'foot' + n)]
    h = lambda p: mir(hsc(p, J['wri']), s)
    for k in range(4):
        P = fj(k)
        for j in range(3): BONES.append((fn(k, j, n), h(P[j]), h(P[j + 1]), 'hand' + n if j == 0 else fn(k, j - 1, n)))
    BONES += [('tha' + n, h(THJ[0]), h(THJ[1]), 'hand' + n), ('thb' + n, h(THJ[1]), h(THJ[2]), 'tha' + n)]
arm = bpy.data.objects.new('rig', bpy.data.armatures.new('rig')); bpy.context.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
for n, h, t, p in BONES:
    b = arm.data.edit_bones.new(n); b.head, b.tail = h, t; b.roll = 0
    if p: b.parent = arm.data.edit_bones[p]
bpy.ops.object.mode_set(mode='OBJECT')

# ---------- mesh helpers ----------
parts = []
def mesh(name, verts, faces, mat, weights, sub=1, matfn=None):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces)
    mats = mat if isinstance(mat, (list, tuple)) else [mat]
    for m in mats: me.materials.append(MATS[m])
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
    for i, v in enumerate(verts):
        w = weights(V(v), i) if callable(weights) else weights
        for b, x in (w.items() if isinstance(w, dict) else [(w, 1)]):
            if x > 0: (o.vertex_groups.get(b) or o.vertex_groups.new(name=b)).add([i], x, 'REPLACE')
    if matfn:
        for p in me.polygons: p.material_index = matfn(p.center, p.index)
    for p in me.polygons: p.use_smooth = True
    if sub:
        bpy.context.view_layer.objects.active = o
        m = o.modifiers.new('s', 'SUBSURF'); m.levels = sub; bpy.ops.object.modifier_apply(modifier='s')
    parts.append(o); return o
def loft(name, rings, mat, weights, seg=12, caps=(1, 1), sub=1, matfn=None, closed_dir=None):
    """rings: (centre, u, v, ru, rv). Quads between, pole fan at capped ends."""
    vs, fs = [], []
    for c, u, v, a, b in rings:
        for i in range(seg):
            t = 2 * pi * i / seg; vs.append(tuple(V(c) + u * (math.cos(t) * a) + v * (math.sin(t) * b)))
    for r in range(len(rings) - 1):
        for i in range(seg):
            j = (i + 1) % seg; fs.append((r * seg + i, r * seg + j, (r + 1) * seg + j, (r + 1) * seg + i))
    for e, k in enumerate(caps):
        if k:
            r = 0 if e == 0 else len(rings) - 1; vs.append(tuple(rings[r][0])); p = len(vs) - 1
            for i in range(seg): fs.append((p, r * seg + i, r * seg + (i + 1) % seg))
    return mesh(name, vs, fs, mat, weights, sub, matfn)
def tube(name, pts, mat, weights, up=V((0, 1, 0)), seg=10, caps=(1, 1), sub=1, matfn=None):
    """pts: (centre, ru, rv): loft that follows a path."""
    P = [V(p[0]) for p in pts]; rings = []
    for i, p in enumerate(pts):
        d = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
        u = d.cross(up).normalized(); v = u.cross(d).normalized(); rings.append((P[i], u, v, p[1], p[2]))
    return loft(name, rings, mat, weights, seg, caps, sub, matfn)
def ball(name, c, r, mat, w, rot=None, seg=16, rng=10, keep=None, sub=0, cut=None):
    c, rot = V(c), rot or Matrix.Identity(3); vs, fs = [], []
    for a in range(rng + 1):
        for i in range(seg):
            t = 2 * pi * i / seg; p = (cut(t) if cut else pi) * a / rng
            vs.append(tuple(c + rot @ V((r[0] * math.sin(p) * math.cos(t), r[1] * math.sin(p) * math.sin(t), r[2] * math.cos(p)))))
    for a in range(rng):
        for i in range(seg):
            f = (a * seg + i, a * seg + (i + 1) % seg, (a + 1) * seg + (i + 1) % seg, (a + 1) * seg + i)
            if keep is None or keep(sum((V(vs[k]) for k in f), V()) / 4): fs.append(f)
    o = mesh(name, vs, fs, mat, w, 0)
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    return o
def sm(a, b, x): x = max(0, min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x)
def lerp(a, b, t): return a + (b - a) * t
def chain(joints, width):
    """Weights along a bone chain: smooth hand-over around every joint."""
    def f(p, _):
        w = {}; cur = 1
        for i in range(len(joints)):
            b, a, e = joints[i]
            if i + 1 < len(joints):
                n = (e - a).normalized(); nx = (joints[i + 1][2] - e).normalized(); m = (n + nx).normalized()
                t = sm(-width, width, (p - e).dot(m)); w[b] = cur * (1 - t); cur *= t
            else: w[b] = cur
        return w
    return f
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))

# ---------- body ----------
def has(*k): return KIND in k
def torso_w(p, _):
    a = sm(.86, .99, p.z); b = sm(1.0, 1.13, p.z); w = {'hips': 1 - a, 'spine': a * (1 - b), 'chest': a * b}
    c = sm(.10, .20, abs(p.x)) * sm(1.08, 1.2, p.z) * .55
    if c: w = {k: v * (1 - c) for k, v in w.items()}; w['clavL' if p.x > 0 else 'clavR'] = c
    if p.z < .86: # skirt of kurta follows legs
        k = (1 - sm(.71, .83, p.z)) * .97; l = sm(-.07, .07, p.x)
        w = {'hips': 1 - k, 'thighL': k * l, 'thighR': k * (1 - l)}
    return w
R = [(.585, .205, .150, -.005), (.60, .203, .149, -.005), (.68, .188, .140, -.004), (.77, .180, .138, 0), (.86, .168, .130, -.004), (.95, .160, .128, -.008),
     (1.04, .172, .130, -.004), (1.12, .184, .126, .004), (1.18, .178, .112, .008), (1.225, .125, .092, .010), (1.262, .078, .074, .010)]
UP = [q for q in R if q[0] >= .95]
if SHIRT:
    belly = {'shirt': .020, 'police': .045, 'coolie': .004, 'young': .0}[KIND]
    UP = [(z, a + belly * .6 * math.exp(-((z - .97) / .09) ** 2), b + belly * math.exp(-((z - .97) / .09) ** 2), y - belly * .7 * math.exp(-((z - .97) / .09) ** 2)) for z, a, b, y in R if z >= .86]
    low = [(.855, .150, .122, -.004)] if TUCK else [(.735, .176, .136, -.002), (.75, .175, .135, -.002), (.80, .172, .133, -.002)]
    R = low + UP
elif FEM:
    UP = [(.985, .134, .108, -.004), (1.03, .140, .112, -.006), (1.09, .152, .130, -.018), (1.14, .158, .128, -.016), (1.19, .150, .104, .004), (1.225, .108, .084, .010), (1.262, .064, .064, .010)]
    R = UP if KIND == 'sari' else [(.44, .215, .160, 0), (.455, .214, .160, 0), (.56, .196, .150, 0), (.68, .182, .142, 0), (.80, .172, .136, 0), (.90, .146, .116, -.002)] + UP
hem = R[0][0] + .02
if KIND == 'salwar':
    def torso_w(p, _, base=torso_w):
        if p.z > .84: return base(p, _)
        k = (1 - sm(.62, .84, p.z)) * .8; l = sm(-.09, .09, p.x); return {'hips': 1 - k, 'thighL': k * l, 'thighR': k * (1 - l)}
loft('kurta', [(V((0, y, z)), X, Y, a, b) for z, a, b, y in R], ['kurta', 'trim'], torso_w, seg=20, caps=(0, 0), matfn=lambda c, i: 1 if c.z < hem and not SHIRT and KIND != 'sari' else 0)
if not TUCK and KIND != 'sari': loft('kurta_in', [(V((0, 0, R[0][0] + .003)), X, Y, R[0][1] * .96, R[0][2] * .95), (V((0, 0, R[0][0] + .12)), X, Y, .13, .10)], 'pants', torso_w, seg=20, caps=(0, 1), sub=0)
if TUCK or KIND == 'sari': loft('seat', [(V((0, 0, .70)), X, Y, .118, .108), (V((0, 0, .76)), X, Y, .158, .126), (V((0, 0, .82)), X, Y, .160, .127), (V((0, -.002, .875)), X, Y, .156, .126)], 'pants', torso_w, seg=20, caps=(1, 0))
if TUCK:
    loft('belt', [(V((0, -.004, z)), X, Y, a, b) for z, a, b in ((.852, .150, .120), (.852, .164, .135), (.892, .166, .138), (.892, .150, .120))], 'leather', {'hips': .8, 'spine': .2}, seg=20, caps=(0, 0)); ball('buckle', (0, -.141, .872), (.026, .008, .020), 'metal', {'hips': .8, 'spine': .2}, seg=8, rng=6)
if SHIRT and KIND != 'young': # collar and chest pocket
    for q in (1, -1): tube('collar', [((q * .018, -.098, 1.225), .010, .005), ((q * .052, -.085, 1.242), .026, .008), ((q * .075, -.03, 1.268), .024, .008), ((q * .055, .055, 1.278), .024, .008), ((0, .078, 1.278), .024, .008)], 'kurta', {'chest': .8, 'neck': .2}, up=Z, seg=6)
    for q in ((1, -1) if KIND == 'police' else (1,)): ball('pocket', (q * .075, -.1265, 1.105), (.036, .008, .042), 'kurta', 'chest', seg=8, rng=6)
if KIND == 'police':
    for q in (1, -1): ball('epaul', (q * .140, .0, 1.246), (.042, .024, .010), 'trim', {'chest': .5, 'clavL' if q > 0 else 'clavR': .5}, Matrix.Rotation(q * .35, 3, 'Y')); ball('star', (q * .150, -.002, 1.257), (.010, .010, .005), 'metal', {'chest': .5, 'clavL' if q > 0 else 'clavR': .5}, seg=6, rng=4)
    ball('badge', (-.075, -.138, 1.135), (.024, .006, .010), 'metal', 'chest', seg=8, rng=5)
if KIND == 'coolie': ball('badge', (.262, -.052, 1.09), (.026, .014, .030), 'metal', 'armL', seg=12, rng=6)
if KIND == 'young': tube('bagstrap', [((.115, -.09, .98), .017, .006), ((.108, -.118, 1.10), .018, .006), ((.100, -.085, 1.22), .018, .006), ((.100, .03, 1.245), .018, .006), ((.105, .115, 1.16), .018, .006)], 'scarf', 'chest', seg=6); tube('bagstrap', [((-.115, -.09, .98), .017, .006), ((-.108, -.118, 1.10), .018, .006), ((-.100, -.085, 1.22), .018, .006), ((-.100, .03, 1.245), .018, .006), ((-.105, .115, 1.16), .018, .006)], 'scarf', 'chest', seg=6); loft('pack', [(V((0, .185, z)), X, Y, a, b) for z, a, b in ((.90, .10, .05), (.93, .125, .07), (1.05, .13, .078), (1.17, .12, .066), (1.215, .09, .045))], 'scarf', {'chest': .8, 'spine': .2}, seg=12)
def skirt_w(p, _):
    k = 1 - sm(.60, .86, p.z); l = sm(-.11, .11, p.x); sh = (1 - sm(.30, .52, p.z)) * .8
    return {'hips': 1 - k * .88, 'thighL': k * .88 * l * (1 - sh), 'thighR': k * .88 * (1 - l) * (1 - sh), 'shinL': k * .88 * l * sh, 'shinR': k * .88 * (1 - l) * sh}
if KIND == 'sari':
    n = 40; vs, fs = [], []; RZ = [(.045, .218, .175), (.06, .214, .172), (.18, .196, .158), (.36, .184, .148), (.56, .182, .145), (.74, .180, .142), (.86, .160, .126), (.945, .142, .114)]
    for z, a, b in RZ:
        for i in range(n):
            t = 2 * pi * i / n; front = math.exp(-((t - 1.5 * pi) / .42) ** 2); f = 1 + (.05 * math.sin(t * 20) * front + .012 * math.sin(t * 9)) * (1 - z) - .0
            vs.append((math.cos(t) * a * f, math.sin(t) * b * f - .006 * front, z))
    for q in range(len(RZ) - 1):
        for i in range(n): fs.append((q * n + i, q * n + (i + 1) % n, (q + 1) * n + (i + 1) % n, (q + 1) * n + i))
    mesh('sariskirt', vs, fs, ['pants', 'trim'], skirt_w, 1, lambda c, i: 1 if c.z < .11 else 0)
    loft('midriff', [(V((0, -.002, z)), X, Y, a, b) for z, a, b in ((.92, .137, .108), (.96, .131, .103), (1.0, .133, .105))], 'skin', torso_w, seg=20, caps=(0, 0))
    # pallu: waist, across the chest, over the left shoulder, down the back
    path = [((-.150, -.020, .905), .055), ((-.120, -.108, .955), .070), ((-.050, -.142, 1.030), .080), ((.035, -.154, 1.110), .085), ((.095, -.118, 1.195), .075), ((.118, -.025, 1.262), .064), ((.112, .070, 1.225), .070), ((.098, .124, 1.10), .085), ((.090, .140, .93), .098), ((.088, .160, .74), .108), ((.086, .172, .56), .114)]
    vs, fs = [], []; cols = 6
    for i, (c, w) in enumerate(path):
        c = V(c); d = (V(path[min(i + 1, len(path) - 1)][0]) - V(path[max(i - 1, 0)][0])).normalized(); nn = V((c.x * .5, c.y, 0)); nn = (nn - d * nn.dot(d)).normalized() if 0 < i < 5 or i > 6 else (V((0, 0, 1)) if i in (5, 6) else V((-1, 0, 0))); nn = (nn - d * nn.dot(d)).normalized(); u = d.cross(nn).normalized()
        for off in (.004, -.006):
            for j in range(cols + 1): q = j / cols * 2 - 1; vs.append(tuple(c + u * q * w - nn * (.030 * q * q) + nn * (off + .005 * math.sin(j * 2.6))))
    row = 2 * (cols + 1); ring_ = list(range(cols + 1)) + [2 * (cols + 1) - 1 - k for k in range(cols + 1)]
    for i in range(len(path) - 1):
        for k in range(row): a, b = ring_[k], ring_[(k + 1) % row]; fs.append((i * row + a, i * row + b, (i + 1) * row + b, (i + 1) * row + a))
    fs.append(tuple((len(path) - 1) * row + a for a in ring_))
    mesh('pallu', vs, fs, ['pants', 'trim'], lambda p, i: {'chest': 1} if p.z > 1.08 else {'chest': sm(.55, 1.1, p.z), 'hips': 1 - sm(.55, 1.1, p.z)} if p.y > 0 else torso_w(p, i), 1, lambda c, i: 1 if (c.y > .1 and c.z < .66) else 0)
if KIND == 'salwar': # dupatta: two tails behind, loop in front
    tube('dup', [((-.135, .13, .72), .058, .010), ((-.135, .125, .95), .052, .011), ((-.120, .085, 1.17), .044, .012), ((-.108, .0, 1.258), .040, .013), ((-.080, -.10, 1.18), .040, .013), ((0, -.158, 1.10), .042, .013), ((.080, -.10, 1.18), .040, .013), ((.108, .0, 1.258), .040, .013), ((.120, .085, 1.17), .044, .012), ((.135, .125, .95), .052, .011), ((.135, .13, .72), .058, .010)], ['scarf', 'trim'], lambda p, _: {'chest': sm(.7, 1.12, p.z), 'hips': 1 - sm(.7, 1.12, p.z)}, up=V((0, -.2, 1)), seg=8, matfn=lambda c, i: 1 if c.z < .76 else 0)
if has('kurta', 'elder', 'shirt', 'police', 'coolie'): tube('placket', [((0, -.119, 1.235), .017, .008), ((0, -.128, 1.17), .019, .008), ((0, -.137, 1.08), .019, .008), ((0, -.141, 1.0), .017, .008)], 'trim' if has('kurta', 'elder') else 'kurta', torso_w, up=Y, seg=6)
for z in (1.19, 1.12, 1.05) if has('kurta', 'elder', 'shirt', 'police', 'coolie') else (): ball('btn', (0, -.140 - (1.19 - z) * .06, z), (.009, .006, .009), 'white', 'chest', seg=8, rng=5)
tube('neck', [((0, .014, 1.20), .062, .062), ((0, .012, 1.27), .058, .06), ((0, .004, 1.36), .062, .066)], 'skin', chain([('chest', J['chest'], J['neck']), ('neck', J['neck'], J['head']), ('head', J['head'], J['top'])], .03), up=Y, caps=(0, 0))

for s, n in ((1, 'L'), (-1, 'R')):
    q = lambda k: mir(J[k], s)
    aw = chain([('clav' + n, q('clav'), q('sh')), ('arm' + n, q('sh'), q('elb')), ('fore' + n, q('elb'), q('wri')), ('hand' + n, q('wri'), q('knu'))], .045)
    lw = chain([('hips', q('hip') + V((0, 0, .1)), q('hip') + V((0, 0, -.01))), ('thigh' + n, q('hip'), q('knee')), ('shin' + n, q('knee'), q('ank')), ('foot' + n, q('ank'), q('ball'))], .05)
    on = lambda a, b, t: q(a).lerp(q(b), t)
    # sleeve, loose, rolled below the elbow
    SK = .84 if FEM else 1
    if not LONGSL: # half sleeves
        tube('sleeve' + n, [(on('clav', 'sh', .62), .058 * SK, .066 * SK), (on('clav', 'sh', .92), .072 * SK, .074 * SK), (on('sh', 'elb', .22), .070 * SK, .071 * SK), (on('sh', 'elb', .5), .069 * SK, .071 * SK), (on('sh', 'elb', .66), .071 * SK, .073 * SK), (on('sh', 'elb', .69), .071 * SK, .073 * SK), (on('sh', 'elb', .66), .050 * SK, .052 * SK)], ['kurta', 'trim'], aw, seg=12, caps=(1, 0), matfn=lambda c, i, s=s: 1 if FEM and (c - mir(J['sh'], s)).length > .146 else 0)
        tube('upper' + n, [(on('sh', 'elb', .45), .050 * SK, .052 * SK), (on('sh', 'elb', .8), .047 * SK, .049 * SK), (on('elb', 'wri', 0), .044 * SK, .046 * SK), (on('elb', 'wri', .3), .045 * SK, .047 * SK)], 'skin', aw, caps=(0, 0))
    if FEM: # bangles
        for k in range(4): tube('bangle', [(on('elb', 'wri', .80 + k * .035), .0385, .0425), (on('elb', 'wri', .815 + k * .035), .0385, .0425)], 'metal' if k % 2 else 'trim', {'fore' + n: 1}, seg=10, caps=(1, 1), sub=0)
    if KIND == 'shirt' and s > 0: tube('watch', [(on('elb', 'wri', .86), .0375, .042), (on('elb', 'wri', .95), .0365, .042)], 'leather', {'fore' + n: 1}, seg=12, sub=0); ball('dial', on('elb', 'wri', .905) + V((.030, -.012, .022)), (.016, .016, .016), 'metal', {'fore' + n: 1}, seg=8, rng=6)
    if LONGSL: tube('sleeve' + n, [(on('clav', 'sh', .62), .058, .066), (on('clav', 'sh', .92), .074, .076), (on('sh', 'elb', .22), .071, .071), (on('sh', 'elb', .6), .064, .066), (on('sh', 'elb', .86), .060, .062),
                        (on('elb', 'wri', .02), .060, .062), (on('elb', 'wri', .16), .061, .063), (on('elb', 'wri', .34), .064, .066)], 'kurta', aw, seg=12, caps=(1, 0))
    if LONGSL: tube('cuff' + n, [(on('elb', 'wri', .30), .058, .060), (on('elb', 'wri', .29), .069, .071), (on('elb', 'wri', .35), .073, .075), (on('elb', 'wri', .43), .072, .074), (on('elb', 'wri', .44), .058, .060), (on('elb', 'wri', .38), .046, .048)], 'trim', aw, seg=12, caps=(0, 0))
    tube('fore' + n, [(on('elb', 'wri', .25), .044, .046), (on('elb', 'wri', .5), .043, .045), (on('elb', 'wri', .8), .034, .037), (on('elb', 'wri', 1.02), .031, .037), (on('wri', 'knu', .2), .031, .042)], 'skin', aw, caps=(0, 1))
    # hand: palm with thumb pad and heel, jointed fingers, nails, creases
    hw = 'hand' + n; first = len(parts); m = lambda p: mir(p, s); mv = lambda d: V((d.x * s, d.y, d.z))
    F, Pm = mv(HF), mv(HP)
    loft('palm' + n, [(m(hp(a, f, 0)), F, Pm, w, t) for a, f, w, t in ((-.034, 0, .0235, .0225), (-.016, 0, .0255, .0235), (.004, .001, .032, .0245), (.032, .002, .044, .025), (.060, .002, .048, .023), (.082, .001, .047, .019), (.097, 0, .042, .013))], 'skin', {hw: 1}, seg=16)
    R3 = Matrix((F, mv(HD), Pm)).transposed()
    ball('pad' + n, m(hp(.036, .027, .013)), (.018, .030, .015), 'skin', {hw: .7, 'tha' + n: .3}, R3, seg=12, rng=8)
    ball('heel' + n, m(hp(.036, -.024, .011)), (.015, .031, .012), 'skin', {hw: 1}, R3, seg=12, rng=8)
    for a0, f0, a1, f1 in ((.072, .030, .064, -.026), (.060, .006, .046, -.026)):
        tube('crease' + n, [(m(hp(lerp(a0, a1, t), lerp(f0, f1, t), .0222 * math.sqrt(1 - (lerp(f0, f1, t) / .047) ** 2))), .0012, .0010) for t in (0, .2, .4, .6, .8, 1)], 'skin_dk', {hw: 1}, up=Pm, seg=6, sub=0)
    def digit(name, P, bones, rad, nail):
        P = [m(p) for p in P]; L = [0]
        for a, b in zip(P, P[1:]): L.append(L[-1] + (b - a).length)
        def at(t):
            x = t * L[-1]
            for k in range(len(P) - 1):
                if x <= L[k + 1] or k == len(P) - 2: return P[k].lerp(P[k + 1], (x - L[k]) / (L[k + 1] - L[k]))
        J_ = [L[k] / L[-1] for k in range(1, len(P) - 1)]; T = [(-.10, 1.04), (.02, 1.06), (.16, .98)]
        for x in J_: T += [(x - .09, .95), (x, 1.10), (x + .09, .95)]   # knuckle swell at each joint
        T += [(.90, .93), (.97, .76), (1.0, .48)]
        chainj = [(hw, P[0] - (P[1] - P[0]), P[0])] + [(b, P[k], P[k + 1]) for k, b in enumerate(bones)]
        tube(name + n, [(at(t) if t >= 0 else P[0] + (P[1] - P[0]) * t * 2, rad * g * (1 - .16 * max(t, 0)), rad * g * (1 - .16 * max(t, 0))) for t, g in T], 'skin', chain(chainj, .007), up=Pm, seg=10)
        d = (P[-1] - P[-2]).normalized(); back = (-(nail - d * nail.dot(d))).normalized(); w = d.cross(back).normalized()
        ball('nail' + n, at(.90) + back * rad * .66, (rad * .58, rad * .72, rad * .20), 'nail', {bones[-1]: 1}, Matrix((w, d, back)).transposed(), seg=10, rng=6)
        for k in range(1, len(P) - 1): # two little skin folds on the back of each joint
            u = (P[k] - P[k - 1]).normalized(); bk = (-(nail - u * nail.dot(u))).normalized(); ww = u.cross(bk).normalized()
            ball('fold' + n, P[k] + bk * rad * .90, (rad * .42, rad * .10, rad * .10), 'skin_dk', {bones[k - 1]: .5, bones[k]: .5}, Matrix((ww, u, bk)).transposed(), seg=8, rng=5)
    for k in range(4):
        digit(FING[k][0], fj(k), [fn(k, j, n) for j in range(3)], (.0122, .0128, .0122, .0106)[k], Pm)
        ball('knuck' + n, m(hp(FING[k][2] - .006, FING[k][1], -.0062)), (.0105, .013, .0065), 'skin', {hw: 1}, R3, seg=10, rng=6)
    digit('thumb', [hp(.022, .034, .006), THJ[1], THJ[2]], ['tha' + n, 'thb' + n], .0142, (Pm - F * .6).normalized())
    for o in parts[first:]:
        for v in o.data.vertices: v.co = hsc(v.co, q('wri'))
    # legs
    if KIND == 'elder' or KIND == 'coolie': # dhoti: draped, ends mid-calf
        tube('leg' + n, [(q('hip') + V((-.020 * s, 0, .05)), .062, .080), (on('hip', 'knee', .2) + X * (-.006 * s), .092, .100), (on('hip', 'knee', .6), .094, .100), (on('knee', 'ank', .0), .088, .096), (on('knee', 'ank', .3), .084, .094), (on('knee', 'ank', .52), .082, .094), (on('knee', 'ank', .55), .082, .094), (on('knee', 'ank', .50), .05, .055)], 'pants', lw, seg=14, caps=(1, 0))
        tube('calf' + n, [(on('knee', 'ank', .2), .045, .05), (on('knee', 'ank', .5), .043, .049), (on('knee', 'ank', .9), .031, .036)], 'skin', lw, caps=(0, 0))
    elif SHIRT: tube('leg' + n, [(q('hip') + V((-.020 * s, 0, .05)), .062, .080), (on('hip', 'knee', .15) + X * (-.012 * s), .078, .092), (on('hip', 'knee', .5), .077, .085), (on('hip', 'knee', .9), .066, .072), (on('knee', 'ank', .1), .064, .070), (on('knee', 'ank', .5), .060, .066), (on('knee', 'ank', .96), .057, .066), (on('knee', 'ank', 1.0), .057, .068), (on('knee', 'ank', .96), .038, .045)], 'pants', lw, seg=12, caps=(1, 0))
    elif KIND != 'sari': tube('leg' + n, [(q('hip') + V((-.020 * s, 0, .05)), .062, .080), (on('hip', 'knee', .15) + X * (-.012 * s), .074, .088), (on('hip', 'knee', .5), .080, .086), (on('hip', 'knee', .86), .066, .070), (on('knee', 'ank', .03), .063, .067),
                     (on('knee', 'ank', .2), .062, .068), (on('knee', 'ank', .55), .056, .062), (on('knee', 'ank', .8), .050, .054), (on('knee', 'ank', .87), .056, .060), (on('knee', 'ank', .93), .044, .048)], 'pants', lw, seg=12, caps=(1, 0))
    tube('ank' + n, [(on('knee', 'ank', .85), .032, .036), (on('knee', 'ank', 1.0), .031, .037), (q('ank') + V((0, -.005, -.04)), .036, .046)], 'skin', lw, caps=(0, 0))
    # foot + chappal
    fx = lambda y, z: mir(V((.104 + (.045 - y) * .05, y, z)), s)
    fw = lambda p, _: {'foot' + n: sm(-.15, -.10, p.y), 'toe' + n: 1 - sm(-.15, -.10, p.y)}
    if SHOES:
        loft('shoe' + n, [(fx(y, z), X, Z, a, b) for y, z, a, b in ((.078, .060, .026, .034), (.060, .072, .042, .052), (.02, .078, .046, .058), (-.03, .066, .047, .046), (-.09, .050, .053, .034), (-.15, .042, .052, .027), (-.19, .036, .036, .019), (-.205, .032, .016, .010))], 'leather', fw, seg=12)
        loft('sole' + n, [(fx(y, .013), X, Z, a, .014) for y, a in ((.088, .024), (.072, .044), (.01, .049), (-.05, .050), (-.115, .058), (-.17, .052), (-.213, .026))], 'sole', fw, seg=10)
    else:
        loft('foot' + n, [(fx(y, z), X, Z, a, b) for y, z, a, b in ((.066, .045, .022, .02), (.050, .050, .036, .032), (.01, .056, .041, .038), (-.05, .050, .045, .032), (-.11, .042, .050, .024), (-.155, .038, .046, .019), (-.185, .034, .028, .013))], 'skin', fw, seg=10)
        loft('sole' + n, [(fx(y, .013), X, Z, a, .014) for y, a in ((.085, .024), (.07, .042), (.01, .047), (-.05, .050), (-.115, .059), (-.17, .055), (-.205, .032))], 'sole', fw, seg=10)
        for k in (1, -1): tube('strap' + n, [(fx(-.150, .058), .009, .007), (fx(-.115, .068) + X * k * .024, .013, .006), (fx(-.07, .056) + X * k * .049, .013, .006), (fx(-.055, .024) + X * k * .05, .012, .006)], 'scarf', fw, up=Z, seg=6)

# ---------- head ----------
H = {'head': 1}
hr = [(1.336, .062, .060, -.050), (1.352, .104, .100, -.042), (1.385, .146, .142, -.030), (1.43, .176, .170, -.018), (1.485, .195, .186, -.010), (1.545, .201, .194, -.002),
      (1.61, .200, .196, .004), (1.675, .183, .183, .008), (1.73, .144, .147, .010), (1.768, .086, .088, .010)]
loft('head', [(V((0, y, z)), X, Y, a, b) for z, a, b, y in hr], 'skin', H, seg=20)
NK = .74 if FEM else 1
ball('nose', (0, -.214 if FEM else -.222, 1.487), (.040 * NK, .046 * NK, .036 * NK), 'skin_dk' if not FEM else 'skin', H)
ball('bridge', (0, -.196, 1.525), (.021, .028, .050), 'skin', H, Matrix.Rotation(-.35, 3, 'X'))
for s in (1, -1):
    ball('ear', (s * .204, .012, 1.515), (.022, .038, .052), 'skin', H, Matrix.Rotation(s * .3, 3, 'Z')); ball('earin', (s * .219, .002, 1.515), (.010, .022, .034), 'skin_dk', H, Matrix.Rotation(s * .3, 3, 'Z'), seg=10, rng=6)
    ec = V((s * .076, -.150, 1.565)); er = V((.060, .055, .070))
    ball('eye', ec, er, 'white', H, seg=18, rng=12)
    ball('iris', ec + V((-s * .010, -.044, -.004)), (.029, .016, .034), 'ink', 'pupils', seg=14, rng=8)
    ball('glint', ec + V((-s * .010 + .010, -.059, .010)), (.008, .004, .009), 'white', 'pupils', seg=8, rng=6)
    # heavy upper lid, rolls about the shared eye axis
    ball('lid', ec, er * 1.09, 'skin_dk', 'lids', Matrix.Rotation(s * -.10, 3, 'Y') @ Matrix.Rotation(.12, 3, 'X'), seg=20, rng=7, cut=lambda t: 1.17)
    BK = .62 if FEM else 1
    tube('brow', [((s * .022, -.196, 1.642), .009 * BK, .010), ((s * .055, -.196, 1.662), .015 * BK, .013), ((s * .10, -.176, 1.672), .014 * BK, .012), ((s * .142, -.140, 1.655), .005, .006)], 'hair', 'brows', up=Y, seg=8)
    if FEM: tube('lash', [((s * .118, -.176, 1.590), .005, .006), ((s * .140, -.158, 1.604), .004, .005), ((s * .152, -.146, 1.618), .001, .001)], 'ink', 'lids', up=Y, seg=6); ball('earring', (s * .214, -.012, 1.450), (.012, .012, .020), 'metal', H, seg=8, rng=6)
    if KIND == 'elder':
        g = [(s * .076 + .066 * math.cos(t), -.216 + .02 * abs(math.cos(t)), 1.560 + .066 * math.sin(t)) for t in [2 * pi * k / 14 for k in range(15)]]; tube('specs', [(q, .0045, .0045) for q in g], 'ink', H, up=Y, seg=5, sub=0); tube('arm_', [((s * .142, -.196, 1.565), .004, .004), ((s * .190, -.12, 1.565), .004, .004), ((s * .212, .01, 1.55), .004, .004)], 'ink', H, up=Z, seg=5, sub=0)
    if has('kurta', 'shirt', 'police', 'elder', 'coolie'): tube('tache', [((s * .000, -.218, 1.449), .013, .012), ((s * .035, -.212, 1.446), .017, .014), ((s * .075, -.190, 1.434), .013, .012), ((s * .110, -.160, 1.446), .007, .008), ((s * .124, -.146, 1.466), .003, .003)], 'hair', H, up=Y, seg=8)
tube('mouth', [((-.050, -.176, 1.415), .004, .005), ((-.02, -.192, 1.407), .008, .008), ((.025, -.190, 1.409), .008, .008), ((.062, -.168, 1.425), .004, .005)], 'mouth', 'mouth', up=Y, seg=8)
# hair: cap with a hairline, plus chunky swept clumps
def hairline(t):
    b = (math.sin(t) + 1) / 2; burn = math.exp(-((math.sin(t) + .30) / .13) ** 2)
    return lerp(1.10, 2.28, sm(.18, .80, b)) + burn * .72
ball('haircap', (0, .020, 1.585), (.213, .212, .208), 'hair', H, seg=48, rng=14, cut=hairline)
if FEM: ball('bindi', (0, -.196, 1.640), (.012, .006, .012), 'scarf' if KIND == 'sari' else 'ink', H, seg=10, rng=6)
def clump(pts, r): tube('clump', [(p, r * k, r * k * .8) for p, k in zip(pts, (.55, 1, .95, .6, .12))], 'hair', H, up=Y, seg=8)
if FEM: # centre parting, pulled back
    for q in (1, -1): clump([(q * .010, -.172, 1.735), (q * .075, -.140, 1.735), (q * .145, -.070, 1.690), (q * .190, .02, 1.610), (q * .165, .12, 1.540)], .050); clump([(q * .010, -.07, 1.790), (q * .090, -.03, 1.775), (q * .160, .05, 1.700), (q * .150, .14, 1.60), (q * .06, .19, 1.52)], .056)
    if KIND == 'sari': ball('bun', (0, .245, 1.520), (.080, .062, .076), 'hair', H); [ball('gajra', (math.cos(t) * .078, .222, 1.52 + math.sin(t) * .074), (.020, .018, .020), 'white', H, seg=7, rng=5) for t in [2 * pi * k / 11 for k in range(11)]]
    else: tube('braid', [((0, .215, 1.53), .034, .034), ((0, .232, 1.44), .038, .036), ((.004, .215, 1.34), .030, .030), ((0, .195, 1.24), .036, .034), ((-.004, .180, 1.14), .028, .028), ((0, .178, 1.05), .030, .028), ((0, .180, .98), .012, .012)], 'hair', lambda p, _: {'head': sm(1.2, 1.45, p.z), 'chest': 1 - sm(1.2, 1.45, p.z)}, up=Y, seg=8); ball('tie', (0, .179, 1.02), (.026, .026, .012), 'scarf', 'chest', seg=8, rng=5)
elif KIND == 'coolie': # wound red turban
    for k, (rr, z, tl) in enumerate(((.196, 1.690, .10), (.186, 1.728, -.14), (.160, 1.765, .12), (.118, 1.795, -.08))): tube('turban', [((math.cos(t) * rr, math.sin(t) * rr + .012, z + tl * math.sin(t + k) * .16 + .02 * math.sin(t)), .036, .030) for t in [2 * pi * q / 16 for q in range(17)]], 'scarf', H, up=Z, seg=8, sub=0)
    ball('crown', (0, .012, 1.775), (.13, .13, .055), 'scarf', H)
elif KIND == 'police': # peaked cap
    loft('cap', [(V((0, .010, z)), X, Y, a, a * 1.02) for z, a in ((1.672, .212), (1.715, .212), (1.722, .214), (1.752, .258), (1.782, .252), (1.800, .19), (1.806, .10))], ['trim', 'kurta'], H, seg=22, caps=(0, 1), matfn=lambda c, i: 0 if c.z < 1.722 else 1)
    loft('peak', [(V((0, y, z)), X, Z, a, .007) for y, z, a in ((-.175, 1.688, .150), (-.225, 1.672, .140), (-.268, 1.652, .100), (-.282, 1.645, .05))], 'ink', H, seg=12); ball('capbadge', (0, -.222, 1.735), (.024, .010, .022), 'metal', H, seg=8, rng=6)
elif KIND in ('shirt', 'elder'): # flat side parting; the elder is thinning on top
    if KIND == 'shirt': clump([(-.12, -.12, 1.705), (-.05, -.165, 1.742), (.04, -.165, 1.750), (.12, -.13, 1.725), (.18, -.06, 1.67)], .050)
    clump([(-.12, -.05, 1.745), (-.03, -.085, 1.790), (.06, -.085, 1.790), (.13, -.05, 1.755), (.185, .01, 1.69)], .046 if KIND == 'shirt' else .030)
    clump([(-.11, .05, 1.750), (-.02, .02, 1.800), (.07, .02, 1.795), (.14, .04, 1.750), (.185, .06, 1.68)], .048)
    clump([(-.07, .13, 1.72), (.01, .13, 1.765), (.08, .13, 1.745), (.14, .13, 1.69), (.16, .14, 1.62)], .048)
else:
    clump([(-.13, -.08, 1.71), (-.08, -.155, 1.765), (.01, -.185, 1.795), (.09, -.175, 1.79), (.15, -.15, 1.755)], .058)
    clump([(-.13, -.02, 1.74), (-.05, -.10, 1.805), (.05, -.12, 1.825), (.12, -.10, 1.805), (.175, -.075, 1.765)], .058)
    clump([(-.11, .05, 1.75), (-.02, -.01, 1.815), (.07, -.02, 1.815), (.14, 0, 1.785), (.19, .02, 1.735)], .062)
    clump([(-.05, .12, 1.74), (.02, .10, 1.79), (.08, .11, 1.775), (.13, .13, 1.73), (.16, .15, 1.68)], .058)
    for x in (-.09, -.03, .03, .09): clump([(x, .15, 1.60), (x * 1.05, .185, 1.54), (x * 1.05, .19, 1.48), (x, .18, 1.435), (x * .9, .165, 1.395)], .042)

# ---------- gamcha ----------
if has('kurta', 'elder', 'coolie'):
    n = 28; ring = []
    for i in range(n):
        t = 2 * pi * i / n; bump = 1 + .06 * math.sin(3 * t)
        ring.append(V((math.sin(t) * .108 * bump, .008 - math.cos(t) * .104 * bump, 1.262 - .035 * math.cos(t) + .008 * math.sin(2 * t))))
    vs, fs = [], []; k = 12
    for i in range(n):
        d = (ring[(i + 1) % n] - ring[i - 1]).normalized(); u = d.cross(Z).normalized(); v = u.cross(d)
        for j in range(k): a = 2 * pi * j / k; f = 1 + .20 * math.cos(3 * a + i * .55); vs.append(tuple(ring[i] + u * math.cos(a) * .034 * f + v * math.sin(a) * .046 * f))
    for i in range(n):
        for j in range(k): fs.append((i * k + j, ((i + 1) % n) * k + j, ((i + 1) % n) * k + (j + 1) % k, i * k + (j + 1) % k))
    mesh('gamcha', vs, fs, ['scarf', 'scarf2'], {'chest': .75, 'neck': .25}, 1, lambda c, i: 0)
    ball('knot', (.062, -.118, 1.205), (.036, .028, .034), 'scarf', {'chest': 1})
    for a, l in ((.052, .20), (.092, .16)):
        y = -.150
        sf = lambda p, _: {'chest': sm(1.08, 1.2, p.z), 'scarf': 1 - sm(1.08, 1.2, p.z)}
        tube('tail', [((.064, -.130, 1.205), .016, .010), ((a, y, 1.16), .030, .011), ((a + .006, y - .008, 1.205 - l * .6), .037, .010), ((a + .010, y - .008, 1.205 - l), .040, .010)], ['scarf', 'scarf2'], sf, up=Y, seg=8,
             matfn=lambda c, i, l=l: 1 if 1.205 - l + .012 < c.z < 1.205 - l * .72 else 0)

# ---------- join, skin, report ----------
bpy.ops.object.select_all(action='DESELECT')
for o in parts: o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join(); body = bpy.context.object; body.name = 'thief'
HEADB = {'head', 'lids', 'pupils', 'brows', 'mouth'}; gi = {g.index for g in body.vertex_groups if g.name in HEADB}; piv = J['head']; HK = .875
for v in body.data.vertices:
    w = sum(g.weight for g in v.groups if g.group in gi)
    if w > 0 and v.co.z > 1.30: v.co = piv + (v.co - piv) * (1 + (HK - 1) * w)
bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='EDIT')
for b in arm.data.edit_bones:
    if b.name in HEADB - {'head'}: b.head = piv + (b.head - piv) * HK; b.tail = piv + (b.tail - piv) * HK
bpy.ops.object.mode_set(mode='OBJECT'); bpy.context.view_layer.objects.active = body
body.parent = arm; body.modifiers.new('arm', 'ARMATURE').object = arm
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4); bpy.ops.object.vertex_group_normalize_all(lock_active=False)
loose = sum(1 for v in body.data.vertices if not v.groups)
print('TRIS', sum(len(p.vertices) - 2 for p in body.data.polygons), 'VERTS', len(body.data.vertices), 'UNWEIGHTED', loose)
if MODE == 'export':
    kw = dict(export_format='GLB', export_animations=False, export_skins=True, export_yup=True, export_apply=False, use_selection=True, export_influence_nb=4)
    if KIND == 'kurta': bpy.ops.wm.save_as_mainfile(filepath=OUT + '/../art/thief.blend')
    total = sum(len(p.vertices) - 2 for p in body.data.polygons)
    for name, target in (('hi', 14000), ('lo', 2200)):
        bpy.context.view_layer.objects.active = body; d = body.modifiers.new('d', 'DECIMATE'); d.ratio = min(1, target / total); d.use_symmetry = False
        bpy.ops.object.modifier_move_to_index(modifier='d', index=0); bpy.ops.object.modifier_apply(modifier='d'); total = sum(len(p.vertices) - 2 for p in body.data.polygons)
        bpy.ops.object.select_all(action='SELECT'); bpy.ops.export_scene.gltf(filepath=f'{OUT}/people/{KIND}_{name}.glb', **kw); print('LOD', KIND, name, total)
    sys.exit(0)
WANT = ARGS[2].split(',')

# ---------- preview ----------
sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x, sc.render.resolution_y = 640, 900
sc.view_settings.view_transform = 'Standard'
w = sc.world = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.95, .78, .55, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .75
def light(rot, e, c):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'SUN')); l.data.energy = e; l.data.color = c; l.rotation_euler = rot; sc.collection.objects.link(l)
light((.8, .1, -.6), 2.6, (1, .9, .72)); light((1.2, 0, 2.6), 1.5, (.6, .8, 1))
bpy.ops.mesh.primitive_plane_add(size=30); bpy.context.object.data.materials.append(MATS['trim'])
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 70
def shot(name, a, dist=5, z=.92, tz=.92):
    if name not in WANT: return
    cam.location = (math.sin(a) * dist, -math.cos(a) * dist, z); cam.rotation_euler = (V((0, 0, tz)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{OUT}/{name}.png'; bpy.ops.render.render(write_still=True)
def rot(b, x=0, y=0, z=0):
    M = arm.data.bones[b].matrix_local.to_3x3(); D = math.radians
    W = Matrix.Rotation(D(x), 3, 'X') @ Matrix.Rotation(D(z), 3, 'Z') @ Matrix.Rotation(D(y), 3, 'Y')
    pb = arm.pose.bones[b]; pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = (M.inverted() @ W @ M).to_quaternion() @ pb.rotation_quaternion
def bend(b, deg):
    B = arm.data.bones[b]; a = (B.tail_local - B.head_local).cross(-Y).normalized(); M = B.matrix_local.to_3x3()
    pb = arm.pose.bones[b]; pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = (M.inverted() @ Matrix.Rotation(math.radians(deg), 3, a) @ M).to_quaternion()
def finger(n, k, a, b=None, c=None, spread=0):
    """Curl in degrees per joint towards the palm; k 0-3 index..pinky, 4 thumb (a folds across palm)."""
    s = 1 if n == 'L' else -1; b = a if b is None else b; c = b * .7 if c is None else c
    names = [fn(k, j, n) for j in range(3)] if k < 4 else ['tha' + n, 'thb' + n]
    Pm, F = (V((d.x * s, d.y, d.z)) for d in (HP, HF))
    for j, (nm, g) in enumerate(zip(names, (a, b, c))):
        B = arm.data.bones[nm]; d = (B.tail_local - B.head_local).normalized(); M = B.matrix_local.to_3x3()
        ax = d.cross(Pm if k < 4 else (Pm * .8 - F * .9).normalized()).normalized(); W = Matrix.Rotation(math.radians(g), 3, ax)
        if j == 0 and spread: W = Matrix.Rotation(math.radians(spread), 3, d.cross(F).normalized()) @ W
        pb = arm.pose.bones[nm]; pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = (M.inverted() @ W @ M).to_quaternion()
def fist(n, k=1):
    for f in range(4): finger(n, f, 72 * k, 88 * k, 55 * k)
    finger(n, 4, 38 * k, 48 * k)
def scissor(n, close=0): # index + middle extended, rest tucked: the pickpocket's hand
    finger(n, 0, 12, 10, 6, spread=lerp(9, -3, close)); finger(n, 1, 12, 8, 5, spread=lerp(-7, 2, close))
    finger(n, 2, 68, 82, 50); finger(n, 3, 72, 85, 50); finger(n, 4, 42, 40)
def pinch(n):
    finger(n, 0, 40, 38, 18); finger(n, 1, 42, 38, 18, spread=-2); finger(n, 2, 58, 60, 35); finger(n, 3, 62, 66, 40); finger(n, 4, 26, 22)
def clear():
    for b in arm.pose.bones: b.matrix_basis = Matrix.Identity(4)
def pose_run():
    rot('hips', x=14, z=-10); rot('chest', x=6, z=20); rot('head', x=-14, z=-8); rot('lids', x=-28)
    rot('thighL', x=-72); rot('shinL', x=70); rot('footL', x=-10); rot('thighR', x=42); rot('shinR', x=62); rot('footR', x=25)
    rot('armL', y=32, x=48); bend('foreL', 85); rot('armR', y=-32, x=-52); bend('foreR', 95)
    fist('L'); fist('R')
    arm.pose.bones['root'].location = (0, .10, 0)
def pose_steal():
    rot('hips', x=16); rot('chest', x=10, z=-16); rot('head', x=-18, z=48); rot('thighL', x=-34); rot('shinL', x=34); rot('thighR', x=-4); rot('shinR', x=36); rot('footR', x=-14)
    rot('armR', y=-22, x=-52); bend('foreR', 20); scissor('R'); rot('armL', y=26, x=-14); bend('foreL', 95); [finger('L', f, 28 + f * 5) for f in range(4)]; rot('lids', x=10)
shot('front', .45, z=1.2); shot('back', 2.7, z=1.3); shot('face', .3, 2.1, 1.56, 1.52)
pose_run(); shot('run', 1.0, z=1.1); clear(); pose_steal(); shot('steal', .75, z=1.1)

def hand_shot(name, side, off, dist=.62):
    if name not in WANT: return
    bpy.context.view_layer.update()
    c = arm.pose.bones['mida' + side].head.copy(); cam.location = c + V(off).normalized() * dist; cam.data.lens = 60
    cam.rotation_euler = (c - cam.location).to_track_quat('-Z', 'Y').to_euler(); sc.render.filepath = f'{OUT}/{name}.png'; bpy.ops.render.render(write_still=True)
sc.render.resolution_x = sc.render.resolution_y = 640
clear(); hand_shot('hand_back', 'L', (1, -.5, .25)); hand_shot('hand_palm', 'L', (-1, -.45, -.35))
clear(); pose_steal(); hand_shot('hand_scissor', 'R', (-.75, -.7, .45))
clear(); pose_steal(); pinch('R'); hand_shot('hand_pinch', 'R', (-.3, -1, .35))
clear(); fist('L'); hand_shot('hand_fist', 'L', (.7, -1, .1))
