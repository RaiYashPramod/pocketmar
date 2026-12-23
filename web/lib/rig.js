// Live character animation. No clips: every pose is computed from what the body is doing.
// W[bone] = rotation away from rest, relative to parent, expressed in model axes (Y up, +Z forward, left = +X).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BUST, CUFF, floored } from './sim.js';

const { Quaternion: Q, Vector3: V, Matrix4: M4 } = THREE, PI = Math.PI, TAU = PI * 2, RAD = PI / 180;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1), I = new Q();
const FN = ['idx', 'mid', 'rng', 'pky'];

export const REGIONS = ['skin', 'skin_dk', 'kurta', 'trim', 'pants', 'hair', 'white', 'ink', 'scarf', 'scarf2', 'sole', 'mouth', 'nail', 'leather', 'metal'];
export async function loadModel(url) {
  const { scene } = await new GLTFLoader().loadAsync(url);
  scene.updateMatrixWorld(true);
  const meshes = []; scene.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
  const sk = meshes[0].skeleton;
  const geo = mergeGeometries(meshes.map(m => {
    const g = m.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'skinIndex', 'skinWeight'].includes(k)) g.deleteAttribute(k);
    const n = g.attributes.position.count, id = REGIONS.indexOf(m.material.name); if (id < 0) throw new Error('unknown region ' + m.material.name);
    g.setAttribute('aRegion', new THREE.BufferAttribute(new Float32Array(n).fill(id), 1)); return g;
  }));
  const bones = sk.bones.map(b => b.name), R = {}, H = {};
  for (const b of sk.bones) { R[b.name] = b.getWorldQuaternion(new Q()); H[b.name] = b.getWorldPosition(new V()); }
  const parent = Object.fromEntries(sk.bones.map(b => [b.name, bones.includes(b.parent.name) ? b.parent.name : null]));
  const order = []; const visit = n => { order.push(n); bones.filter(b => parent[b] === n).forEach(visit); }; bones.filter(b => !parent[b]).forEach(visit);
  const palm = {};
  for (const s of ['L', 'R']) {
    const d = H['idxa' + s].clone().add(H['pkya' + s]).multiplyScalar(0.5).sub(H['hand' + s]).normalize();
    const p = d.clone().cross(Z).normalize(); if (p.x * (s === 'L' ? 1 : -1) > 0) p.negate();
    const f = p.clone().cross(d).normalize(); if (f.z < 0) f.negate();
    palm[s] = { d, p, f };
  }
  return { geo, bones, R, H, parent, order, palm, L1: H.thighL.distanceTo(H.shinL), L2: H.shinL.distanceTo(H.footL) };
}

class Pose {
  constructor(order) { this.w = Object.fromEntries(order.map(n => [n, new Q()])); this.off = new V(); this.mouth = 1; this.pupil = 0; }
  reset() { for (const n in this.w) this.w[n].identity(); this.off.set(0, 0, 0); this.mouth = 1; this.pupil = 0; return this; }
  copy(p) { for (const n in this.w) this.w[n].copy(p.w[n]); this.off.copy(p.off); this.mouth = p.mouth; this.pupil = p.pupil; return this; }
  mix(p, t, only) { // blend towards p
    if (t <= 0) return this;
    for (const n in this.w) if (!only || only.has(n)) this.w[n].slerp(p.w[n], t);
    if (!only) { this.off.lerp(p.off, t); this.mouth = lerp(this.mouth, p.mouth, t); this.pupil = lerp(this.pupil, p.pupil, t); }
    return this;
  }
}
const _e = new THREE.Euler(), _q = new Q(), _q2 = new Q(), _v = new V(), _v2 = new V(), _v3 = new V();

