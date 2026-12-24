// Game simulation. Fixed 60 Hz step, no rendering code, runs in Node too (see test/).
// Players, bots and NPCs all move through the same `move()`; bots drive the same `input` a human does.
import RAPIER from '@dimforge/rapier3d-compat';
import {
  W, TRACKS, TRACK_HALF, TRAIN, CELL, GATES, GATE_HALF, SPOT, obstacles, blocked, cellOf, cx, cz,
  nearestFree, flowField, descend, walkLine, segHitsBox, byType, BR, onStair, heightAt,
} from './world.js';

import { SERVICES } from './services.js';
import { createRagdoll, removeRagdoll } from './ragdoll.js';

export const DT = 1 / 60;
// Live-tunable feel values: [value, min, max]
export const TUNE = {
  walkSpeed: [1.7, 1, 3], thiefSprint: [7.4, 4, 12], policeSprint: [6.8, 4, 12],
  thiefStamina: [5, 1, 15], policeStamina: [8, 1, 15],
  accel: [13, 3, 40], sprintGrip: [6, 1, 30],
  staggerSpeed: [2.4, 1, 8], peopleToFall: [3, 1, 8], hitWindow: [1.5, 0.3, 4], stumbleTime: [0.55, 0.1, 1.5], knockForce: [1, 0.2, 3], knockLift: [3.6, 0, 10],
  bumpSlowdown: [0.74, 0.2, 1], escortSpeed: [4.2, 1.5, 7],
  skidBrake: [17, 5, 40], skidTime: [0.3, 0.05, 0.8],
  diveSpeed: [10, 5, 18], gravity: [18, 4, 40],
  secondsPerItem: [1.0, 0.3, 3], glanceWarning: [0.55, 0.15, 1.5],
};
const T = k => TUNE[k][0];
const ITEMS = [['Wallet', 500], ['Phone', 1200], ['Gold chain', 2500], ['Tiffin', 150], ['Watch', 800], ['Coin purse', 250]];
const SKIN = [0x8d5a3a, 0xa86f47, 0xc08a5c, 0x74472c];
const TOPS = [0xe4572e, 0xf3a712, 0x29a19c, 0xf6f0e0, 0xb5446e, 0x5b8e3e, 0x3d6fb6, 0xe8c547, 0xd98cb3, 0xffffff, 0x8a5fbf];
const LEGS = [0x34405a, 0x5b4636, 0xe9e2cf, 0x2b2b33, 0x7a6a55];
const BAGS = [0xa33b2a, 0x2c5d8f, 0x3f6b3a, 0x6b4a2c, 0xc9862b];
const HAIR = [0x1d1512, 0x1d1512, 0x3a2a20, 0x9a9a9a, 0xe07a1f, 0xc2304a];
const G = { WORLD: 1, PROP: 2, CHAR: 4, RAG: 8 };
const groups = (m, f) => ((m << 16) | f) >>> 0;
const WALK_G = groups(G.CHAR, G.PROP), RAG_G = groups(G.RAG, G.WORLD | G.PROP);
const R = 0.34, HALF = 0.82; // body radius, body centre height

// Police powers. CCTV: rough circles around thieves carrying loot, never who it is. Whistle: passengers freeze, and a
// thief with loot who is still moving after GRACE gets marked; one who freezes too stays hidden.
export const CCTV = { cd: 28, time: 8, every: 2, r: 7, off: 5 }, WHISTLE = { cd: 20, r: 12, grace: 0.9, time: 2.8, heat: 10 };
// Floor scan: prints of thieves with loot, except the last LATE seconds. Gates: shared by all police, trains stay open.
// Getting within NEAR metres of a thief while a scan runs lights them up once, for LIT seconds.
export const SCAN = { cd: 30, r: 15, time: 12, keep: 14, late: 2, step: 0.6, max: 160, near: 6, lit: 1.2 }, LOCK = { cd: 50, time: 10 };
// An arrest: BUST seconds of standing caught, then the officer walks the thief to the cell. It counts once they are locked up.
export const JAIL = { time: 25, crowd: 15, reach: 2.4, break: 5, key: 0.6, reward: 500, walk: 45 }, BUST = 1.9, CUFF = 0.95; // CUFF: seconds left when the handcuffs click
// How far down an arrested thief is, e seconds in: a tackle puts them on the floor, then the officer hauls them up.
export const floored = (how, e) => { const k = x => (x = Math.max(0, Math.min(1, x))) * x * (3 - 2 * x); return how === 'tackle' ? k(e / 0.2) * (1 - k((e - 1.15) / 0.55)) : 0; };
// Gestures (input.emote is 1..5). ACCUSE: a thief points at a passenger. BRIBE: a cuffed thief offers half the loot, once per arrest.
export const EMOTES = ['point', 'shrug', 'taunt', 'salute', 'wave'], ACCUSE = { cd: 40, r: 4.5, time: 8, heat: 0 }, BRIBE = { time: 5, grace: 2 }, BLEND = 3;
// A thief who sits on a bench or stands about like a passenger (C) is forgotten BLEND times faster.
export const blending = c => c.role === 'thief' && c.state === 'walk' && !c.steal && !(c.speed > 0.3) && (c.task?.kind === 'sit' || c.idle > 0);
// Slipping out of an officer's grip: now and then a ring shows up with a needle running round it; Space while the needle is on the yellow arc is a shove.
// Enough shoves and the officer goes down. How many depends on how far the police station is when you are caught: about RING.share of the walk if you
// never miss, never fewer than RING.min, so close to the station there is no time. Where the arc is, how wide (w), how fast and which way the needle
// goes (sp) and how long until the next ring (gap) are different every time. A miss costs RING.miss shoves. Angles in degrees, 0 at the top, clockwise.
export const RING = { per: 3.2, share: 0.75, min: 3, max: 12, w: [32, 48], sp: [240, 360], gap: [1.2, 3.4], first: 0.8, miss: 2, lag: 80 };
export const needle = (g, time) => (((time - g.t0) * g.sp) % 360 + 360) % 360;
const apart = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
export const newInput = () => ({ mx: 0, mz: 0, sprint: false, act: false, use: false, dive: false, k1: false, k2: false, k3: false, k4: false, tap: false, emote: 0, ring: null }); // ring: where the player saw the needle when they pressed

export async function createSim(opts = {}) {
  await RAPIER.init();
  return new Sim(opts);
}

export class Sim {
  constructor({ npcs = 220, thieves = 6, police = 4, extra = [0, 0], seed = 7, role = 'thief', roundTime = 360, lab = false } = {}) {
    if (lab) { npcs = 14; thieves = police = 0; roundTime = 1e6; }
    this.lab = lab;
    this.s = seed; this.time = 0; this.left = roundTime; this.over = false;
    this.events = []; this.chars = []; this.props = []; this.loose = []; this.commotions = []; this.whistles = []; this.gatesShut = this.gatesReady = 0;
    this.stats = { escaped: 0, recovered: 0, arrests: 0, knocks: 0, cries: 0, resolved: 0 };
    this.world = new RAPIER.World({ x: 0, y: -T('gravity'), z: 0 });
    this.world.timestep = DT; this.world.numSolverIterations = 6;
    this.hash = new Map();
    this.P = { gate: byType('gate'), ticket: byType('ticket'), stall: byType('stall'), wait: byType('wait'), seat: byType('seat'), door: byType('door'), cell: byType('cell') };
    this.buildStatic();
    this.trains = TRACKS.map((x, k) => ({
      x, k, state: 'away', t: 6 + k * 19, off: 90,
      box: { x0: x - 1.6, x1: x + 1.6, z0: TRAIN.z0, z1: TRAIN.z1 },
      body: this.trainBody(x), svc: k, late: [0, 0, 10, 0][k],
    }));
    this.nextSvc = 4;
    for (let i = 0; i < npcs; i++) this.spawn('npc');
    this.player = role ? this.spawn(role, true) : null;
    for (let i = role === 'thief' ? 1 : 0; i < thieves; i++) this.spawn('thief');
    for (let i = role === 'police' ? 1 : 0; i < police; i++) this.spawn('police');
    // spare places for matches with more humans than bots; empty until someone joins
    ['thief', 'police'].forEach((r, k) => { for (let i = 0; i < extra[k]; i++) this.bench(Object.assign(this.spawn(r), { extra: true })); });
    this.cow = this.spawn('cow');
    for (const c of this.chars) if (!c.player && !c.extra) this.scatter(c);
    if (lab) for (const c of this.chars) { if (c.player) this.place(c, 0, 37); else if (c.role === 'npc') this.place(c, this.rnd(-11, 11), this.rnd(26, 35)); }
    this.buildProps();
  }
  rnd(a = 1, b) { // seeded, so tests repeat
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return b === undefined ? r * a : a + r * (b - a);
  }
  pick(a) { return a[Math.floor(this.rnd(a.length))]; }
  get clock() { return 17 * 60 + 40 + this.time / 6; } // station clock, minutes: 1 s of play = 10 s
  announce(kind, svc, plat, text) { this.events.push({ type: 'announce', kind, svc, plat, text, x: 0, y: 0, z: 0 }); }
  note(c, text, tone) { if (c.player) this.events.push({ type: 'note', id: c.id, x: c.x, y: 0, z: c.z, text, tone }); } // for this player only
  emit(type, c, text, v = 1) { this.events.push({ type, x: c.x, y: c.y ?? 0, z: c.z, text, v, id: c.id }); }

  // ---------- seats: humans take over bots and hand them back ----------
  bench(c) { this.leave(c); c.t = Infinity; }
  seat(role) {
    const free = this.chars.filter(c => c.role === role && !c.player);
    const c = free.find(c => !c.extra && (c.state === 'walk' || c.state === 'gone')) || free.find(c => c.extra) || null;
    if (!c) return null;
    Object.assign(c, { player: true, input: newInput(), trust: 100, arrests: 0, bribes: 0, resolved: 0, banked: 0, cd: role === 'police' ? { gates: this.gatesReady } : {}, result: null, winded: false, useLabel: null, cctv: null, prints: null, trail: [], whistled: 0 });
    this.enter(c, this.pick(this.P.gate)); c.yaw = Math.PI; c.idle = 0;
    return c;
  }
  unseat(c) {
    c.player = false; c.input = newInput(); c.brain = { t: 3 }; c.bust = null; if (c.escort) this.unhand(c.escort); if (c.captor) { c.captor.escort = null; c.captor = null; if (c.state === 'cuffed') c.state = 'walk'; }
    if (c.extra) { if (c.state === 'down') this.standUp(c); if (c.heldBy) this.release(c); c.steal = c.check = null; this.bench(c); }
  }
  counts() { const n = r => this.chars.filter(c => c.role === r && c.state !== 'gone').length; return { thief: n('thief'), police: n('police') }; }
  marks(me) { return me.role === 'police' ? this.chars.filter(c => ((c.role === 'thief' && c.heat > 0) || c.accused > this.time) && this.sees(me, c, 26)) : []; } // an accused passenger looks exactly like a wanted thief