export class Rig {
  constructor(model, row, out) { // writes 55 skin matrices (3x4) into row `row` of the shared bone texture
    this.m = model; this.row = row; this.out = out; this.pos = new V(); this.scale = 1; this.fat = 1;
    this.p = new Pose(model.order); this.a = new Pose(model.order); this.snap = new Pose(model.order); this.snapT = 0;
    this.D = Object.fromEntries(model.order.map(n => [n, new Q()])); this.P = Object.fromEntries(model.order.map(n => [n, new V()]));
    this.ph = Math.random(); this.k = {}; this.tilt = { x: 0, z: 0, vx: 0, vz: 0 }; this.v = { x: 0, z: 0 }; this.sc = { x: 0, z: 0, vx: 0, vz: 0 };
    this.look = 0; this.t = Math.random() * 50; this.blink = 2; this.yaw = null; this.turnV = 0; this.up = new Set(model.order.filter(n => /^(clav|arm|fore|hand|idx|mid|rng|pky|tha|thb)/.test(n)));
    this.armR = new Set([...this.up].filter(n => n.endsWith('R')));
    this.wallet = { on: false, p: new V(), q: new Q() }; this.bag = { on: false, p: new V(), rx: 0 }; this.cuffs = { on: false, p: [new V(), new V()], q: [new Q(), new Q()] };
  }
  // --- authoring helpers, degrees. For limbs: x+ swings back, x- swings forward ---
  r(p, n, x = 0, y = 0, z = 0) { p.w[n].multiply(_q.setFromEuler(_e.set(x * RAD, y * RAD, z * RAD, 'XYZ'))); }
  arm(p, s, lower, x, elbow, twist = 0) {
    const k = s === 'L' ? 1 : -1;
    p.w['arm' + s].setFromAxisAngle(X, x * RAD).multiply(_q.setFromAxisAngle(Z, -lower * k * RAD)).multiply(_q.setFromAxisAngle(Y, twist * k * RAD));
    const d = _v.copy(this.m.H['hand' + s]).sub(this.m.H['fore' + s]).normalize();
    p.w['fore' + s].setFromAxisAngle(d.cross(Z).normalize(), elbow * RAD);
  }
  finger(p, s, k, a, b = a, c = b * 0.7, spread = 0) {
    const { p: Pm, f: F } = this.m.palm[s];
    const names = k < 4 ? ['a', 'b', 'c'].map(j => FN[k] + j + s) : ['tha' + s, 'thb' + s];
    names.forEach((n, j) => {
      const d = _v.copy(Y).applyQuaternion(this.m.R[n]);
      const to = k < 4 ? _v2.copy(Pm) : _v2.copy(Pm).multiplyScalar(0.8).addScaledVector(F, -0.9);
      p.w[n].setFromAxisAngle(_v3.copy(d).cross(to).normalize(), [a, b, c][j] * RAD);
      if (!j && spread) p.w[n].premultiply(_q.setFromAxisAngle(_v3.copy(d).cross(F).normalize(), spread * RAD));
    });
  }
  hand(p, s, kind, t = 0) {
    if (this.far) return;
    if (kind === 'relax') for (let i = 0; i < 4; i++) this.finger(p, s, i, 16 + i * 4, 22 + i * 4);
    if (kind === 'fist') { for (let i = 0; i < 4; i++) this.finger(p, s, i, 72, 88, 55); this.finger(p, s, 4, 38, 48); }
    if (kind === 'open') { for (let i = 0; i < 4; i++) this.finger(p, s, i, -8, 4, 2, (1.5 - i) * 9); this.finger(p, s, 4, -14, -6); }
    if (kind === 'scissor') { // t: 0 parted, 1 closed on the wallet
      this.finger(p, s, 0, lerp(8, 18, t), lerp(8, 16, t), 6, lerp(10, -3, t)); this.finger(p, s, 1, lerp(8, 16, t), lerp(6, 14, t), 5, lerp(-8, 2, t));
      this.finger(p, s, 2, 68, 82, 50); this.finger(p, s, 3, 72, 85, 50); this.finger(p, s, 4, lerp(18, 34, t), lerp(10, 26, t));
    }
  }
  leg(p, s, z, y, pitch, tilt = 0) { // ankle target relative to hip joint (z forward, y down is negative); pitch+ = heel up
    const { L1, L2 } = this.m, D = Math.min(Math.hypot(z, y), L1 + L2 - 0.002), al = Math.atan2(z, -y);
    const a1 = Math.acos(clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1)), a2 = Math.acos(clamp((L2 * L2 + D * D - L1 * L1) / (2 * L2 * D), -1, 1));
    const thigh = -(al + a1), knee = a1 + a2;
    p.w['thigh' + s].setFromAxisAngle(X, thigh - tilt); p.w['shin' + s].setFromAxisAngle(X, knee);
    p.w['foot' + s].setFromAxisAngle(X, pitch * RAD - thigh - knee);
    p.w['toe' + s].setFromAxisAngle(X, -Math.max(0, pitch) * 0.7 * RAD);
  }
  foot(u, S, duty, lift, heel) { // one foot through a stride: planted part moves exactly with the ground
    let zb, th, y = 0;
    if (u < duty) { const t = u / duty; zb = lerp(S / 2, -S / 2, t); th = t < 0.2 ? lerp(-16, 0, t / 0.2) : heel * ss(0.55, 1, t); }
    else { const t = (u - duty) / (1 - duty), e = t * t * (3 - 2 * t); zb = lerp(-S / 2, S / 2, e); y = lift * Math.sin(PI * Math.pow(t, 0.8)); th = t < 0.35 ? lerp(heel, heel * 1.15, t / 0.35) : lerp(heel * 1.15, -16, ss(0.35, 1, t)); }
    const a = th * RAD; // ankle hangs off the ball (or heel) of the foot
    return th >= 0 ? { z: zb - 0.13 * Math.cos(a) + 0.06 * Math.sin(a) + 0.13, y: 0.03 + 0.06 * Math.cos(a) + 0.13 * Math.sin(a) + y, th } : { z: zb, y: 0.09 + y - a * 0.05, th };
  }
  gait(p, run, cyc) {
    const ph = this.ph, w = run, S = cyc * lerp(0.58, 0.27, w), duty = lerp(0.58, 0.27, w), sn = Math.sin(TAU * ph), c2 = Math.cos(2 * TAU * ph);
    const amp = clamp(cyc / 1.2, 0.4, 1);
    const bob = lerp(-0.022 - 0.016 * c2 * amp, -0.045 + 0.045 * Math.cos(2 * TAU * (ph - 0.36)), w), sway = lerp(0.018, 0.01, w) * Math.cos(TAU * (ph - 0.28));
    const tilt = lerp(3, 13, w), cs = Math.cos(TAU * ph);
    p.off.set(sway, bob, 0);
    p.w.hips.setFromEuler(_e.set(tilt * RAD, -cs * lerp(5, 11, w) * RAD * amp, sway * 2.2, 'YXZ'));
    this.r(p, 'spine', lerp(-1, 3, w), cs * lerp(4, 8, w) * amp); this.r(p, 'chest', lerp(-1, 4, w), cs * lerp(6, 16, w) * amp, -sway * 40);
    this.r(p, 'head', -lerp(1, 15, w) + c2 * lerp(1, 2.5, w), -cs * lerp(4, 11, w) * amp);
    for (const [s, k] of [['L', 0], ['R', 0.5]]) {
      const u = (ph + k) % 1, f = this.foot(u, S, duty, lerp(0.07, 0.3, w), lerp(42, 62, w)), H = this.m.H['thigh' + s].y + bob;
      this.leg(p, s, f.z - lerp(0, 0.05, w), f.y - H, f.th, tilt * RAD);
      const a = Math.cos(TAU * u + 0.25); // arm opposes its own leg
      this.arm(p, s, lerp(33, 26, w), a * lerp(24, 62, w) * amp - lerp(2, 6, w), lerp(16 - a * 12, 92 - a * 18, w));
      this.hand(p, s, w > 0.5 ? 'fist' : 'relax');
    }
  }
  idle(p) {
    const t = this.t, br = Math.sin(t * 1.9), sh = Math.sin(t * 0.45);
    p.off.set(sh * 0.022, -0.012 + br * 0.003, 0); this.r(p, 'hips', 0, sh * 3, sh * 2.4);
    this.r(p, 'spine', br * 0.9, 0, -sh * 2); this.r(p, 'chest', br * 1.4, 0, -sh * 1.5); this.r(p, 'head', -br, Math.sin(t * 0.31) * 9);
    for (const [s, k] of [['L', 1], ['R', -1]]) {
      this.leg(p, s, k * 0.02, 0.09 - this.m.H.thighL.y - p.off.y, 0); p.w['thigh' + s].premultiply(_q.setFromAxisAngle(Z, -sh * 0.03));
      this.arm(p, s, 34, br * 1.2 - 3, 14 + br * 2); this.hand(p, s, 'relax');
    }
  }
  skid(p, amt) { // heels dug in, weight thrown back, arms windmilling
    const w = Math.sin(this.t * 26);
    p.off.set(0, -0.13, -0.04); this.r(p, 'hips', -20, 18); this.r(p, 'chest', 6, 14); this.r(p, 'head', 16, -10);
    this.leg(p, 'L', 0.36, 0.1 - 0.65, -20, -20 * RAD); this.leg(p, 'R', 0.08, 0.13 - 0.65, 14, -20 * RAD);
    this.arm(p, 'L', -20, -70 + w * 24, 30); this.arm(p, 'R', -28, -46 - w * 24, 36); this.hand(p, 'L', 'open'); this.hand(p, 'R', 'open'); p.mouth = 2.4;
  }
  stumble(p, amt) { // chest pitches past the feet, legs scramble to catch up, arms fly
    const t = this.t * 19, w = Math.sin(t); p.off.set(0, -0.07, 0.05); this.r(p, 'hips', 24, w * 12, w * 5); this.r(p, 'chest', 13, -w * 16); this.r(p, 'head', -24, w * 8);
    for (const [s, k] of [['L', 0], ['R', PI]]) { const c = Math.cos(t + k); this.leg(p, s, c * 0.30 + 0.05, 0.1 + Math.max(0, Math.sin(t + k)) * 0.16 - 0.71, c < 0 ? 30 : -8, 24 * RAD); this.arm(p, s, -14 + c * 16, -48 + Math.sin(t + k) * 52, 34); this.hand(p, s, 'open'); }
    p.mouth = 2.4;
  }
  sit(p) {
    const br = Math.sin(this.t * 1.7), H = this.m.H; p.off.set(0, -0.335, -0.56); this.r(p, 'hips', -10); this.r(p, 'chest', 5 + br, 0); this.r(p, 'head', 3, Math.sin(this.t * 0.3) * 24); // well back on the plank, leaning on the backrest
    for (const [s, q] of [['L', 1], ['R', -1]]) { this.leg(p, s, 0.40, 0.09 - 0.445, 0, -10 * RAD); this.reach(p, s, new V(H['thigh' + s].x * 1.2, H.thighL.y - 0.335 + 0.09, -0.56 + 0.26), 1, new V(-q * 0.3, -0.3, 0.9).normalize()); this.hand(p, s, 'relax'); } // hands rest on the thighs
  }
  habit(p, kind) { // what people do while they wait
    const t = this.t;
    if (kind === 1) { this.arm(p, 'R', 24, -34, 98, 20); this.r(p, 'head', 27); this.r(p, 'neck', 9); if (!this.far) { for (let i = 0; i < 4; i++) this.finger(p, 'R', i, 34, 40, 20); this.finger(p, 'R', 4, 20 + Math.max(0, Math.sin(t * 9)) * 16, 20); } p.pupil = 0; } // scrolling a phone
    if (kind === 2) { this.arm(p, 'R', -4, -62, 128); this.r(p, 'head', 3, 8 * Math.sin(t * 0.6), 7); if (!this.far) for (let i = 0; i < 4; i++) this.finger(p, 'R', i, 40, 50, 25); this.arm(p, 'L', 20, -26 + Math.sin(t * 2.6) * 14, 62 + Math.sin(t * 3.3) * 18); p.mouth = 1.4 + Math.max(0, Math.sin(t * 11) * Math.sin(t * 1.3)) * 1.6; } // on a call
    if (kind === 3) { for (const s of ['L', 'R']) this.arm(p, s, 46, 26, -34); this.r(p, 'chest', -4); } // hands behind the back
    if (kind === 4) { this.arm(p, 'R', 2, 16, 74, 62); p.w.hips.multiply(_q.setFromAxisAngle(Z, 0.05)); } // hand on hip
  }
  held(p) { // yanked by the kurta, trying to run on the spot
    const t = this.t * 15; p.off.set(Math.sin(t * 0.7) * 0.03, -0.06, 0.05); this.r(p, 'hips', 20, Math.sin(t) * 9); this.r(p, 'chest', 6, -Math.sin(t) * 14); this.r(p, 'head', -20, Math.sin(t * 0.5) * 22);
    for (const [s, k] of [['L', 0], ['R', PI]]) { this.leg(p, s, Math.cos(t + k) * 0.22 - 0.06, 0.1 + Math.max(0, Math.sin(t + k)) * 0.15 - 0.72, 15, 20 * RAD); this.arm(p, s, 10, -70 + Math.sin(t + k) * 40, 50); this.hand(p, s, 'open'); }
    p.mouth = 3;
  }
  nabbed(p, how, e, fl) { // hands up (or flat on the floor), arms pulled behind the back one at a time, then hauled upright
    const k = how === 'tackle', b = Rig.tmp ||= new Pose(this.m.order), w = Math.sin(this.t * 17) * (1 - ss(0.85, 1.25, e)), bend = k ? 30 * (1 - ss(1.45, BUST, e)) : 38 * ss(0.4, 0.62, e) * (1 - ss(1.2, 1.7, e));
    const back = { R: ss(0.4, 0.62, e), L: ss(0.62, 0.86, e) }, arms = (o, x, el) => { for (const h of ['L', 'R']) { const u = back[h]; this.arm(o, h, lerp(6, 46, u), lerp(x + w * 9, 24, u), lerp(el, -34, u)); this.hand(o, h, u < 0.5 ? 'open' : 'fist'); } };
    p.off.set(w * 0.015, -0.05 - bend * 0.0012, -0.03 - bend * 0.004); this.r(p, 'hips', bend, w * 4); this.r(p, 'chest', bend * 0.3, -w * 8); this.r(p, 'head', -bend * 0.7, w * 14); arms(p, -158, 26);
    for (const s of ['L', 'R']) this.leg(p, s, s === 'L' ? 0.1 : -0.08, 0.09 - this.m.H.thighL.y - p.off.y, 0, bend * RAD);
    p.mouth = 2.6;
    if (fl > 0.01) {
      b.reset(); b.off.set(0, 0.17 - this.m.H.hips.y, 0); this.r(b, 'hips', 87, 0, w * 5); this.r(b, 'chest', -7, w * 5); this.r(b, 'neck', -14); this.r(b, 'head', -16, 52 + w * 10); arms(b, -128, 34);
      for (const [s, q] of [['L', 1], ['R', -1]]) { b.w['shin' + s].setFromAxisAngle(X, (14 + Math.max(0, w * q) * 52) * RAD); b.w['foot' + s].setFromAxisAngle(X, 50 * RAD); } // kicking
      b.mouth = 3; p.mix(b, fl);
      for (const s of ['L', 'R']) p.w['shin' + s].multiply(_q.setFromAxisAngle(X, Math.sin(fl * PI) * 62 * RAD)); // knees come under on the way up
    }
  }
  arresting(p, c, how, e, fl) { // the officer: astride the thief on the floor, or right behind them
    const o = c.arrest.thief, H = this.m.H.thighL.y, b = Rig.tmp ||= new Pose(this.m.order), s = Math.sin(c.yaw), k = Math.cos(c.yaw), work = Math.sin(this.t * 13) * 0.02 * (1 - ss(0.95, 1.15, e));
    p.off.set(0, -0.07, 0); this.r(p, 'hips', 12); this.r(p, 'chest', 8); this.r(p, 'head', 2);
    this.leg(p, 'L', 0.2, 0.1 - H + 0.07, 0, 12 * RAD); this.leg(p, 'R', -0.22, 0.12 - H + 0.07, 16, 12 * RAD);
    if (fl > 0.01) { // kneeling
      b.reset(); b.off.set(0, 0.47 - H, -0.02); this.r(b, 'hips', 26); this.r(b, 'chest', 14); this.r(b, 'head', -6);
      for (const [q, z] of [['L', 1], ['R', -1]]) { this.leg(b, q, -0.3, 0.09 - 0.47, 62, 26 * RAD); b.w['thigh' + q].premultiply(_q.setFromAxisAngle(Z, z * 0.3)); }
      p.mix(b, fl);
    }
    const grab = how === 'tackle' ? 1 : ss(0.32, 0.5, e), y = lerp(lerp(1.28, 0.92, grab), 0.36, fl) + work, f = lerp(-0.13, 0.1, fl); // shoulder first, then the wrists
    for (const h of ['L', 'R']) { const x = h === 'L' ? 0.1 : -0.1; this.reach(p, h, this.toModel(c, o.x + s * f + k * x, y + (h === 'L' ? work : -work), o.z + k * f - s * x), ss(0.04, 0.2, e)); this.hand(p, h, 'fist'); }
    p.mouth = 1.6;
  }
  gesture(p, a, id, e, w) { // 1 point, 2 shrug, 3 taunt (whole body), 4 salute, 5 "oye!" with a wave. w: how far in, 0..1
    const H = this.m.H, hy = H.head.y, beat = Math.sin(e * 15);
    if (id === 1) { this.r(p, 'chest', 6 * w, 12 * w); p.mouth = lerp(p.mouth, 2.4, w); }
    if (id === 2) { this.r(p, 'head', 4 * w, 0, 10 * w); this.r(p, 'chest', -3 * w); p.mouth = lerp(p.mouth, 1.8, w); }
    if (id === 4) { this.r(p, 'chest', -6 * w); this.r(p, 'head', -4 * w); }
    if (id === 5) { this.r(p, 'chest', -5 * w, -8 * w); this.r(p, 'head', -8 * w); p.mouth = lerp(p.mouth, 3.2, w); }
    a.copy(p);
    if (id === 1) { this.arm(a, 'R', 6, -84 - Math.abs(beat) * 6 * (1 - ss(0.15, 0.55, e)), 4); if (!this.far) { for (let i = 1; i < 4; i++) this.finger(a, 'R', i, 72, 88, 55); this.finger(a, 'R', 0, -4, 2, 2); this.finger(a, 'R', 4, 38, 48); } }
    if (id === 2) for (const [h, q] of [['L', 1], ['R', -1]]) { const up = Math.sin(Math.min(1, e * 1.6) * PI) * 0.05; a.w['clav' + h].premultiply(_q.setFromAxisAngle(Z, q * (0.16 + up * 3))); this.reach(a, h, new V(q * 0.46, H.armL.y - 0.2 + up, 0.16), 1, new V(q * 0.85, 0.3, 0.4).normalize(), new V(q * 0.25, -0.9, -0.35)); this.hand(a, h, 'open'); } // palms out, shoulders up
    if (id === 3) {
      const s = Math.sin(e * 13), k = Math.cos(e * 13); a.reset(); a.off.set(s * 0.05, -0.06 - Math.abs(k) * 0.03, 0);
      this.r(a, 'hips', 4, s * 16, s * 9); this.r(a, 'spine', 0, -s * 8, -s * 6); this.r(a, 'chest', -4, -s * 10, -s * 5); this.r(a, 'head', -6, s * 8, s * 8);
      for (const [h, q] of [['L', 1], ['R', -1]]) { this.leg(a, h, q * 0.03, 0.09 - H.thighL.y - a.off.y, Math.max(0, s * q) * 26); this.arm(a, h, 34, -164 + s * q * 20, 34 + k * q * 22); this.hand(a, h, 'open'); }
      a.mouth = 3; p.mix(a, w); return;
    }
    if (id === 4) { this.reach(a, 'R', new V(-0.2, hy + 0.2, 0.07), 1, new V(0.86, 0.5, 0.05).normalize(), new V(-1, -0.25, -0.15)); if (!this.far) { for (let i = 0; i < 4; i++) this.finger(a, 'R', i, 0, 2, 2); this.finger(a, 'R', 4, 20, 20); } } // flat hand to the brow, elbow out
    if (id === 5) { this.arm(a, 'R', 18 + beat * 13, -164, 16 + beat * 10); this.hand(a, 'R', 'open'); this.reach(a, 'L', new V(0.07, hy + 0.03, 0.13), 1); this.hand(a, 'L', 'open'); }
    p.mix(a, w, this.up);
  }
  crouch(p) {
    p.off.set(0, -0.3, -0.05); this.r(p, 'hips', 34); this.r(p, 'chest', 14); this.r(p, 'head', -30);
    for (const s of ['L', 'R']) { this.leg(p, s, s === 'L' ? 0.12 : -0.06, 0.09 - 0.48, 0, 34 * RAD); this.arm(p, s, 26, -58, 26); this.hand(p, s, 'open'); }
  }
  dive(p) { p.off.set(0, -0.1, 0); this.r(p, 'hips', 72); this.r(p, 'head', -42); for (const s of ['L', 'R']) { this.leg(p, s, -0.2, -0.62, 40, 0); this.arm(p, s, 10, -150, 8); this.hand(p, s, 'open'); } p.mouth = 2.6; }
  fk(p, upto) { // world-in-model rotation D and position P for every bone
    const { order, parent, H } = this.m;
    for (const n of order) {
      const q = parent[n];
      if (!q) { this.D[n].copy(p.w[n]); this.P[n].copy(H[n]); continue; }
      this.D[n].multiplyQuaternions(this.D[q], p.w[n]);
      this.P[n].copy(H[n]).sub(H[q]).applyQuaternion(this.D[q]).add(this.P[q]);
      if (n === 'hips') this.P[n].add(p.off);
      if (n === upto) break;
    }
  }
  reach(p, s, target, w, fingersTo, elbow) { // two-bone arm IK to a point in model space; elbow: which way it sticks out, when not down and back
    this.fk(p, 'hand' + s);
    const { H } = this.m, A = 'arm' + s, F = 'fore' + s, N = 'hand' + s, l1 = H[A].distanceTo(H[F]), l2 = H[F].distanceTo(H[N]);
    const S = this.P[A], d = _v.copy(target).sub(S), L = clamp(d.length(), 0.12, l1 + l2 - 0.004); d.normalize();
    const pole = elbow ? _v2.copy(elbow) : _v2.set(s === 'L' ? 0.55 : -0.55, -0.75, -0.3); pole.addScaledVector(d, -pole.dot(d)).normalize();
    const c = clamp((l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), -1, 1);
    const du = new V().copy(d).multiplyScalar(c).addScaledVector(pole, Math.sqrt(1 - c * c)), el = new V().copy(S).addScaledVector(du, l1), df = new V().copy(S).addScaledVector(d, L).sub(el).normalize();
    const solve = (n, par, rest, dir) => { // aim bone along dir, keep parent's twist
      const cur = _v3.copy(rest).applyQuaternion(this.D[par]).normalize(), Dn = new Q().setFromUnitVectors(cur, dir).multiply(this.D[par]);
      const W = this.D[par].clone().invert().multiply(Dn); p.w[n].slerp(W, w); this.D[n].multiplyQuaternions(this.D[par], p.w[n]);
    };
    solve(A, 'clav' + s, new V().copy(H[F]).sub(H[A]).normalize(), du);
    solve(F, A, new V().copy(H[N]).sub(H[F]).normalize(), df);
    if (fingersTo) solve(N, F, this.m.palm[s].d, fingersTo);
  }
  ragPose(p, c) { // copy physics bodies onto bones
    const yi = _q2.setFromAxisAngle(Y, -c.yaw).clone(), D = {}, get = k => { const r = c.rag[k].rotation(); return new Q(r.x, r.y, r.z, r.w).premultiply(yi); };
    for (const k in c.rag) D[k] = get(k);
    const inv = q => q.clone().invert(), W = (n, par, d) => p.w[n].copy(inv(par)).multiply(d);
    p.w.hips.copy(D.pelvis); const sp = D.pelvis.clone().slerp(D.chest, 0.5); W('spine', D.pelvis, sp); W('chest', sp, D.chest);
    const nk = D.chest.clone().slerp(D.head, 0.5); W('neck', D.chest, nk); W('head', nk, D.head);
    for (const s of ['L', 'R']) {
      W('arm' + s, D.chest, D['arm' + s]); W('fore' + s, D['arm' + s], D['fore' + s]); W('thigh' + s, D.pelvis, D['thigh' + s]); W('shin' + s, D['thigh' + s], D['shin' + s]);
      p.w['foot' + s].setFromAxisAngle(X, 0.4); this.hand(p, s, 'open');
    }
    const t = c.rag.pelvis.translation(), v = _v.set(t.x - this.pos.x, t.y, t.z - this.pos.z).applyQuaternion(yi);
    p.off.copy(v).sub(this.m.H.hips); p.mouth = 2.8;
  }
  toModel(c, x, y, z) { const s = Math.sin(c.yaw), k = Math.cos(c.yaw), dx = x - this.pos.x, dz = z - this.pos.z; return new V(dx * k - dz * s, y, dx * s + dz * k); }
  ease(k, to, dt, rate) { return (this.k[k] = lerp(this.k[k] ?? 0, to, 1 - Math.exp(-rate * dt))); }

  update(c, x, z, dt, now, lookYaw, far = false) {
    const p = this.p, a = this.a; dt = Math.min(0.12, Math.max(dt, 1e-4)); this.t += dt;
    if (c.state === 'gone') { this.last = c.state; return; }
    this.pos.set(x, c.rag ? 0 : c.y, z); this.root_yaw = c.yaw; this.far = far;
    if (c.state !== this.last) { if (this.last) { this.snap.copy(p); this.snapT = 1; this.snapRate = c.state === 'down' ? 12 : c.state === 'getup' ? 2.6 : 7; } this.last = c.state; }
    const down = !!c.rag, sp = down ? 0 : Math.hypot(c.vx, c.vz);
    // body springs: acceleration, bumps and turning all lean the torso
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw), ax = (c.vx - this.v.x) / dt, az = (c.vz - this.v.z) / dt; this.v.x = c.vx; this.v.z = c.vz;
    const T = this.tilt; T.vx += (clamp(ax, -30, 30) * k - clamp(az, -30, 30) * s) * dt * 0.10; T.vz += (clamp(ax, -30, 30) * s + clamp(az, -30, 30) * k) * dt * 0.13;
    const j = c.jolt; if (j.x || j.z) { T.vx += (j.x * k - j.z * s) * 0.9; T.vz += (j.x * s + j.z * k) * 0.9; j.x = j.z = 0; }
    for (const [q, vq] of [['x', 'vx'], ['z', 'vz']]) { T[vq] += (-T[q] * 150 - T[vq] * 13) * dt; T[q] = clamp(T[q] + T[vq] * dt, -0.75, 0.75); }
    let dy = this.yaw === null ? 0 : c.yaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.yaw = c.yaw; this.turnV = lerp(this.turnV, dy / dt, 1 - Math.exp(-10 * dt));

    // --- base pose ---
    p.reset(); this.idle(p);
    const run = this.ease('run', ss(2.6, 5, sp), dt, 12), mv = this.ease('mv', ss(0.08, 0.7, sp), dt, 14);
    const cyc = lerp(lerp(0.55, 1.22, clamp(sp / 1.7)), lerp(2.0, 2.75, clamp((sp - 3) / 5)), run);
    if (sp > 0.05) this.ph = (this.ph + sp * dt / cyc) % 1;
    if (mv > 0.01) { a.reset(); this.gait(a, run, cyc); p.mix(a, mv); }
    const sk = this.ease('sk', c.skid > 0 ? 1 : 0, dt, 22); if (sk > 0.02) { a.reset(); this.skid(a); p.mix(a, sk); }
    const ar = c.arrest, ae = ar ? now - ar.at : 9, mine = ar?.thief === c, nab = ar && ae >= 0 && ae < BUST + 0.1 && (mine ? c.state === 'held' || c.state === 'cuffed' : c.state === 'walk' && (ar.thief.state === 'held' || ar.thief.state === 'cuffed'));
    const he = this.ease('he', c.state === 'held' && !nab ? 1 : 0, dt, 14); if (he > 0.02) { a.reset(); this.held(a); p.mix(a, he); }
    const cu = this.ease('cu', c.state === 'cuffed' ? 1 : 0, dt, 10); if (cu > 0.02) { a.copy(p); for (const h of ['L', 'R']) { this.arm(a, h, 46, 24, -34); this.hand(a, h, 'fist'); } this.r(a, 'chest', 6, Math.sin(this.t * 2.3) * 9); this.r(a, 'neck', 10); this.r(a, 'head', 14, Math.sin(this.t * 0.9) * 30); p.mix(a, cu); } // hands behind the back, head down, still pulling a little
    const ja = this.ease('ja', c.state === 'jailed' ? 1 : 0, dt, 5); if (ja > 0.02) { a.copy(p); for (const h of ['L', 'R']) { this.arm(a, h, 14, -76, 34); this.hand(a, h, 'fist'); } this.r(a, 'head', 6, Math.sin(this.t * 0.7) * 20); p.mix(a, ja); } // holding the bars
    const di = this.ease('di', c.dive > 0 ? 1 : 0, dt, 25); if (di > 0.02) { a.reset(); this.dive(a); p.mix(a, di); }
    const na = this.ease('na', nab ? 1 : 0, dt, nab ? 20 : 9); if (nab) { a.reset(); if (mine) this.nabbed(a, ar.how, ae, floored(ar.how, ae)); else this.arresting(a, c, ar.how, ae, floored(ar.how, ae)); p.mix(a, na); }
    if (c.state === 'getup') { a.reset(); this.crouch(a); p.mix(a, ss(0, 0.32, c.t)); }

    const casual = !down && c.state === 'walk' && !c.steal && !c.check && sp < 0.3 && !(c.cross > 0) && c.trip <= 0 && !nab && !c.grip && !c.escort;
    const si = this.ease('si', casual && c.task?.kind === 'sit' ? 1 : 0, dt, 5); if (si > 0.01) { a.reset(); this.sit(a); if (c.idle === 1) this.habit(a, 1); p.mix(a, si); }
    const ha = this.ease('ha', casual && c.idle && c.task?.kind !== 'sit' && c.task?.kind !== 'hold' ? 1 : 0, dt, 5); if (ha > 0.01 && c.idle) { a.copy(p); this.habit(a, c.idle); p.mix(a, ha); }
    this.phone = (ha > 0.6 && (c.idle === 1 || c.idle === 2)) || (si > 0.8 && c.idle === 1);
    const tr = this.ease('tr', c.trip > 0 && !down ? clamp(c.trip / (c.tripT || 1) * 1.8) * 0.95 : 0, dt, 20); if (tr > 0.02) { a.reset(); this.stumble(a); p.mix(a, tr); }
    const cr = this.ease('cr', c.cross > 0 && c.trip <= 0 && !down ? 1 : 0, dt, 10);
    if (cr > 0.02) { a.copy(p); this.arm(a, 'R', 8, -96 + Math.sin(this.t * 13) * 15, 62); this.hand(a, 'R', 'open'); this.r(a, 'chest', 7, 12); a.mouth = 1.6 + Math.abs(Math.sin(this.t * 12)) * 1.6; p.mix(a, cr); } // "Dekh ke chalo!"

    // --- layers ---
    if (!down) {
      const lean = clamp(-this.turnV * sp * 0.018, -0.35, 0.35);
      p.w.hips.premultiply(_q.setFromEuler(_e.set(T.z * 0.45, 0, -T.x * 0.45 + lean, 'XYZ'))); p.w.chest.premultiply(_q.setFromEuler(_e.set(T.z * 0.8, 0, -T.x * 0.8, 'XYZ'))); p.w.head.premultiply(_q.setFromEuler(_e.set(-T.z * 0.6, 0, T.x * 0.6, 'XYZ')));
      // eyes and head: marks glance over the shoulder, thieves watch the mark
      let ly = lookYaw ?? 0;
      if (c.glance) ly = Math.sin(clamp(c.glance.t / 1.1) * PI) * 2.0;
      if (c.steal) ly = Math.sin(this.t * 2.3) * 0.75; // checking left and right while the hand works
      this.look = lerp(this.look, clamp(ly, -2.1, 2.1), 1 - Math.exp(-9 * dt));
      this.r(p, 'chest', 0, this.look * 0.22 / RAD); this.r(p, 'neck', 0, this.look * 0.3 / RAD); this.r(p, 'head', 0, this.look * 0.38 / RAD); p.pupil = clamp(this.look * 0.5, -1, 1);
      // shove
      const st = now - c.shoveT; if (st < 0.42) { const e = st < 0.1 ? st / 0.1 : 1 - ss(0.16, 0.42, st); this.r(p, 'chest', 16 * e); a.copy(p); for (const h of ['L', 'R']) { this.arm(a, h, 22, -88, 14); this.hand(a, h, 'open'); } p.mix(a, e, this.up); }
      const em = c.emote, et = em ? now - em.at : 9; if (et >= 0 && et < 1.25) { this.phone = false; this.gesture(p, a, em.id, et, ss(0, 0.14, et) * (1 - ss(0.95, 1.22, et))); } // picked from the wheel
      const led = c.grip || (c.escort?.state === 'cuffed' ? c.escort : null); if (led) { const w = led, g = this.toModel(c, w.x, 1.12, w.z), l = g.x > 0 ? 'L' : 'R'; g.x *= 0.72; this.reach(p, l, g, 1); this.hand(p, l, 'fist'); } // leading a prisoner by the arm
      // victim clutching a thief
      if (c.task?.kind === 'hold') { const g = this.toModel(c, c.task.who.x, 1.05, c.task.who.z).multiplyScalar(0.86); g.y = 1.02; for (const h of ['L', 'R']) { this.reach(p, h, g.clone().add(_v.set(h === 'L' ? 0.1 : -0.1, 0, 0)), 1); this.hand(p, h, 'fist'); } p.mouth = 3 + Math.sin(this.t * 18); }
    }
    const got = now - c.grabT, dip = this.ease('dip', !down && (c.steal || got < 0.55) ? 1 : 0, dt, 13); this.wallet.on = false;
    if (dip > 0.02 && !down) this.dip(p, c, dip, got);
    this.bag.on = c.bag && !down && c.state !== 'cuffed';
    if (this.bag.on) {
      if (c.kind === 'coolie') { // porters carry it on the turban
        this.arm(p, 'L', -46, -14, 52); this.arm(p, 'R', -46, -14, 52); this.fk(p); this.bag.p.set(0, 0.62, 0).applyQuaternion(this.D.head).add(this.P.head); this.bag.rx = Math.PI / 2;
      } else { // hand grips the handle, arm hangs under the weight
        this.arm(p, 'L', 30, Math.sin(TAU * this.ph) * 10 * mv - 2, 6); if (!far) for (let i = 0; i < 4; i++) this.finger(p, 'L', i, 58, 78, 40);
        this.fk(p); this.bag.p.copy(this.P.midbL); this.bag.rx = Math.sin(TAU * this.ph) * 0.14 * mv;
      }
    }
    if (down) { a.reset(); this.ragPose(a, c); p.copy(a); }
    if (this.snapT > 0) { this.snapT = Math.max(0, this.snapT - dt * this.snapRate); p.mix(this.snap, this.snapT * this.snapT * (3 - 2 * this.snapT)); }

    // --- secondary: scarf swings, blink, lids ---
    const S = this.sc; S.vx += (-S.x * 90 - S.vx * 7 + this.turnV * 2.5) * dt; S.vz += (-S.z * 90 - S.vz * 6 - az * k * 0.5 - ax * s * 0.5 + Math.sin(TAU * 2 * this.ph) * sp * 2.2) * dt; S.x = clamp(S.x + S.vx * dt, -0.8, 0.8); S.z = clamp(S.z + S.vz * dt, -0.9, 0.5);
    this.r(p, 'scarf', S.z / RAD - sp * 1.5, 0, S.x / RAD);
    this.blink -= dt; if (this.blink < 0) this.blink = 1.5 + Math.random() * 3.5;
    const wide = down || c.trip > 0 || c.state === 'held' || c.skid > 0 || c.glance || c.heat > 0;
    this.lid = lerp(this.lid ?? 0, this.blink < 0.11 ? 62 : wide ? -34 : c.steal ? 16 : 0, 1 - Math.exp(-28 * dt));
    this.r(p, 'lids', this.lid); this.r(p, 'brows', wide ? -9 : 0);
    this.apply(p);
    this.cuffs.on = c.state === 'cuffed' || (nab && mine && ae > BUST - CUFF);
    if (this.cuffs.on) ['L', 'R'].forEach((h, i) => { const d = _v.copy(this.m.H['hand' + h]).sub(this.m.H['fore' + h]).normalize(); this.cuffs.q[i].setFromUnitVectors(Z, d).premultiply(this.D['fore' + h]); this.cuffs.p[i].copy(d.applyQuaternion(this.D['fore' + h])).multiplyScalar(-0.015).add(this.P['hand' + h]); });
  }
  dip(p, c, w, got) { // the pickpocket move, aimed at the real back pocket
    const m = c.steal?.o; let t = 0;
    if (m) { this.pocket = { m }; }
    const o = this.pocket?.m; if (!o) return;
    const sy = Math.sin(o.yaw), cy = Math.cos(o.yaw), side = -0.1;
    const pk = this.toModel(c, o.x + cy * side - sy * 0.15, 0.80, o.z - sy * side - cy * 0.15);
    const pr = c.steal ? c.steal.prog : 1; let out, close;
    if (got < 0.55) { t = got / 0.55; out = ss(0, 0.45, t); close = 1; }
    else { out = 1 - ss(0.05, 0.4, pr) + (pr > 0.4 ? Math.sin(this.t * 22) * 0.04 : 0); close = ss(0.7, 0.95, pr); } // slides in, feels about, closes
    p.off.z += 0.07 * w; p.off.y -= 0.03 * w; this.r(p, 'hips', 13 * w); this.r(p, 'chest', 9 * w, 20 * w); this.r(p, 'head', -16 * w);
    for (const h of ['L', 'R']) p.w['thigh' + h].premultiply(_q.setFromAxisAngle(X, -19 * w * RAD));
    this.fk(p, 'handR'); const from = _v.copy(this.P.armR).sub(pk).setY(0).normalize().clone();
    const goal = pk.clone().addScaledVector(from, 0.11 + out * 0.15); goal.y += 0.07 + out * 0.05;
    if (got < 0.55 && t > 0.45) { this.fk(p, 'chest'); goal.lerp(_v.copy(this.P.hips).add(_v2.set(-0.2, 0.1, 0.1)), ss(0.45, 0.95, t)); } // tuck it away
    this.reach(p, 'R', goal, w, new V().copy(from).negate().setY(-0.75).normalize());
    this.a.copy(p); this.hand(this.a, 'R', 'scissor', close); p.mix(this.a, w, this.armR);
    if (got < 0.5 || close > 0.6) {
      this.fk(p); const tip = _v.copy(this.P.idxcR).add(this.P.midcR).multiplyScalar(0.5), d = this.m.palm.R.d.clone().applyQuaternion(this.D.midbR);
      this.wallet.on = got < 0.5; this.wallet.p.copy(tip).addScaledVector(d, 0.05); this.wallet.q.copy(this.D.handR);
    }
  }
  apply(p) {
    this.fk(p); const { bones, H } = this.m, o = this.out; let k = this.row * bones.length * 12;
    const cy = Math.cos(this.root_yaw), sy = Math.sin(this.root_yaw), h = this.scale, f = this.scale * this.fat, px = this.pos.x, py = this.pos.y, pz = this.pos.z;
    this.P.pupils.add(_v.set(p.pupil * 0.015, 0, 0).applyQuaternion(this.D.head));
    const open = clamp((p.mouth - 1) / 1.5), mx = lerp(1, 0.72, open), my = lerp(1, p.mouth, open);
    for (const n of bones) {
      const { x, y, z, w } = this.D[n], P = this.P[n], c = H[n];
      let a = 1 - 2 * (y * y + z * z), b = 2 * (x * y - z * w), d = 2 * (x * z + y * w), e = 2 * (x * y + z * w), g = 1 - 2 * (x * x + z * z), i = 2 * (y * z - x * w), l = 2 * (x * z - y * w), m = 2 * (y * z + x * w), q = 1 - 2 * (x * x + y * y);
      if (n === 'mouth') { a *= mx; e *= mx; l *= mx; b *= my; g *= my; m *= my; }
      const tx = P.x - (a * c.x + b * c.y + d * c.z), ty = P.y - (e * c.x + g * c.y + i * c.z), tz = P.z - (l * c.x + m * c.y + q * c.z);
      // body scale, then heading, then place in the station
      o[k] = f * (cy * a + sy * l); o[k + 1] = f * (cy * b + sy * m); o[k + 2] = f * (cy * d + sy * q); o[k + 3] = f * (cy * tx + sy * tz) + px;
      o[k + 4] = h * e; o[k + 5] = h * g; o[k + 6] = h * i; o[k + 7] = h * ty + py;
      o[k + 8] = f * (cy * l - sy * a); o[k + 9] = f * (cy * m - sy * b); o[k + 10] = f * (cy * q - sy * d); o[k + 11] = f * (cy * tz - sy * tx) + pz; k += 12;
    }
  }
}