  // ---------- physics world ----------
  buildStatic() {
    const box = (x, y, z, hx, hy, hz) => this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(0.8).setCollisionGroups(groups(G.WORLD, G.PROP | G.RAG)));
    box(0, -0.5, 22, 48, 0.5, 24);                                   // concourse
    const edges = [W.x0, ...TRACKS.flatMap(t => [t - TRACK_HALF, t + TRACK_HALF]), W.x1];
    for (let i = 0; i < edges.length; i += 2) box((edges[i] + edges[i + 1]) / 2, -0.5, -37, (edges[i + 1] - edges[i]) / 2, 0.5, 35);
    box(0, -1.6, -37, 48, 0.5, 35);                                  // track bed
    box(W.x0 - 0.5, 3, -14, 0.5, 6, 60); box(W.x1 + 0.5, 3, -14, 0.5, 6, 60);
    box(0, 3, W.z0 - 0.5, 50, 6, 0.5); box(0, 3, W.z1 + 0.5, 50, 6, 0.5);
    const B = BR, rise = Math.atan2(B.y, B.foot - B.z1), len = Math.hypot(B.y, B.foot - B.z1);
    box(0, B.y - 0.2, (B.z0 + B.z1) / 2, B.x, 0.2, (B.z1 - B.z0) / 2);
    box(0, B.y + 0.8, B.z0 - 0.1, B.x, 0.9, 0.1);
    const ends = [-B.x, ...B.stairs.flatMap(s => [s - B.half, s + B.half]), B.x];
    for (let i = 0; i < ends.length; i += 2) if (ends[i + 1] - ends[i] > 0.2) box((ends[i] + ends[i + 1]) / 2, B.y + 0.8, B.z1 + 0.1, (ends[i + 1] - ends[i]) / 2, 0.9, 0.1);
    for (const s of B.stairs) for (const [dx, up, hw, hh] of [[0, -0.15, B.half, 0.15], [-B.half - 0.08, 0.5, 0.08, 0.7], [B.half + 0.08, 0.5, 0.08, 0.7]])
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(hw, hh, len / 2).setTranslation(s + dx, B.y / 2 + up, (B.foot + B.z1) / 2)
        .setRotation({ x: Math.sin(rise / 2), y: 0, z: 0, w: Math.cos(rise / 2) }).setFriction(0.9).setCollisionGroups(groups(G.WORLD, G.PROP | G.RAG)));
    for (const o of obstacles) if (o.h) box(o.x, o.h / 2, o.z, o.w / 2, o.h / 2, o.d / 2);
  }
  trainBody(x) {
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 1.2, -38 - 90));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(1.6, 2, 32).setCollisionGroups(groups(G.WORLD, G.PROP | G.RAG)), b);
    return b;
  }
  addProp(kind, x, y, z, size, color, extra = {}) {
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.3).setAngularDamping(0.6));
    const cd = kind === 'ball' ? RAPIER.ColliderDesc.ball(size[0]) : RAPIER.ColliderDesc.cuboid(size[0], size[1], size[2]);
    this.world.createCollider(cd.setDensity(0.6).setRestitution(kind === 'ball' ? 0.5 : 0.25).setFriction(0.7)
      .setCollisionGroups(groups(G.PROP, G.WORLD | G.PROP | G.CHAR | G.RAG)), b);
    const p = { kind, body: b, size, color, dead: false, ...extra };
    this.props.push(p);
    return p;
  }
  killProp(p) { if (!p.dead) { p.dead = true; this.world.removeRigidBody(p.body); this.props.splice(this.props.indexOf(p), 1); } }
  buildProps() {
    const stacks = [[-10, 24], [11, 26], [-28, 20], [24, 18], [-6, 8], [7, 6], [34, 14], [-20, -6], [4, -18], [20, -20], [-28, -48], [28, -50], [-42, -16], [43, -30]];
    for (const [x, z] of stacks) for (let l = 0; l < 4; l++) for (let i = 0; i < 4 - l; i++)
      this.addProp('box', x + (i - (3 - l) / 2) * 0.8, 0.24 + l * 0.46, z + this.rnd(-0.06, 0.06), [0.36, 0.22, 0.25], this.pick(BAGS));
    for (const p of this.P.stall) for (let i = 0; i < 3; i++) this.addProp('ball', p.x - 2 + i * 0.6, 0.35, p.z - 0.4, [0.3], 0xc0673a);
    for (let i = 0; i < 9; i++) { // unattended luggage, worth stealing
      const p = this.pick(this.P.wait);
      this.dropBag(p.x + this.rnd(-2, 2), p.z + this.rnd(-2, 2), this.pick(BAGS), 1500);
    }
  }
  dropBag(x, z, color, value, owner = null, v = null, y = 0) {
    const p = this.addProp('box', x, y + 0.7, z, [0.32, 0.26, 0.15], color, { bag: true, value, owner });
    if (v) p.body.setLinvel({ x: v.x + this.rnd(-2, 2), y: 4, z: v.z + this.rnd(-2, 2) }, true);
    return p;
  }

  // ---------- characters ----------
  spawn(role, player = false) {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, HALF, 0).setAngularDamping(0.8));
    const r = role === 'cow' ? 0.75 : R;
    const col = this.world.createCollider(RAPIER.ColliderDesc.capsule(HALF - R, r).setDensity(1.2).setRestitution(0.45).setFriction(0.6).setCollisionGroups(WALK_G), body);
    const c = {
      id: this.chars.length, role, player, body, col, r, x: 0, y: 0, z: 0, px: 0, pz: 0, vx: 0, vz: 0, yaw: 0, q: null, lv: 0, hop: 0,
      state: 'walk', t: 0, input: newInput(), speed: 0, stamina: 1, loot: 0, heat: 0, trust: 100,
      cd: {}, task: null, brain: { t: 0 }, look: null, lookV: 0, reach: 0, lane: this.rnd(-1, 1), ignore: 0,
    };
    this.chars.push(c);
    this.enter(c, this.pick(this.P.gate));
    return c;
  }
  dress(c) {
    const r = this.rnd(); // thieves draw from the same wardrobe as everyone else
    c.kind = c.role === 'police' ? 'police' : r < 0.2 ? 'sari' : r < 0.38 ? 'salwar' : r < 0.6 ? 'shirt' : r < 0.79 ? 'young' : r < 0.88 ? 'kurta' : r < 0.95 ? 'elder' : 'coolie';
    c.idle = this.rnd() < 0.55 ? 1 + Math.floor(this.rnd(4)) : 0; c.female = c.kind === 'sari' || c.kind === 'salwar'; c.sit = null;
    c.look = {
      seed: this.rnd(), skin: this.pick(SKIN), top: this.pick(TOPS), legs: this.pick(LEGS), hair: this.pick(HAIR.slice(0, c.female ? 4 : 6)),
      bagColor: this.pick(BAGS), fat: this.rnd(0.88, 1.25), tall: this.rnd(0.9, 1.1),
    };
    if (c.role === 'police') { Object.assign(c.look, { top: 0xb8925a, legs: 0x8d6b3c, hair: 0x6e2f22, fat: this.rnd(1, 1.3) }); c.female = false; }
    c.lookV++;
  }
  enter(c, p) {
    this.dress(c);
    Object.assign(c, {
      state: 'walk', t: 0, vx: 0, vz: 0, q: null, hits: [], trip: 0, cross: 0, loot: 0, heat: 0, task: null, steal: null, check: null, heldBy: null, bagValue: 0,
      pace: this.rnd(1.25, 2), bag: c.role === 'npc' && this.rnd() < 0.4, bagId: null, stamina: 1,
      purse: Array.from({ length: 1 + Math.floor(this.rnd(3)) }, () => this.pick(ITEMS)), glance: null, brain: { t: this.rnd(3, 12) }, bust: null, captor: null, escort: null, key: false, breaking: 0, lit: null,
      skid: 0, press: 0, shoveT: -9, jolt: { x: 0, z: 0 }, grabT: -9, accused: 0, protest: 0, ring: null, emote: null, emoteT: 0, root: 0, offer: null, bribed: false, safe: 0,
    });
    this.place(c, p.x + this.rnd(-p.r, p.r), p.z + this.rnd(-p.r, p.r * 0.2));
  }
  place(c, x, z, lv = 0) {
    const f = nearestFree(x, z, lv); c.lv = lv;
    c.x = c.px = f.x; c.z = c.pz = f.z;
    c.y = heightAt(c.z, lv); c.hop = 0;
    c.body.setTranslation({ x: c.x, y: HALF + c.y, z: c.z }, true);
  }
  scatter(c) {
    let x, z;
    do { x = this.rnd(W.x0 + 2, W.x1 - 2); z = this.rnd(-60, 40); } while (blocked[cellOf(x, z)]);
    this.place(c, x, z);
  }
  knock(c, vx, vz, { lift = T('knockLift'), time = 1.7, feet = 0, by = null } = {}) {
    if (c.bust) return false;
    if (c.role === 'cow' || c.state === 'down' || c.state === 'gone') return false;
    if (c.heldBy) this.release(c);
    c.state = 'down'; c.t = time; c.steal = c.check = null; c.dive = 0; c.hit = 0.7; c.by = by;
    const f = T('knockForce'), sp = Math.hypot(vx, vz);
    c.body.setEnabled(false);
    // hit high -> topple the way you were pushed; slip -> feet fly out first
    const tumble = feet ? -1.1 : 0.9, r = () => this.rnd(-1.5, 1.5);
    c.rag = createRagdoll(this.world, c.x, c.y + 0.03, c.z, c.yaw, { x: vx * f, y: lift * (0.8 + this.rnd(0.4)), z: vz * f },
      { x: vz * tumble * f + r(), y: this.rnd(-3, 3), z: -vx * tumble * f + r() }, feet, RAG_G);
    c.speed = sp;
    if (c.bag) {
      this.dropBag(c.x, c.z, c.look.bagColor, c.bagValue || 1200, c.role === 'npc' ? c.id : null, { x: vx, z: vz }, c.y);
      c.bag = false; c.loot = Math.max(0, c.loot - (c.bagValue || 0)); c.bagValue = 0;
    }
    if (c.role === 'npc' && c.purse.length && this.rnd() < 0.35) {
      const it = c.purse.pop();
      this.loose.push({ x: c.x + this.rnd(-1, 1), z: c.z + this.rnd(-1, 1), name: it[0], val: it[1], t: 15, y: c.y });
    }
    this.stats.knocks++;
    this.emit('knock', c, this.pick(['DHADAAM!', 'DHISHOOM!', 'DHAP!', 'AIYO!']), Math.hypot(vx, vz) / 7);
    const near = this.commotions.find(m => Math.hypot(m.x - c.x, m.z - c.z) < 7);
    if (near) near.heat++; else this.recentFalls = (this.recentFalls || []).filter(f => this.time - f.t < 4).concat({ x: c.x, z: c.z, t: this.time });
    if (!near && this.recentFalls.filter(f => Math.hypot(f.x - c.x, f.z - c.z) < 7).length >= 4) this.commotion(c.x, c.z, 'Pile-up', c.lv);
    return true;
  }
  standUp(c) {
    removeRagdoll(this.world, c.rag); c.rag = null; c.body.setEnabled(true);
    this.place(c, c.x, c.z, c.y > 1.2 && c.z < BR.foot && (c.z < BR.z1 || onStair(c.x) !== undefined) ? 1 : 0);
    c.vx = c.vz = 0; c.q = null; c.state = 'getup'; c.t = 0.6; c.ignore = 0.9; c.skid = 0;
    if (c.role === 'npc') { // reclaim own bag if it is still lying around
      const p = this.props.find(p => p.owner === c.id);
      if (p) { const q = p.body.translation(); if (Math.hypot(q.x - c.x, q.z - c.z) < 7) { this.killProp(p); c.bag = true; } }
    }
  }
  near(c, rad, out) { return this.neighbours(c.x, c.z, rad, out, c.lv); }
  neighbours(x, z, rad, out = [], lv = 0) {
    out.length = 0;
    const s = 2, i0 = Math.floor((x - rad) / s), i1 = Math.floor((x + rad) / s), j0 = Math.floor((z - rad) / s), j1 = Math.floor((z + rad) / s);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const b = this.hash.get(i * 1000 + j + lv * 1e6);
      if (b) for (const c of b) if ((c.x - x) ** 2 + (c.z - z) ** 2 < rad * rad) out.push(c);
    }
    return out;
  }
  sees(a, b, range = 22) {
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d > range || b.state === 'gone' || Math.abs(a.y - b.y) > 2.5) return false;
    if (d > 3 && (dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw)) / d < -0.2) return false;
    for (const o of obstacles) if (o.h && segHitsBox(a.x, a.z, b.x, b.z, o) >= 0) return false;
    for (const t of this.trains) if (t.off < 40 && segHitsBox(a.x, a.z, b.x, b.z, t.box) >= 0) return false;
    return true;
  }

  // ---------- steering ----------
  navTo(c, goal) { // unit vector towards goal: straight if clear, otherwise down the goal's flow field
    if (!(c.navT > this.time)) {
      c.navT = this.time + 0.3 + this.rnd(0.2);
      const direct = Math.hypot(goal.x - c.x, goal.z - c.z) < 25 && (goal.lv || 0) === c.lv && walkLine(c.x, c.z, goal.x, goal.z, c.lv);
      if (direct || !goal.field) c.nav = { x: goal.x, z: goal.z, end: true };
      else {
        const n = descend(goal.field, cellOf(c.x, c.z, c.lv), 5);
        c.nav = { x: cx(n) + c.lane * 0.4, z: cz(n) + c.lane * 0.4 };
      }
    }
    const dx = c.nav.x - c.x, dz = c.nav.z - c.z, d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  }
  chase(c, target) { // dynamic field, refreshed twice a second
    const b = c.brain;
    if (!b.goal || !(b.fieldT > this.time)) {
      b.fieldT = this.time + 0.5;
      const lead = Math.min(0.6, Math.hypot(target.x - c.x, target.z - c.z) / 12);
      const x = target.x + (target.vx || 0) * lead, z = target.z + (target.vz || 0) * lead;
      const lv = target.lv || 0, clear = lv === c.lv && walkLine(c.x, c.z, x, z, lv);
      b.goal = { x, z, lv, field: clear ? null : (b.buf = flowField(x, z, lv, b.buf)) };
      c.navT = 0;
    }
    return this.navTo(c, b.goal);
  }
  avoid(c, dx, dz) { // sidestep people ahead, keep left like Indian foot traffic
    let ax = 0, az = 0;
    for (const o of this.near(c, 1.5, this.nb ||= [])) {
      if (o === c || o.state !== 'walk') continue;
      const ox = o.x - c.x, oz = o.z - c.z, d = Math.hypot(ox, oz) || 0.01, w = (1.5 - d) / 1.5;
      ax -= ox / d * w * 0.8; az -= oz / d * w * 0.8;
      if ((ox * dx + oz * dz) / d > 0.5 && o.vx * dx + o.vz * dz < c.speed) { ax += dz * w * 1.1; az -= dx * w * 1.1; }
    }
    const x = dx + ax, z = dz + az, l = Math.hypot(x, z);
    return l > 1 ? [x / l, z / l] : [x, z];
  }
  move(c, dx, dz, speed) {
    const cs = Math.hypot(c.vx, c.vz);
    if (c.role !== 'npc' && c.role !== 'cow') {
      // reversing or cutting hard at speed: plant feet and slide, then push off
      if (c.skid <= 0 && cs > 4.3 && (dx || dz) && (c.vx * dx + c.vz * dz) / cs < 0.1) { c.skid = T('skidTime'); this.emit('skid', c); }
      if (c.skid > 0) {
        c.skid -= DT;
        const k = Math.max(0, cs - T('skidBrake') * DT) / (cs || 1);
        c.vx *= k; c.vz *= k; c.x += c.vx * DT; c.z += c.vz * DT; c.speed = cs * k;
        if (dx || dz) this.turn(c, Math.atan2(dx, dz), 9);
        if (c.speed < 1) c.skid = 0;
        if (c.skid <= 0 && (dx || dz)) { c.vx = dx * 2.6; c.vz = dz * 2.6; } // push-off
        return;
      }
    }
    const cur = Math.hypot(c.vx, c.vz);
    if (c.trip > 0) speed = c.role === 'npc' ? speed * 0.2 : Math.max(speed * 0.72, Math.min(speed, 1.7)); // catching balance
    const tx = dx * speed, tz = dz * speed;
    const a = (c.trip > 0 ? 7 : cur > 3.5 ? T('sprintGrip') * 2 : T('accel')) * DT; // fast bodies turn wide
    const ex = tx - c.vx, ez = tz - c.vz, e = Math.hypot(ex, ez);
    const k = e > a ? a / e : 1;
    c.vx += ex * k; c.vz += ez * k;
    c.x += c.vx * DT; c.z += c.vz * DT;
    c.speed = Math.hypot(c.vx, c.vz);
    if (c.speed > 0.25) this.turn(c, Math.atan2(c.vx, c.vz), c.trip > 0 ? (c.role === 'npc' ? 0 : 5) : 11);
  }
  turn(c, yaw, rate) {
    let d = yaw - c.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    c.yaw += d * Math.min(1, rate * DT);
  }
  face(c, x, z) { this.turn(c, Math.atan2(x - c.x, z - c.z), 7); }

  // ---------- NPC ----------
  npcTask(c) {
    const r = this.rnd();
    const type = r < 0.16 ? 'seat' : r < 0.44 ? 'wait' : r < 0.64 ? 'stall' : r < 0.74 ? 'ticket' : r < 0.86 ? 'gate' : 'wait';
    c.task = { kind: 'go', poi: this.pick(this.P[type]), run: this.rnd() < 0.045, t: 60 };
    c.off = { x: this.rnd(-1, 1), z: this.rnd(-1, 1) };
    c.navT = 0;
    if (this.lab) {
      c.purse = Array.from({ length: 3 }, () => this.pick(ITEMS)); c.task.run = false;
      if (r < 0.6) c.task = { kind: 'stand', t: this.rnd(6, 16) }; else c.task.poi = this.pick(this.P.wait.filter(p => p.z > 11));
    }
  }
  npc(c) {
    if (!c.task) this.npcTask(c);
    if (c.protest && this.time > c.protest) { c.protest = 0; this.emit('wrong', c, 'Main?! Main nahi!'); } // answers the accusation a moment later
    const k = c.task;
    k.t -= DT;
    let dx = 0, dz = 0, sp = c.pace;
    if (c.frozen > this.time && k.kind !== 'sit' && k.kind !== 'hold') { this.face(c, c.frozenAt.x, c.frozenAt.z); return this.move(c, 0, 0, 0); }
    if (c.glance) { // busy checking pockets: stop and look round
      c.glance.t += DT;
      if (c.glance.t > T('glanceWarning') + 0.6) c.glance = null;
      return this.move(c, 0, 0, 0);
    }
    if (c.cross > 0 && c.trip <= 0) { c.cross -= DT; if (c.crossAt.state !== 'gone') this.face(c, c.crossAt.x, c.crossAt.z); return this.move(c, 0, 0, 0); }
    if (k.kind === 'go') {
      const p = k.poi, seat = p.type === 'seat', o = seat ? 0 : p.r * 0.7, gx = p.x + c.off.x * o, gz = p.z + c.off.z * o;
      const d = Math.hypot(gx - c.x, gz - c.z);
      const [nx, nz] = d < (seat ? 2 : p.r * 2.2) && c.lv === p.lv ? [(gx - c.x) / d, (gz - c.z) / d] : this.navTo(c, p);
      dx = nx; dz = nz;
      if (k.run) sp = 4.7;
      if (seat && (d < 0.75 || d < 3 && p.by && p.by !== c && p.by.task?.poi === p)) {
        if (d < 0.75 && !(p.by && p.by !== c && p.by.task?.poi === p)) { p.by = c; c.task = { kind: 'sit', poi: p, t: this.rnd(18, 55) }; } else c.task = null;
        return this.move(c, 0, 0, 0);
      }
      if (c.lv === p.lv && (d < 0.6 || (d < p.r * 1.4 && c.speed < 0.4 && k.t < 55))) {
        if (p.type === 'gate' || (p.type === 'door' && this.trains[p.track].state === 'stopped')) return this.leave(c);
        c.task = { kind: 'stand', t: p.type === 'door' ? 8 : this.rnd(3, 14), fx: p.fx, fz: p.fz };
      } else if (k.t < 0) c.task = null;
    } else if (k.kind === 'sit') {
      c.x += (k.poi.x - c.x) * 0.1; c.z += (k.poi.z - c.z) * 0.1; this.turn(c, 0, 8);
      if (k.t < 0) c.task = null;
      c.vx = c.vz = c.speed = 0; return;
    } else if (k.kind === 'stand') {
      if (k.fx !== undefined) this.face(c, k.fx, k.fz); else if (this.rnd() < 0.004) k.yaw = this.rnd(6.28);
      if (k.yaw !== undefined) this.turn(c, k.yaw, 3);
      if (k.t < 0) c.task = null;
      return this.move(c, 0, 0, 0);
    } else if (k.kind === 'gawk' || k.kind === 'grab') {
      const d = Math.hypot(k.x - c.x, k.z - c.z), stop = k.kind === 'grab' ? 0.5 : k.ring;
      if (k.t < 0 || (k.m && !this.commotions.includes(k.m))) c.task = null;
      if (d < stop) { this.face(c, k.x, k.z); return this.move(c, 0, 0, 0); }
      if (!walkLine(c.x, c.z, k.x, k.z, c.lv)) c.task = null;
      dx = (k.x - c.x) / d; dz = (k.z - c.z) / d; sp = k.kind === 'grab' ? 3.6 : 2.2;
    } else if (k.kind === 'hold') { this.face(c, k.who.x, k.who.z); return this.move(c, 0, 0, 0); }
    [dx, dz] = this.avoid(c, dx, dz);
    this.move(c, dx, dz, sp);
  }
  leave(c) { c.state = 'gone'; c.t = this.rnd(1, 6); c.x = c.px = 0; c.z = c.pz = 200; c.body.setTranslation({ x: 0, y: 1, z: 200 + c.id * 2 }, true); }
  comeBack(c) {
    const open = this.trains.filter(t => t.state === 'stopped');
    const p = c.role === 'npc' && open.length && this.rnd() < 0.6
      ? this.pick(this.P.door.filter(d => this.trains[d.track].state === 'stopped')) : this.pick(this.P.gate);
    this.enter(c, p);
  }
  commotion(x, z, label, lv = 0) {
    if (lv) return null; // the bridge is too narrow for a gawking ring
    const f = nearestFree(x, z);
    const m = { x: f.x, z: f.z, label, t: 45, heat: 3, calm: 0 };
    this.commotions.push(m);
    this.emit('commotion', m, label);
    return m;
  }
  rush(track) {
    if (this.lab) return;
    const doors = this.P.door.filter(d => d.track === track);
    for (const c of this.chars) if (c.role === 'npc' && c.state === 'walk' && !c.steal && this.rnd() < 0.24) {
      c.task = { kind: 'go', poi: this.pick(doors), run: this.rnd() < 0.7, t: 40 };
      c.off = { x: this.rnd(-1, 1) * 0.5, z: this.rnd(-1, 1) * 2 }; c.navT = 0;
    }
  }

  // ---------- thief ----------
  stealTarget(c) {
    let best = null, bs = 1e9;
    for (const o of this.near(c, 1.6, [])) {
      if (o.state !== 'walk' || !(o.role === 'npc' ? o.purse.length && o.task?.kind !== 'sit' : o.role === 'police' && c.player && !c.key)) continue; // officers carry a cell key
      const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 0.01;
      const s = d - (dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw)) / d * 0.6;
      if (s < bs) { bs = s; best = o; }
    }
    return best;
  }
  bagNear(c) {
    return this.props.find(p => { if (!p.bag) return false; const q = p.body.translation(); return Math.abs(q.y - c.y) < 1.4 && Math.hypot(q.x - c.x, q.z - c.z) < 1.3; });
  }
  doSteal(c) {
    const s = c.steal;
    if (!c.input.act) { c.steal = null; return; }
    if (!s) {
      if (c.actLock) return;
      const o = this.stealTarget(c);
      if (o) c.steal = { o, prog: 0, alert: 0, next: this.rnd(0.9, 2.6) };
      else if (!c.bag) {
        const p = this.bagNear(c);
        if (p) { c.look.bagColor = p.color; c.lookV++; c.bag = true; c.bagValue = p.value; c.loot += p.value; this.killProp(p); this.emit('loot', c, `Suitcase ₹${p.value}`); c.actLock = true; }
      }
      return;
    }
    const o = s.o, dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 0.01, cop = o.role === 'police';
    if (d > 2 || o.state !== 'walk' || !(cop ? !c.key : o.purse.length)) { c.steal = null; c.actLock = true; return; }
    // behind = same side as victim's back
    s.behind = (dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / d > 0.1;
    s.alert += DT * (cop ? (s.behind ? 0.15 : 1.2) : s.behind ? 0.07 : 0.75) * (c.speed > 3 ? 3 : 1);
    s.prog += DT / (cop ? 2.5 : T('secondsPerItem'));
    s.next -= DT;
    if (s.next < 0 && !o.glance && !cop) { o.glance = { t: 0 }; this.emit('glance', o, '?'); s.next = this.rnd(1.6, 3.2); }
    if (cop) {
      if (s.alert >= 1) { c.steal = null; c.actLock = true; c.heat = Math.max(c.heat, 12); this.note(o, 'Someone is reaching for your cell key!', 'bad'); this.note(c, 'The officer felt that. Run!', 'bad'); }
      else if (s.prog >= 1) { c.steal = null; c.actLock = c.key = true; c.grabT = this.time; this.emit('loot', c, 'Cell key'); }
      return;
    }
    if (s.prog >= 1) {
      const it = o.purse.pop();
      s.prog = 0; c.loot += it[1]; c.grabT = this.time;
      this.emit('loot', c, `${it[0]} ₹${it[1]}`);
    }
    if (s.alert >= 1 || (o.glance && o.glance.t > T('glanceWarning'))) this.chor(o, c);
  }
  chor(v, t) { // victim catches thief red-handed and grabs on
    t.steal = null; t.actLock = true; t.heat = 14; v.glance = null;
    this.stats.cries++;
    this.emit('chor', v, 'CHOR! CHOR!');
    this.commotion(v.x, v.z, 'Theft reported', v.lv);
    t.state = 'held'; t.t = 4; t.heldBy = v; t.free = 0.15;
    v.task = { kind: 'hold', who: t, t: 9 };
  }
  release(t) { const v = t.heldBy; t.heldBy = null; if (v && v.task?.kind === 'hold') v.task = null; }
  held(c) {
    const v = c.heldBy;
    if (c.bust) { // arrested: stands there for a moment so everybody can see it
      c.x = c.bust.x; c.z = c.bust.z; c.vx = c.vz = c.speed = 0;
      const o = c.bust.by, ar = c.arrest; if (o?.state === 'walk' && Math.hypot(o.x - c.x, o.z - c.z) < 3) { // the officer gets behind them, or on top of them
        const d = 0.46 - 0.3 * floored(ar.how, this.time - ar.at), k = Math.min(1, DT * 14); c.yaw = o.yaw = ar.yaw; o.vx = o.vz = o.speed = 0; o.x += (c.x - Math.sin(ar.yaw) * d - o.x) * k; o.z += (c.z - Math.cos(ar.yaw) * d - o.z) * k;
      }
      if (o && c.bust.t > CUFF && c.bust.t - DT <= CUFF) this.emit('cuff', c);
      if ((c.bust.t -= DT) > 0) return;
      const by = c.bust.by; c.bust = null; if (!by) return this.lockUp(c, null);
      c.state = 'cuffed'; c.t = JAIL.walk; c.free = 0; c.ring = this.newRing(0, Math.max(RING.min, Math.min(RING.max, Math.round((Math.hypot(CELL.x - c.x, CELL.z - c.z) + (c.lv ? 25 : 0)) / T('escortSpeed') * RING.share / RING.per))), RING.first); return;
    }
    c.t -= DT; c.vx = c.vz = 0; c.free -= 0.22 * DT;
    if (!v || v.state !== 'walk') { this.release(c); c.state = 'walk'; return; }
    this.face(c, v.x, v.z);
    if (c.input.dive) { c.free += 0.17; this.emit('bump', c); }
    if (c.free >= 1) {
      this.release(c); c.state = 'walk'; c.stamina = 1; c.ignore = 0.5;
      const dx = v.x - c.x, dz = v.z - c.z, d = Math.hypot(dx, dz) || 1;
      this.knock(v, dx / d * 5, dz / d * 5, { by: c });
    } else if (c.t < 0) this.caught(c, null, 'crowd');
  }
  caught(t, by, how) {
    if (t.bust || by?.escort || t.safe > this.time) return; this.release(t); t.task = null; t.offer = null; t.bribed = false; if (t.state === 'down') this.standUp(t);
    const yaw = by && Math.hypot(t.x - by.x, t.z - by.z) > 0.05 ? Math.atan2(t.x - by.x, t.z - by.z) : by?.yaw;
    this.emit('caught', t, by ? 'PAKDA GAYA!' : 'PUBLIC NE PAKDA!'); Object.assign(this.events[this.events.length - 1], { loot: t.loot, how, by: by?.id, yaw });
    if (by) { by.escort = t; t.captor = by; by.brain.target = null; by.check = by.steal = null; }
    t.result = { caught: true, loot: t.loot, how, by: by?.id };
    t.steal = null; t.heat = t.breaking = 0; t.state = 'held'; t.bust = { t: BUST, by, x: t.x, z: t.z };
    if (by) t.arrest = by.arrest = { at: this.time, how, thief: t, cop: by, yaw };
  }
  // ---------- arrest, walk to the station, jail ----------
  cuffed(c) { // walks beside the officer; anything that stops the officer sets them free
    const p = c.captor; c.t -= DT;
    if (!p || p.state !== 'walk' || p.escort !== c || c.t < 0) return this.unhand(c);
    if (c.offer && c.offer.to < this.time) { c.offer = null; this.note(c, 'The officer ignored your bribe', 'bad'); }
    if (c.input.tap && c.loot > 1 && !c.bribed) { // one try per arrest
      c.bribed = true;
      if (!p.player) this.note(c, 'This constable cannot be bought', 'bad');
      else { c.offer = { amt: Math.floor(c.loot / 2), to: this.time + BRIBE.time }; this.note(c, `Offered ₹${c.offer.amt}. Waiting for the officer...`); this.note(p, `Your prisoner offers ₹${c.offer.amt} to walk free`); }
    }
    const g = c.ring;
    if (g && c.input.dive && this.time >= g.t0) { // no ring on screen, no press. Otherwise it counts where the player saw the needle, as long as that is believable
      const a = needle(g, this.time), q = c.input.ring ?? a;
      if (apart(q, a) < RING.lag && apart(q, g.at) <= g.w / 2) { c.ring = this.newRing(g.hits + 1, g.need); p.jolt.x += (p.x - c.x) * 3; p.jolt.z += (p.z - c.z) * 3; p.vx *= 0.3; p.vz *= 0.3; this.emit('tug', c, g.hits + 1 < g.need ? 'DHAKKA!' : ''); }
      else { c.ring = this.newRing(Math.max(0, g.hits - RING.miss), g.need); this.note(c, 'Missed. The officer tightens the grip', 'bad'); }
      c.free = c.ring.hits / g.need;
    }
    if (c.ring?.hits >= c.ring?.need) { const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz) || 1; this.unhand(c); this.knock(p, dx / d * 5, dz / d * 5, { by: c }); return; } // the last shove floors the officer
    const s = Math.sin(p.yaw), k = Math.cos(p.yaw), x = p.x + k * 0.62 - s * 0.15, z = p.z - s * 0.62 - k * 0.15, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
    if (d > 3 || c.lv !== p.lv) { c.x = c.px = p.x; c.z = c.pz = p.z; c.lv = p.lv; c.vx = c.vz = c.speed = 0; return; }
    const v = Math.min(7, d * 9); c.vx = d > 0.02 ? dx / d * v : 0; c.vz = d > 0.02 ? dz / d * v : 0; c.x += c.vx * DT; c.z += c.vz * DT; c.speed = v; this.turn(c, p.yaw, 9);
  }
  newRing(hits, need, wait = this.rnd(...RING.gap)) { const r = (a, b) => a + this.rnd(b - a); return { t0: this.time + wait, at: 80 + Math.floor(this.rnd(200)), w: Math.round(r(...RING.w)), sp: Math.round(r(...RING.sp)) * (this.rnd() < 0.5 ? -1 : 1), hits, need }; } // t0: when it shows up; the needle starts at the top, never under the arc
  unhand(c) { // slipped away, or the officer went down
    const p = c.captor; if (p) { p.escort = null; this.note(p, 'Your prisoner got away!', 'bad'); }
    Object.assign(c, { captor: null, bust: null, state: 'walk', result: null, heat: 10, stamina: 1, winded: false, ignore: 0.5, free: 0 });
    this.emit('freed', c, 'CHHOOT GAYA!');
  }
  bribe(p, t) { // the officer pockets it: no arrest, and the thief keeps the rest
    const a = t.offer.amt; t.loot -= a; p.bribes = (p.bribes || 0) + a; p.escort = null; p.useLock = true; p.useLabel = null;
    Object.assign(t, { captor: null, offer: null, state: 'walk', result: null, heat: 0, stamina: 1, winded: false, ignore: 0.5, free: 0, safe: this.time + BRIBE.grace });
    this.note(p, `₹${a} in your pocket. No arrest`, 'good'); this.note(t, `Bought your way out for ₹${a}`, 'good'); this.emit('bribe', p, 'CHAI-PAANI...');
  }
  lockUp(t, by) {
    this.stats.arrests++; this.stats.recovered += t.loot; if (t.result) t.result.loot = t.loot;
    this.emit('jailed', t, 'ANDAR!'); Object.assign(this.events[this.events.length - 1], { loot: t.loot, by: by?.id });
    if (by) { by.escort = null; by.trust = Math.min(100, by.trust + 15); by.arrests = (by.arrests || 0) + 1; this.events.push({ type: 'arrest', id: by.id, x: by.x, y: 0, z: by.z, who: t.id, loot: t.loot }); if (!by.player) this.emote(by, 4); }
    const used = new Set(this.inmates().map(c => c.slot)); let i = 0; while (used.has(i)) i++; const s = CELL.slot(i);
    Object.assign(t, { slot: i, state: 'jailed', t: by ? JAIL.time : JAIL.crowd, captor: null, loot: 0, heat: 0, bag: false, key: false, x: s.x, z: s.z, px: s.x, pz: s.z, vx: 0, vz: 0, speed: 0, lv: 0, y: 0, hop: 0, yaw: Math.PI });
    if (t.player && this.rnd() < 0.6) { const h = this.chars.find(o => o.role === 'thief' && !o.player && o.state === 'walk' && !o.heat && !o.loot); if (h) h.brain.rescue = true; } // a friendly bot may come for a real player
  }
  inmates() { return this.chars.filter(c => c.state === 'jailed'); }
  jailed(c) { if ((c.t -= DT) < 0) { c.result = { ...c.result, served: true }; this.removeThief(c, 6); } }
  doBreak(c) { // hold the steal key at the cell door. Loud, unless a stolen key does it
    if (!c.input.act || c.actLock || c.steal || c.lv || Math.hypot(CELL.x - c.x, CELL.z - c.z) > JAIL.reach) { c.breaking = 0; return false; }
    const list = this.inmates(); if (!list.length) { c.breaking = 0; return false; }
    if (!c.key) { c.heat = Math.max(c.heat, 6); if (!(this.alarm > this.time)) { this.alarm = this.time + 8; this.emit('alarm', CELL, 'JAILBREAK at the police station'); this.commotion(CELL.x, CELL.z, 'Jailbreak'); } }
    c.breaking += DT / (c.key ? JAIL.key : JAIL.break); this.face(c, CELL.x, CELL.z + 3);
    if (c.breaking < 1) return true;
    for (const o of list) { this.place(o, CELL.x + this.rnd(-1.5, 1.5), CELL.z - this.rnd(0.2, 1)); Object.assign(o, { state: 'walk', heat: 8, stamina: 1, winded: false, result: null, brain: { t: 5, panic: 6 } }); this.emit('freed', o, 'AZAAD!'); this.note(o, 'You are free. Run!', 'good'); }
    const sum = JAIL.reward * list.length; c.banked = (c.banked || 0) + sum; this.stats.escaped += sum; this.note(c, `${list.length} freed, ₹${sum} reward`, 'good');
    this.events.push({ type: 'breakout', id: c.id, x: CELL.x, y: 0, z: CELL.z, quiet: !!c.key, n: list.length }); c.key = false; c.breaking = 0; c.actLock = true; return true;
  }
  escape(t, how) {
    this.stats.escaped += t.loot; t.banked = (t.banked || 0) + t.loot;
    this.emit('escape', t, `NIKAL GAYA! ₹${t.loot}`); this.events[this.events.length - 1].loot = t.loot;
    t.result = { caught: false, loot: t.loot, how };
    this.removeThief(t, 8);
  }
  removeThief(t, wait) {
    if (t.state === 'down') this.standUp(t);
    t.steal = t.bust = null; t.bag = t.key = false; t.breaking = 0; t.loot = 0; t.heat = 0;
    this.leave(t); t.t = t.player ? (t.result?.caught ? 3 : 4) : wait;
  }
  useThief(c) { // context action. returns label for HUD, performs when `go`
    const near = (p, d) => Math.hypot(p.x - c.x, p.z - c.z) < d;
    if (near(SPOT.cloth, 2.4)) return ['Change clothes', () => { this.dress(c); c.heat = 0; this.emit('poof', c, 'Naya look!'); }];
    if (near(SPOT.booth, 2.4) && !(c.cd.pa > this.time)) return ['Fake announcement', () => { c.cd.pa = this.time + 45; const k = Math.floor(this.rnd(4)); const v = this.trains[k].svc; this.announce('dep', v, k + 1, `${SERVICES[v].no} ${SERVICES[v].name} is about to depart, platform ${k + 1}`); this.rush(k); }];
    if (near(this.cow, 2.6) && !this.cow.spook) return ['Spook the cow', () => { this.cow.spook = 7; this.emit('moo', this.cow, 'MOOOO!'); this.commotion(this.cow.x, this.cow.z, 'Cow on the loose'); }];
    const tr = this.trains.find(t => t.state === 'stopped' && Math.abs(Math.abs(c.x - t.x) - 3.6) < 0.9 && c.z < TRAIN.z1);
    if (tr && c.loot) return ['Escape by train', () => this.escape(c, 'train')];
    const seat = this.P.seat.find(p => p.lv === c.lv && near(p, 1.3) && !(p.by && p.by !== c && p.by.task?.poi === p));
    if (seat) return ['Sit down', () => { seat.by = c; c.task = { kind: 'sit', poi: seat }; }];
    return null;
  }
  throwStuff(c) {
    const f = [Math.sin(c.yaw), Math.cos(c.yaw)];
    if (c.input.k1 && !(c.cd.ladoo > this.time)) {
      c.cd.ladoo = this.time + 14;
      for (let i = 0; i < 9; i++) {
        const p = this.addProp('ball', c.x - f[0] * 0.6, c.y + 1, c.z - f[1] * 0.6, [0.12], 0xf2a01e, { slip: this.time + 0.7, die: this.time + 13 });
        p.body.setLinvel({ x: -f[0] * this.rnd(1, 4) + this.rnd(-2, 2), y: 2, z: -f[1] * this.rnd(1, 4) + this.rnd(-2, 2) }, true);
      }
      this.emit('slip', c, 'LADOO!');
    }
    if (c.input.k2 && !(c.cd.coins > this.time)) {
      c.cd.coins = this.time + 18;
      let x = c.x + f[0] * 5, z = c.z + f[1] * 5;
      if (!walkLine(c.x, c.z, x, z, c.lv)) { x = c.x; z = c.z; }
      this.emit('coins', { x, y: c.y, z }, 'PAISA!');
      for (const o of this.neighbours(x, z, 10, [], c.lv)) if (o.role === 'npc' && o.state === 'walk' && o.task?.kind !== 'hold')
        o.task = { kind: 'grab', x: x + this.rnd(-1.6, 1.6), z: z + this.rnd(-1.6, 1.6), t: 6 };
    }
  }
  emote(c, n) { // a gesture everybody nearby sees. The taunt is a little dance: no walking while it lasts
    if (!(n >= 1 && n <= EMOTES.length) || c.state !== 'walk' || c.emoteT > this.time) return false;
    c.emoteT = this.time + 1.2; c.emote = { id: n, at: this.time }; if (n === 3) c.root = this.time + 1;
    this.emit('emote', c); this.events[this.events.length - 1].n = n; return true;
  }
  accuse(c) { // point at a passenger and shout thief: the crowd and the constables look at them, not at you
    if (!c.input.k3 || c.cd.accuse > this.time) return;
    if (c.heat > 0) return this.note(c, 'You are wanted. Nobody would believe you', 'bad');
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw); let best = null, bd = ACCUSE.r;
    for (const o of this.near(c, ACCUSE.r, [])) {
      const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 0.01;
      if (o.role === 'npc' && o.state === 'walk' && o.task?.kind !== 'hold' && o.task?.kind !== 'sit' && (dx * s + dz * k) / d > 0.5 && d < bd) { bd = d; best = o; }
    }
    if (!best) return this.note(c, 'Face a passenger to accuse them');
    c.cd.accuse = this.time + ACCUSE.cd; c.heat = ACCUSE.heat; best.accused = this.time + ACCUSE.time; c.emoteT = 0; this.emote(c, 1);
    this.emit('chor', c, 'YEH CHOR HAI!'); best.task = { kind: 'stand', t: ACCUSE.time, fx: c.x, fz: c.z }; best.protest = this.time + 0.8;
    for (const o of this.near(best, 8, [])) if (o !== best && o.role === 'npc' && o.state === 'walk' && !o.glance && (o.task?.kind === 'go' || o.task?.kind === 'stand') && !o.task.run) o.task = { kind: 'gawk', x: best.x, z: best.z, ring: this.rnd(1.4, 3), t: 6 };
  }
  shove(c) {
    if (c.cd.shove > this.time) return;
    if (c.press === this.time + 0.18) c.shoveT = this.time;
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
    for (const o of this.near(c, 1.5, [])) {
      const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz);
      if (o === c || o.state !== 'walk' || (dx * s + dz * k) / (d || 1) < 0.3) continue;
      c.cd.shove = this.time + 0.8; c.press = 0; c.shoveT = this.time; c.heat = Math.max(c.heat, 5);
      this.knock(o, s * 6 + c.vx * 0.4, k * 6 + c.vz * 0.4, { by: c });
      return;
    }
  }

  // ---------- police ----------
  doCheck(c) {
    const press = c.input.use || c.input.tap; // one press starts a search; it then runs by itself
    if (!press) c.useLock = false;
    if (!c.check) {
      if (!press || c.useLock) return;
      let best = null, bd = 1.9;
      for (const o of this.near(c, 1.9, [])) {
        if (o === c || o.role === 'police' || o.role === 'cow' || o.state !== 'walk') continue;
        const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 0.01;
        const s = d - (dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw)) / d * 0.7;
        if (s < bd) { bd = s; best = o; }
      }
      if (best) { c.check = { o: best, prog: 0 }; c.useLock = true; }
      return;
    }
    const k = c.check, o = k.o;
    if (Math.hypot(o.x - c.x, o.z - c.z) > 2.6 || o.state !== 'walk') { c.check = null; c.useLock = true; return; }
    k.prog += DT / 1.1;
    o.vx *= 0.8; o.vz *= 0.8;
    if (k.prog < 1) return;
    c.check = null; c.useLock = true;
    if (o.role === 'thief' && (o.loot || o.heat)) return this.caught(o, c, 'search');
    this.wrong(c, o, 15);
  }
  wrong(c, o, cost) {
    c.trust -= cost; this.note(c, `Innocent! -${cost} trust`, 'bad');
    this.emit('wrong', o, this.pick(['Arre! Main passenger hoon!', 'Kya kar rahe ho?!', 'Sharam karo!']));
    if (this.rnd() < 0.35) this.commotion(o.x, o.z, 'Angry crowd', o.lv);
    if (c.trust <= 0) { c.trust = 45; c.state = 'suspended'; c.t = 6; this.emit('wrong', c, 'HQ: SUSPENDED 6s'); }
  }
  policePowers(c) {
    const now = this.time, i = c.input;
    if (i.k1 && !(c.cd.cctv > now)) { c.cd.cctv = now + CCTV.cd; c.cctv = { to: now + CCTV.time, next: 0, off: new Map(), spots: [] }; }
    if (c.cctv && c.cctv.to < now) c.cctv = null;
    if (c.cctv && c.cctv.next <= now) {
      const v = c.cctv; v.next = now + CCTV.every; v.spots = [];
      for (const o of this.chars) if (o.role === 'thief' && o.loot && o.state !== 'gone' && o.state !== 'cuffed' && !o.bust) {
        // the offset stays the same for one use, otherwise averaging a few readings would give the exact spot
        let f = v.off.get(o); if (!f) { const a = this.rnd(Math.PI * 2), d = CCTV.off * Math.sqrt(this.rnd()); v.off.set(o, f = [Math.sin(a) * d, Math.cos(a) * d]); }
        v.spots.push({ x: o.x + f[0], y: heightAt(o.z, o.lv), z: o.z + f[1] });
      }
      for (let k = v.spots.length - 1; k > 0; k--) { const j = Math.floor(this.rnd(k + 1)); [v.spots[k], v.spots[j]] = [v.spots[j], v.spots[k]]; }
    }
    if (i.k3 && !(c.cd.scan > now)) {
      c.cd.scan = now + SCAN.cd; const list = [];
      for (const o of this.chars) if (o.role === 'thief' && o.trail) for (const p of o.trail) { const age = now - p.t; if (age >= SCAN.late && age < SCAN.keep && p.lv === c.lv && Math.hypot(p.x - c.x, p.z - c.z) < SCAN.r) list.push({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, age }); }
      list.sort((a, b) => a.age - b.age); c.prints = { at: now, to: now + SCAN.time, x: c.x, y: c.y, z: c.z, list: list.slice(0, SCAN.max), seen: new Set() };
      for (const o of this.chars) if (o.role === 'thief' && o.loot && o.state === 'walk' && o.lv === c.lv && Math.hypot(o.x - c.x, o.z - c.z) < SCAN.r) this.note(o, 'Police are scanning the floor near you', 'bad');
    }
    if (c.prints && c.prints.to < now) c.prints = null;
    if (c.lit && c.lit.to < now) c.lit = null;
    if (c.prints && !c.lit) for (const o of this.near(c, SCAN.near, [])) if (o.role === 'thief' && o.loot && o.state === 'walk' && !c.prints.seen.has(o) && this.sees(c, o)) { c.prints.seen.add(o); c.lit = { who: o, to: now + SCAN.lit }; this.note(c, 'That is the thief!', 'good'); break; }
    if (i.k4 && !(c.cd.gates > now)) {
      this.gatesShut = now + LOCK.time; this.gatesReady = now + LOCK.cd; for (const o of this.chars) if (o.role === 'police') (o.cd ||= {}).gates = this.gatesReady;
      this.emit('gates', c, 'Police have locked the gates');
    }
    if (i.k2 && !(c.cd.whistle > now)) {
      c.cd.whistle = now + WHISTLE.cd; this.emit('whistle', c, 'SAB RUKO!');
      const w = { from: now + WHISTLE.grace, to: now + WHISTLE.time, who: [], by: c, hit: new Set() }; this.whistles.push(w);
      for (const o of this.chars) {
        if (o.state !== 'walk' || o.lv !== c.lv || Math.hypot(o.x - c.x, o.z - c.z) > WHISTLE.r) continue;
        if (o.role === 'npc') { o.frozen = w.to + this.rnd(0.6); o.frozenAt = { x: c.x, z: c.z }; }
        else if (o.role === 'thief') { w.who.push(o); o.whistled = w.to; o.brain.still = this.rnd() < 0.55; }
      }
    }
  }
  stepWhistles() {
    for (const w of this.whistles) if (this.time > w.from) for (const o of w.who) if (o.loot && o.state === 'walk' && o.speed > 0.6) { o.heat = Math.max(o.heat, WHISTLE.heat); w.hit.add(o); }
    for (const w of this.whistles) if (w.to <= this.time) this.note(w.by, w.hit.size ? `Whistle: ${w.hit.size} tagged. Get them!` : 'Whistle: no thief with money moved', w.hit.size ? 'good' : '');
    this.whistles = this.whistles.filter(w => w.to > this.time);
  }
  startDive(c) {
    if (c.cd.dive > this.time || c.dive > 0) return;
    c.cd.dive = this.time + 2.2; c.dive = 0.42;
    c.dx = Math.sin(c.yaw); c.dz = Math.cos(c.yaw);
    this.emit('whistle', c);
  }
  doDive(c) {
    c.dive -= DT;
    c.vx = c.dx * T('diveSpeed'); c.vz = c.dz * T('diveSpeed');
    c.x += c.vx * DT; c.z += c.vz * DT; c.speed = T('diveSpeed');
    c.hop = Math.sin(Math.max(0, c.dive) / 0.42 * Math.PI) * 0.45;
    for (const o of this.near(c, 1, [])) {
      if (o === c || (o.state !== 'walk' && o.state !== 'held')) continue;
      if (o.bust) continue;
      if (o.role === 'thief' && (o.loot || o.heat)) { this.caught(o, c, 'tackle'); if (c.escort) { c.dive = c.hop = 0; return; } break; }
      if (o.role === 'police') continue;
      if (this.knock(o, c.dx * 6, c.dz * 6, { by: c })) this.wrong(c, o, 10);
    }
    if (c.dive <= 0 && c.state === 'walk') { c.hop = 0; this.knock(c, c.dx * 4, c.dz * 4, { lift: 1, time: 0.7 }); }
  }

  // ---------- human / bot controller ----------
  pace(c) { // where the keys want to go and how fast; also used by the browser to predict its own player
    const i = c.input, thief = c.role === 'thief', l = Math.hypot(i.mx, i.mz), dx = l ? i.mx / l : 0, dz = l ? i.mz / l : 0;
    if (c.winded && c.stamina > 0.3) c.winded = false;
    if (c.escort) { c.running = false; c.stamina = Math.min(1, c.stamina + DT / 6); return c.escort === 2 || c.escort.bust ? [0, 0, 0, 0] : [dx, dz, T('escortSpeed'), l]; } // walking a prisoner to the cell
    if (c.root > this.time) { c.running = false; return [0, 0, 0, 0]; } // mid-taunt
    const run = i.sprint && l > 0 && !c.winded;
    c.stamina += run ? -DT / T(thief ? 'thiefStamina' : 'policeStamina') : DT / 6;
    c.stamina = Math.max(0, Math.min(1, c.stamina));
    if (c.stamina === 0) c.winded = true;
    c.running = run;
    return [dx, dz, run ? T(thief ? 'thiefSprint' : 'policeSprint') * (c.bag ? 0.86 : 1) : T('walkSpeed'), l];
  }
  agent(c) {
    const i = c.input, thief = c.role === 'thief';
    if (!i.act) c.actLock = false;
    if (i.dive) c.press = this.time + 0.18;
    if (c.dive > 0) return this.doDive(c);
    if (i.emote) this.emote(c, i.emote);
    let [dx, dz, sp, l] = this.pace(c);
    if (thief && c.task?.kind === 'sit') { // on a bench like any passenger, until a key says otherwise
      const p = c.task.poi;
      if (l || i.act || c.press > this.time || ((i.use || i.tap) && !c.useLock) || Math.hypot(p.x - c.x, p.z - c.z) > 1.6) { c.task = null; c.useLock = true; }
      else { c.x += (p.x - c.x) * 0.1; c.z += (p.z - c.z) * 0.1; this.turn(c, 0, 8); c.vx = c.vz = c.speed = 0; c.useLabel = 'Stand up'; if (!i.use) c.useLock = false; return; }
    }
    if (thief) {
      if (this.doBreak(c)) dx = dz = 0; else this.doSteal(c);
      if (c.state !== 'walk') return;
      if (c.steal) { // auto-shadow the mark unless steering
        const o = c.steal.o;
        if (!l) { const d = Math.hypot(o.x - c.x, o.z - c.z); if (d > 0.74) { dx = (o.x - c.x) / d; dz = (o.z - c.z) / d; sp = Math.max(o.speed * 1.15, 0.8); } }
        sp = Math.min(sp, 2.4);
      }
      if (c.press > this.time) this.shove(c);
      this.throwStuff(c); this.accuse(c);
      const u = this.useThief(c);
      c.useLabel = u && u[0];
      if ((i.use || i.tap) && !c.useLock) { c.useLock = true; if (u) { u[1](); if (c.state !== 'walk') return; } }
      if (!i.use) c.useLock = false;
      if (c.z > 42.4 && c.loot && !(this.gatesShut > this.time) && GATES.some(g => Math.abs(c.x - g) < GATE_HALF)) return this.escape(c, 'gate');
      for (const it of this.loose) if (Math.abs((it.y || 0) - c.y) < 1 && Math.hypot(it.x - c.x, it.z - c.z) < 0.9) { it.t = 0; c.loot += it.val; this.emit('loot', c, `${it.name} ₹${it.val}`); }
    } else {
      this.policePowers(c);
      if (c.escort) {
        const t = c.escort, o = t.offer; c.useLabel = o ? `Take the bribe: ₹${o.amt}` : null;
        if (o && (i.use || i.tap) && !c.useLock) this.bribe(c, t); else if (!t.bust && !c.lv && Math.hypot(CELL.x - c.x, CELL.z - c.z) < JAIL.reach) this.lockUp(t, c);
        if (!i.use && !i.tap) c.useLock = false;
      } else { c.useLabel = null; this.doCheck(c); if (c.check) sp *= 0.6; if (c.press > this.time) this.startDive(c); }
    }
    if (!c.player) [dx, dz] = this.avoid(c, dx, dz);
    this.move(c, dx, dz, sp);
    if (thief && c.loot) {
      const t = c.trail ||= [], l = t[t.length - 1]; while (t.length && this.time - t[0].t > SCAN.keep) t.shift();
      if (!l || Math.hypot(l.x - c.x, l.z - c.z) > SCAN.step) t.push({ t: this.time, x: c.x, y: heightAt(c.z, c.lv), z: c.z, yaw: c.yaw, lv: c.lv });
    }
    if (c.steal && c.speed < 0.3) this.face(c, c.steal.o.x, c.steal.o.z);
    if (c.check && c.speed < 0.3) this.face(c, c.check.o.x, c.check.o.z);
  }
  go(c, dir, sprint) { c.input.mx = dir[0]; c.input.mz = dir[1]; c.input.sprint = sprint; }
  wander(c) { // walk around exactly like an NPC
    const b = c.brain;
    if (b.stand > 0) { b.stand -= DT; return this.go(c, [0, 0], false); }
    b.poi ||= this.pick(c.role === 'police' || this.rnd() < 0.7 ? this.P.wait : this.P.stall);
    if (c.lv === b.poi.lv && Math.hypot(b.poi.x - c.x, b.poi.z - c.z) < b.poi.r) { b.poi = null; b.stand = this.rnd(2, 6); return; }
    this.go(c, this.navTo(c, b.poi), false);
  }
  thiefBot(c) {
    const b = c.brain, i = c.input;
    i.act = i.use = i.dive = i.k1 = false;
    if (c.state === 'held') { i.dive = this.rnd() < 0.085; return; }
    if (c.state !== 'walk') return;
    if (c.whistled > this.time && b.still && !c.heat) return this.go(c, [0, 0], false);
    const cop = this.chars.find(o => o.role === 'police' && o.state === 'walk' && Math.hypot(o.x - c.x, o.z - c.z) < 9 && (c.heat || o.check?.o === c));
    if (cop && !b.panic) { b.panic = 5; c.heat = Math.max(c.heat, 4); }
    if (b.panic > 0 || c.heat > 6) {
      const was = b.panic; b.panic = Math.max(0, (b.panic || 0) - DT); b.mark = null;
      if (was > 0 && !b.panic && !cop && !c.heat && this.rnd() < 0.4) this.emote(c, 3); // got away with it
      if (!b.exit) {
        const from = cop || c;
        b.exit = [...this.P.gate].sort((p, q) => Math.hypot(q.x - from.x, q.z - from.z) - Math.hypot(p.x - from.x, p.z - from.z))[c.loot ? 0 : 1];
        c.navT = 0;
      }
      if (cop && Math.hypot(cop.x - c.x, cop.z - c.z) < 4) { i.k1 = true; i.dive = this.rnd() < 0.05; }
      return this.go(c, this.navTo(c, b.exit), true);
    }
    if (b.rescue) { if (!this.inmates().length) b.rescue = false; else { const near = Math.hypot(CELL.x - c.x, CELL.z - c.z) < 1.4; i.act = near; c.actLock &&= near; return this.go(c, near ? [0, 0] : this.navTo(c, this.P.cell[0]), false); } }
    b.greed ||= this.rnd(2500, 7000);
    if (c.loot > b.greed) { b.exit ||= this.pick(this.P.gate); return this.go(c, this.navTo(c, b.exit), false); }
    b.exit = null; b.t -= DT;
    if (!b.mark && b.t < 0) {
      b.mark = this.near(c, 9, []).find(o => o.role === 'npc' && o.purse.length > 1 && o.state === 'walk' && o.task?.kind === 'stand');
      b.t = b.mark ? 14 : 1.5; b.nerve = this.rnd();
    }
    if (!b.mark) return this.wander(c);
    const m = b.mark;
    if (b.t < 0 || !m.purse.length || m.state !== 'walk') { b.mark = null; b.t = this.rnd(4, 11); return; }
    const px = m.x - Math.sin(m.yaw) * 0.85, pz = m.z - Math.cos(m.yaw) * 0.85;
    if (c.steal || Math.hypot(px - c.x, pz - c.z) < 0.35) {
      this.go(c, [0, 0], false);
      i.act = !(m.glance && b.nerve < 0.8); // most let go when the mark twitches, some are greedy
      if (!i.act) { b.mark = null; b.t = this.rnd(3, 8); }
    } else this.go(c, this.chase(c, { x: px, z: pz }), false);
  }
  policeBot(c) {
    const b = c.brain, i = c.input;
    i.use = i.dive = false;
    if (c.escort) return this.go(c, c.escort.bust ? [0, 0] : this.navTo(c, this.P.cell[0]), false);
    b.scan = (b.scan || 0) - DT;
    if (b.scan < 0) {
      b.scan = 0.3;
      let best = null, bd = 1e9;
      for (const o of this.chars) {
        if (o.state === 'gone' || o.state === 'cuffed' || o.state === 'jailed' || o.bust || (o.role !== 'thief' && o.role !== 'npc')) continue;
        const d = Math.hypot(o.x - c.x, o.z - c.z);
        if (d > 20) continue;
        const guilty = o.role === 'thief' && (o.heat > 0 || (o.steal && d < 7));
        const looksGuilty = o.accused > this.time || o.speed > 4 && !this.trains.some(t => t.state === 'stopped') && this.rnd() < 0.02; // fooled by late commuters
        if ((guilty || looksGuilty) && d < bd && this.sees(c, o)) { bd = d; best = o; }
      }
      if (best) { if (b.target !== best) this.emit('whistle', c, 'RUKO!'); b.target = best; b.lost = 5; b.last = null; }
    }
    if (b.target) {
      const o = b.target, d = Math.hypot(o.x - c.x, o.z - c.z);
      b.lost -= DT;
      if (b.lost < 0 || ['gone', 'cuffed', 'jailed'].includes(o.state) || o.bust) { b.target = null; return; }
      if (o.role === 'npc' && d < 3) { b.target = null; this.emit('wrong', c, 'Sorry ji...'); return; }
      if (d < 2.4 && o.state !== 'down' && c.speed > 3 && Math.cos(c.yaw - Math.atan2(o.x - c.x, o.z - c.z)) > 0.9) i.dive = this.rnd() < 0.06;
      if (d < 1.8) i.use = true;
      return this.go(c, this.chase(c, o), d > 1.4);
    }
    const m = this.commotions.find(m => Math.hypot(m.x - c.x, m.z - c.z) < 26 && !(m.claimed && m.claimed !== c));
    if (m) { m.claimed = c; const d = Math.hypot(m.x - c.x, m.z - c.z); return this.go(c, d > 2.2 ? this.chase(c, m) : [0, 0], d > 9); }
    this.wander(c);
  }
  cowThink(c) {
    if (c.spook > 0) {
      c.spook -= DT; c.brain.a = (c.brain.a ?? c.yaw) + this.rnd(-0.09, 0.09);
      if (blocked[cellOf(c.x + Math.sin(c.brain.a) * 2.5, c.z + Math.cos(c.brain.a) * 2.5)] || Math.abs(c.x) > 45 || c.z > 41 || c.z < -69) c.brain.a += 0.5;
      return this.move(c, Math.sin(c.brain.a), Math.cos(c.brain.a), 7.5);
    }
    c.spook = 0; c.brain.a = undefined;
    this.wander(c);
    this.move(c, c.input.mx, c.input.mz, 0.8);
  }

  // ---------- contacts ----------
  contacts() {
    const list = this._l ||= [];
    for (const c of this.chars) {
      if (c.state === 'gone') continue;
      if (c.state === 'down') { // flying bodies bowl people over
        c.hit -= DT;
        const v = c.rag.chest.linvel(), s = Math.hypot(v.x, v.z);
        if (c.hit > 0 && s > 2.5) for (const o of this.near(c, 0.75, list).slice())
          if (o !== c && o !== c.by && o.state === 'walk' && !(o.ignore > 0) && o.role !== 'cow') this.stagger(o, v.x / s, v.z / s, s * 0.8, null);
        continue;
      }
      for (const o of this.near(c, c.r + 0.8, list).slice()) {
        if (o.id <= c.id || o.state === 'down' || c.state === 'down' || c.state === 'cuffed' || o.state === 'cuffed' || c.state === 'jailed' || o.state === 'jailed' || c.escort === o || o.escort === c) continue;
        const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 0.01, over = c.r + o.r - d;
        if (over <= 0) continue;
        const nx = dx / d, nz = dz / d;
        const fast = c.speed > o.speed ? c : o, slow = fast === c ? o : c;
        const rel = (c.vx - o.vx) * nx + (c.vz - o.vz) * nz; // closing speed
        const heavyF = fast.role === 'cow' ? 0 : fast.state === 'held' ? 0 : 0.5;
        const kf = over * heavyF, ks = over * (1 - heavyF), sg = fast === c ? -1 : 1;
        fast.x += nx * kf * sg; fast.z += nz * kf * sg;
        slow.x -= nx * ks * sg; slow.z -= nz * ks * sg;
        if (rel < T('staggerSpeed') || fast.dive > 0 || fast.escort || slow.ignore > 0 || fast.ignore > 0) continue;
        const dirx = fast.vx / fast.speed, dirz = fast.vz / fast.speed;
        if (slow.role === 'cow') { this.knock(fast, -dirx * 4, -dirz * 4); continue; }
        if (fast.role === 'cow') { if (fast.speed > 3) this.knock(slow, dirx * 6, dirz * 6, { by: fast }); continue; }
        this.stagger(slow, dirx, dirz, rel, fast);
        this.bumpInto(fast, slow, rel);
      }
    }
  }
  stagger(c, dx, dz, rel, who) { // knocked off balance, not off their feet
    const hard = Math.min(1, rel / 7);
    // shoulder barge: turned aside off the runner's line, not pushed along it
    const off = who ? (c.x - who.x) * dz - (c.z - who.z) * dx : 0, side = Math.abs(off) > 0.04 ? Math.sign(off) : this.rnd() < 0.5 ? 1 : -1;
    const lx = dz * side, lz = -dx * side;
    c.jolt.x += (dx + lx * 0.7) * rel; c.jolt.z += (dz + lz * 0.7) * rel;
    c.vx += (dx * 0.28 + lx * 0.5) * rel; c.vz += (dz * 0.28 + lz * 0.5) * rel; c.ignore = 0.5;
    if (who) { c.x += lx * 0.12; c.z += lz * 0.12; }
    c.trip = Math.max(c.trip, T('stumbleTime') * (0.6 + 0.6 * hard)); c.tripT = c.trip;
    if (c.role === 'npc' && !c.glance && c.task?.kind !== 'hold' && who && !c.task?.run) c.cross = 1.8, c.crossAt = who; // then turn and shout
    this.emit('bump', c, this.rnd() < 0.35 ? this.pick(['Arre!', 'Oye!', 'Dekh ke chalo!', 'Andhe ho kya?']) : undefined, 0.5 + hard);
  }
  bumpInto(c, o, rel) { // one or two people: stumble on. Several in quick succession: down you go
    c.hits = c.hits.filter(h => this.time - h.t < T('hitWindow') && h.id !== o.id); c.hits.push({ id: o.id, t: this.time });
    const n = c.hits.length, keep = T('bumpSlowdown') - 0.12 * (n - 1);
    c.jolt.x += c.vx * 0.55; c.jolt.z += c.vz * 0.55;
    if (n >= Math.round(T('peopleToFall')) && c.role !== 'npc') { c.hits = []; this.knock(c, c.vx * 0.95, c.vz * 0.95, { time: 1.3, lift: 2.4 }); return; }
    c.vx *= keep; c.vz *= keep; c.trip = c.tripT = T('stumbleTime') * (0.7 + 0.25 * n);
  }
  walls(c) {
    const st = onStair(c.x, 0.1);
    if (c.lv && c.z > BR.foot) c.lv = 0; else if (!c.lv && st !== undefined && c.z < BR.foot && c.z > BR.foot - 1) c.lv = 1;
    if (c.lv) {
      const m = 0.24, sx = BR.stairs.find(s => Math.abs(c.x - s) < BR.half + 0.4);
      if (c.z > BR.z1 + 0.05 && sx !== undefined) c.x = Math.max(sx - BR.half + m, Math.min(sx + BR.half - m, c.x));
      else { c.x = Math.max(-BR.x + m, Math.min(BR.x - m, c.x)); c.z = Math.max(BR.z0 + m, c.z); if (c.z > BR.z1 - m && onStair(c.x, m) === undefined) c.z = BR.z1 - m; }
      return;
    }
    for (const o of obstacles) {
      if (o.kind === 'stair' && c.z > BR.foot - 0.3 && Math.abs(c.x - o.x) < BR.half - 0.1) continue;
      const nx = Math.max(o.x0, Math.min(c.x, o.x1)), nz = Math.max(o.z0, Math.min(c.z, o.z1));
      let dx = c.x - nx, dz = c.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= c.r * c.r) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-4) { // centre inside box: leave by the nearest side
        const s = [c.x - o.x0, o.x1 - c.x, c.z - o.z0, o.z1 - c.z], m = s.indexOf(Math.min(...s));
        if (m === 0) c.x = o.x0 - c.r; else if (m === 1) c.x = o.x1 + c.r; else if (m === 2) c.z = o.z0 - c.r; else c.z = o.z1 + c.r;
        continue;
      }
      dx /= d; dz /= d;
      c.x = nx + dx * c.r; c.z = nz + dz * c.r;
      const into = c.vx * dx + c.vz * dz;
      if (into < -5.5 && o.h && c.role !== 'cow') { this.knock(c, dx * 3, dz * 3, { time: 1.1 }); return; } // splat
      if (into < 0) { c.vx -= dx * into; c.vz -= dz * into; }
    }
    c.x = Math.max(W.x0 + c.r, Math.min(W.x1 - c.r, c.x)); c.z = Math.max(W.z0 + c.r, Math.min(W.z1 - c.r, c.z));
  }

  // ---------- main step ----------
  step() {
    if (this.over) return;
    this.time += DT; this.left -= DT;
    if (this.left < 45 && !this.last) { this.last = true; this.rush(1); this.announce('dep', this.trains[1].svc, 2, 'LAST TRAIN, platform 2!'); this.trains[1].state = 'arriving'; this.trains[1].t = 5; }
    if (this.left <= 0) { this.over = true; this.emit('over', { x: 0, z: 0 }); return; }
    this.hash.clear();
    for (const c of this.chars) {
      c.px = c.x; c.pz = c.z;
      if (c.state === 'gone') continue;
      const k = Math.floor(c.x / 2) * 1000 + Math.floor(c.z / 2) + c.lv * 1e6, b = this.hash.get(k);
      if (b) b.push(c); else this.hash.set(k, [c]);
    }
    for (const c of this.chars) {
      c.heat = Math.max(0, c.heat - DT * (blending(c) ? BLEND : 1)); c.trip = Math.max(0, c.trip - DT);
      c.ignore -= DT; 
      if (c.state === 'gone') { c.t -= DT; if (c.t < 0) this.comeBack(c); continue; }
      if (c.state === 'getup' || c.state === 'suspended') { c.t -= DT; c.speed = c.vx = c.vz = 0; if (c.t < 0) c.state = 'walk'; continue; }
      if (c.state === 'down') continue;
      if (!c.player) { if (c.role === 'thief') this.thiefBot(c); else if (c.role === 'police') this.policeBot(c); }
      if (c.state === 'held') { this.held(c); }
      else if (c.state === 'cuffed') this.cuffed(c);
      else if (c.state === 'jailed') this.jailed(c);
      else if (c.role === 'npc') this.npc(c);
      else if (c.role === 'cow') this.cowThink(c);
      else this.agent(c);
      if (c.player) { c.input.dive = c.input.k1 = c.input.k2 = c.input.k3 = c.input.k4 = c.input.tap = false; c.input.emote = 0; c.input.ring = null; } // edge-triggered keys
    }
    this.stepWhistles();
    this.contacts();
    for (const c of this.chars) if (c.state === 'walk' || c.state === 'held' || c.state === 'getup' || c.state === 'cuffed' || c.state === 'jailed') {
      if (c.state !== 'jailed') this.walls(c);
      if (c.state !== 'down') c.y = heightAt(c.z, c.lv) + (c.hop || 0);
      if (c.state !== 'down') c.body.setNextKinematicTranslation({ x: c.x, y: HALF + c.y, z: c.z });
    }
    this.stepTrains(); this.stepCommotions(); this.stepProps();
    this.world.gravity.y = -T('gravity');
    this.world.step();
    for (const c of this.chars) if (c.state === 'down') {
      const p = c.rag.pelvis.translation(), v = c.rag.pelvis.linvel();
      c.px = c.x; c.pz = c.z; c.x = p.x; c.z = p.z; c.y = p.y - HALF; c.q = c.rag.pelvis.rotation(); c.speed = Math.hypot(v.x, v.y, v.z);
      c.t -= DT;
      if ((c.t < 0 && c.speed < 1.5) || c.t < -2.5) this.standUp(c);
    }
  }
  stepTrains() {
    for (const t of this.trains) {
      t.t -= DT;
      if (t.state === 'away') { t.off = 90; const S = SERVICES[t.svc]; if (t.t < 9 && !t.told) { t.told = true; this.announce('arr', t.svc, t.k + 1, `${S.no} ${S.name} to ${S.to} arriving on platform ${t.k + 1}`); } if (t.t < 0) { t.state = 'arriving'; t.t = 5; this.rush(t.k); } }
      else if (t.state === 'arriving') { t.off = 90 * Math.max(0, t.t / 5) ** 2; if (t.t < 0) { t.state = 'stopped'; t.t = 22; } }
      else if (t.state === 'stopped') { t.off = 0; if (t.t < 8 && t.told) { t.told = false; const S = SERVICES[t.svc]; this.announce('dep', t.svc, t.k + 1, `${S.no} ${S.name} departing from platform ${t.k + 1}`); } if (t.t < 0) { t.state = 'leaving'; t.t = 6; } }
      else { t.off = 90 * (1 - Math.max(0, t.t / 6)) ** 2; if (t.t < 0) { t.state = 'away'; t.t = this.rnd(35, 60); t.svc = this.nextSvc++ % SERVICES.length; t.late = this.rnd() < 0.3 ? 5 * (1 + Math.floor(this.rnd(4))) : 0; } }
      t.body.setNextKinematicTranslation({ x: t.x, y: 1.2, z: -38 - t.off });
    }
  }
  stepCommotions() {
    for (const m of this.commotions) {
      m.t -= DT; m.pull = (m.pull || 0) - DT;
      if (m.pull < 0) { // unattended trouble keeps attracting onlookers
        m.pull = 1.2; m.heat = Math.min(16, m.heat + 0.6);
        const around = this.neighbours(m.x, m.z, 10, []), have = around.filter(c => c.task?.m === m).length;
        around.filter(c => c.role === 'npc' && c.state === 'walk' && !c.glance && (c.task?.kind === 'go' || c.task?.kind === 'stand') && !c.task.run)
          .slice(0, Math.max(0, m.heat - have)).forEach(c => { c.task = { kind: 'gawk', x: m.x, z: m.z, m, ring: this.rnd(1.6, 3.4), t: 30 }; });
      }
      const cop = this.chars.find(c => c.role === 'police' && c.state === 'walk' && Math.hypot(c.x - m.x, c.z - m.z) < 3.2 && c.speed < 2);
      m.calm = cop ? m.calm + DT / 3 : Math.max(0, m.calm - DT);
      if (m.calm >= 1) { m.t = 0; cop.trust = Math.min(100, cop.trust + 12); cop.resolved = (cop.resolved || 0) + 1; this.stats.resolved++; this.emit('calm', m, 'Chalo chalo! +12 trust'); }
    }
    this.commotions = this.commotions.filter(m => m.t > 0);
  }
  stepProps() {
    for (const p of this.props.slice()) {
      if (p.die < this.time) { this.killProp(p); continue; }
      if (!p.slip || p.slip > this.time) continue;
      const q = p.body.translation();
      for (const c of this.neighbours(q.x, q.z, 0.55, [], q.y > 1 ? 1 : 0)) if (c.state === 'walk' && c.speed > 1 && c.role !== 'cow' && !(c.ignore > 0)) {
        this.emit('slip', c); this.knock(c, c.vx * 1.1, c.vz * 1.1, { lift: 3.2, feet: 0.9 }); this.killProp(p); break;
      }
    }
    for (const l of this.loose) l.t -= DT;
    this.loose = this.loose.filter(l => l.t > 0);
  }
}
