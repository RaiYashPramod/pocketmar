// The browser's view of a match that runs on the server. Looks like a Sim to the renderer and HUD.
// Other people are drawn a moment in the past, between two snapshots. Your own walking is predicted here, then corrected.
import { Sim, DT, newInput } from './sim.js';
import { decode, SEG_NAMES, KINDS } from './net.js';
import { TRACKS, TRAIN, heightAt } from './world.js';
const LAG = 0.13, lerp = (a, b, t) => a + (b - a) * t, wrap = d => Math.atan2(Math.sin(d), Math.cos(d));
const trainOff = (s, t) => (s === 'away' ? 90 : s === 'arriving' ? 90 * Math.max(0, t / 5) ** 2 : s === 'stopped' ? 0 : 90 * (1 - Math.max(0, t / 6)) ** 2);
// the same walking rules as the server, minus everything that needs other people
class Predictor extends Object { constructor() { super(); this.time = 0; } emit() {} knock() { return false; } }
for (const k of ['pace', 'move', 'turn', 'walls']) Predictor.prototype[k] = Sim.prototype[k];

export class RemoteSim {
  constructor(w) {
    this.role = w.role; this.time = this.st = w.tick * DT; this.left = 0; this.over = false; this.lab = false; this.events = []; this.queue = []; this.loose = []; this.commotions = []; this.n = { thief: 0, police: 0 }; this.mates = [];
    this.stats = { escaped: 0, recovered: 0, arrests: 0, knocks: 0, resolved: 0 }; this.lastSnap = w.tick; this.pred = new Predictor(); this.tick = 0; this.hist = []; this.ex = this.ez = 0; this.marked = []; this.gatesShut = 0; this.jail = 0; this.talkers = [];
    this.trains = TRACKS.map((x, k) => ({ x, k, state: 'away', t: 60, off: 90, svc: k, late: 0, told: false, box: { x0: x - 1.6, x1: x + 1.6, z0: TRAIN.z0, z1: TRAIN.z1 } }));
    this.chars = []; for (const l of w.looks) {
      const c = { id: l[0], x: 0, y: 0, z: 200, px: 0, pz: 200, vx: 0, vz: 0, yaw: 0, lv: 0, hop: 0, state: 'gone', t: 0, speed: 0, trip: 0, tripT: 1, cross: 0, skid: 0, dive: 0, jolt: { x: 0, z: 0 }, steal: null, check: null, glance: null, grabT: -9, shoveT: -9, heat: 0, task: null, bag: false, rag: null, lookV: 0, buf: [], r: l[4] === 2 ? 0.75 : 0.34, role: ['npc', 'police', 'cow'][l[4]] };
      this.chars[l[0]] = c; this.look(l);
    }
    this.cow = this.chars.find(c => c.role === 'cow'); this.props = []; this.byProp = new Map(); for (const p of w.props) this.addProp(p);
    const me = this.player = this.chars[w.me]; Object.assign(me, { role: w.role, player: true, input: newInput(), stamina: 1, loot: 0, banked: 0, trust: 100, arrests: 0, cd: {}, free: 0, result: null });
    this.priv = null; this.auto = false;
  }
  look(l) { const c = this.chars[l[0]]; c.kind = KINDS[l[1]]; c.look = { seed: l[2], bagColor: l[3] }; c.lookV++; }
  addProp(p) {
    const ball = p[1] === 1, o = { nid: p[0], kind: ball ? 'ball' : 'box', size: ball ? [p[2]] : [p[2], p[3], p[4]], color: p[p.length - 1], p: { x: 0, y: -9, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 }, to: null };
    o.body = { translation: () => o.p, rotation: () => o.q }; this.props.push(o); this.byProp.set(o.nid, o);
  }
  get clock() { return 17 * 60 + 40 + this.time / 6; }
  counts() { return this.n; }
  marks() { return this.marked.map(i => this.chars[i]); }
  stealTarget() { return this.priv?.tgt == null ? null : this.chars[this.priv.tgt]; }
  bagNear() { return !!this.priv?.nb; }

  // ---------- from the server ----------
  snapshot(ab) {
    const s = decode(ab), at = s.tick * DT, now = performance.now() / 1000, off = at - now;
    this.off = this.off === undefined || off > this.off || this.off - off > 1 ? off : this.off - 0.0008; // fastest packets define server time
    const prev = this.lastSnap * DT; this.lastSnap = s.tick; this.left = s.left; this.n = { thief: s.thief, police: s.police };
    s.trains.forEach((t, i) => Object.assign(this.trains[i], t, { at }));
    for (const r of s.chars) {
      const c = this.chars[r.id], b = c.buf, l = b[b.length - 1]; r.at = at;
      if (l && l.at < prev - 0.001) b.push({ ...l, at: prev, vx: 0, vz: 0, jolt: null, grab: false, shove: false }); // had been standing still until just before
      b.push(r); if (b.length > 12) b.splice(0, b.length - 12);
    }
    for (const p of s.props) { const o = this.byProp.get(p[0]); if (!o) continue; o.to = p; if (o.p.y < -5) { Object.assign(o.p, { x: p[1], y: p[2], z: p[3] }); Object.assign(o.q, { x: p[4], y: p[5], z: p[6], w: p[7] }); } }
  }
  message(m) {
    if (m.t === 'me') this.self(m);
    else if (m.t === 'ev') {
      for (const l of m.looks) if (this.chars[l[0]] === this.player) this.look(l); else this.queue.push({ at: m.tick * DT, look: l });
      for (const p of m.add) this.addProp(p);
      for (const id of m.del) { const o = this.byProp.get(id); if (o) { this.byProp.delete(id); this.props.splice(this.props.indexOf(o), 1); } }
      for (const e of m.ev) this.queue.push({ at: m.tick * DT, e });
    } else if (m.t === 'world') { this.gatesShut = m.gates; this.jail = m.jail; this.loose = m.loose.map(([x, y, z]) => ({ x, y, z })); this.commotions = m.com.map(([x, z, calm, label]) => ({ x, z, calm, label })); }
    else if (m.t === 'mates') this.mates = m.list.map(([id, name]) => ({ c: this.chars[id], name }));
    else if (m.t === 'over') { this.over = true; this.stats = m.stats; this.board = m.board; this.events.push({ type: 'over', x: 0, z: 0 }); }
  }
  self(m) {
    this.talkers = m.vo || [];
    const me = this.player, p0 = this.priv; this.priv = m;
    Object.assign(me, { loot: m.loot, banked: m.bk, heat: m.h, trust: m.tr, arrests: m.ar, bribes: m.bb || 0, canBribe: !!m.bo, ring: m.rg ? { t0: m.rg[0], at: m.rg[1], w: m.rg[2], sp: m.rg[3], hits: m.rg[4], need: m.rg[5] } : null, free: m.fr, cd: m.cd, useLabel: m.u, t: m.w, bag: !!m.bag, cctv: m.cam ? { to: m.cam[0], spots: m.cam[1].map(([x, y, z]) => ({ x, y, z })) } : null, whistled: m.wh || 0, result: m.res || (m.s === 'gone' ? me.result : null), bust: m.bu, escort: m.es ? 1 + m.es[1] : null, prisoner: m.es ? this.chars[m.es[0]] : null, breaking: m.brk || 0, key: !!m.key, lit: m.lit === undefined ? null : this.chars[m.lit] });
    if (Math.abs(me.stamina - m.st) > 0.12 || !this.auto) me.stamina = m.st; me.winded = !!m.wd; this.marked = m.mk; if (m.fp) { const [at, to, x, y, z, l] = m.fp; me.prints = { at, to, x, y, z, list: l.map(([x, y, z, yaw, age]) => ({ x, y, z, yaw, age })) }; } else if (me.prints?.to < this.time) me.prints = null;
    if (m.ev) for (const e of m.ev) this.events.push(e);
    if (m.tp > 0 && !(p0?.tp > 0)) { me.trip = me.tripT = m.tp; }
    if (!this.auto) return;
    const h = this.hist.find(h => h.n === m.a + m.g - 1); if (!h) return;
    const dx = m.x - h.x, dz = m.z - h.z, d = Math.hypot(dx, dz);
    if (d > 2.5 || m.lv !== h.lv) { this.reset(m, true); return; }
    if (d < 0.03) return;
    const k = d > 0.5 ? 0.5 : 0.22, px = dx * k, pz = dz * k, vx = (m.vx - h.vx) * 0.4, vz = (m.vz - h.vz) * 0.4;
    me.x += px; me.z += pz; me.px += px; me.pz += pz; me.vx += vx; me.vz += vz; this.ex -= px; this.ez -= pz; // the picture eases over, the position jumps
    for (const q of this.hist) { q.x += px; q.z += pz; q.vx += vx; q.vz += vz; }
  }
  reset(m, keep) {
    const me = this.player; if (keep) { this.ex += me.x - m.x; this.ez += me.z - m.z; if (Math.hypot(this.ex, this.ez) > 4) this.ex = this.ez = 0; }
    Object.assign(me, { x: m.x, z: m.z, px: m.x, pz: m.z, vx: m.vx, vz: m.vz, yaw: m.yaw, lv: m.lv, skid: 0, dive: 0, hop: 0, state: 'walk', rag: null }); this.hist.length = 0;
  }
  // ---------- 60 times a second: own player ----------
  step() {
    const m = this.priv, me = this.player, i = me.input; if (!m || this.over) return; this.tick++; this.pred.time = this.time;
    if (this.tick % 2 === 0 || i.dive || i.k1 || i.k2 || i.k3 || i.k4 || i.tap || i.casual || i.emote) {
      const k = (i.sprint ? 1 : 0) | (i.act ? 2 : 0) | (i.use || i.tap ? 4 : 0) | (i.dive ? 8 : 0) | (i.k1 ? 16 : 0) | (i.k2 ? 32 : 0) | (i.casual ? 64 : 0) | (i.k3 ? 128 : 0) | (i.k4 ? 256 : 0) | (i.talk ? 512 : 0);
      this.send?.({ t: 'i', s: this.tick, x: Math.round(i.mx * 1000) / 1000, z: Math.round(i.mz * 1000) / 1000, k, e: i.emote || undefined, q: i.dive && i.ring != null ? i.ring : undefined });
      if (i.emote && me.state === 'walk' && !(me.emoteT > this.time)) { me.emoteT = this.time + 1.2; me.emote = { id: i.emote, at: this.time }; if (i.emote === 3) me.root = this.time + 1; } // shown at once; everybody else gets it from the server
      i.dive = i.k1 = i.k2 = i.k3 = i.k4 = i.tap = i.casual = false; i.emote = 0; i.ring = null;
    }
    if (!this.auto) return;
    if (me.task?.kind === 'sit' && !i.mx && !i.mz && !i.act) { // on a bench: the server chose the place and the way to face, go there instead of predicting
      me.x += (m.x - me.x) * 0.15; me.z += (m.z - me.z) * 0.15; me.px = me.x; me.pz = me.z; me.vx = me.vz = me.speed = 0; this.pred.turn(me, m.yaw, 8);
      this.hist.push({ n: this.tick, x: me.x, z: me.z, vx: 0, vz: 0, lv: me.lv }); if (this.hist.length > 90) this.hist.shift(); return;
    }
    me.px = me.x; me.pz = me.z; me.trip = Math.max(0, me.trip - DT);
    let [dx, dz, sp, l] = this.pred.pace(me);
    if (m.ste) { const o = this.chars[m.ste[0]], d = Math.hypot(o.x - me.x, o.z - me.z); if (!l && d > 0.74) { dx = (o.x - me.x) / d; dz = (o.z - me.z) / d; sp = Math.max(o.speed * 1.15, 0.8); } sp = Math.min(sp, 2.4); }
    if (m.chk) sp *= 0.6;
    this.pred.move(me, dx, dz, sp);
    const face = m.ste || m.chk; if (face && me.speed < 0.3) { const o = this.chars[face[0]]; this.pred.turn(me, Math.atan2(o.x - me.x, o.z - me.z), 11); }
    for (const o of this.chars) if (o !== me && o.state === 'walk' && o.lv === me.lv && Math.abs(o.x - me.x) < 1.2 && Math.abs(o.z - me.z) < 1.2) { const x = me.x - o.x, z = me.z - o.z, d = Math.hypot(x, z) || 0.01, v = me.r + o.r - d; if (v > 0) { me.x += x / d * v * 0.5; me.z += z / d * v * 0.5; } }
    this.pred.walls(me); me.y = heightAt(me.z, me.lv);
    this.hist.push({ n: this.tick, x: me.x, z: me.z, vx: me.vx, vz: me.vz, lv: me.lv }); if (this.hist.length > 90) this.hist.shift();
  }
  // ---------- once per drawn frame: everybody else ----------
  frame(dt) {
    if (this.off === undefined) return; const T = this.st = performance.now() / 1000 + this.off, R = T - LAG, me = this.player, m = this.priv; this.time = T; // cooldowns and clock use server time
    for (const t of this.trains) if (t.at !== undefined) { const left = t.t - (R - t.at); t.off = trainOff(t.state, left); }
    this.queue = this.queue.filter(q => { if (q.at > R) return true; if (q.look) this.look(q.look); else if (R - q.at < 1) { const e = q.e, t = this.chars[e.id], o = this.chars[e.cop]; this.events.push(e); if (e.type === 'caught' && t && o) t.arrest = o.arrest = { at: T, how: e.how, thief: t, cop: o, yaw: e.yaw }; if (e.type === 'emote' && t && !(t === me && me.emote && T - me.emote.at < 1)) t.emote = { id: e.n, at: T }; } return false; });
    if (me.escort === 2 && me.arrest) me.yaw = me.arrest.yaw;
    let holds = null;
    for (const c of this.chars) {
      const b = c.buf; while (b.length > 1 && b[1].at <= R) { b.shift(); c.fresh = true; }
      const s = b[0]; if (!s) continue; if (c === me && this.auto && s.state === 'walk') { c.fresh = false; if (m.s === 'walk' && !m.dv) { this.pose(c, s, true); continue; } }
      const n = b[1], f = n && n.at > s.at ? Math.max(0, Math.min(1, (R - s.at) / (n.at - s.at))) : 0, far = n && Math.hypot(n.x - s.x, n.z - s.z) > 3;
      if (c === me && this.auto) this.auto = false;
      if (n && !far && s.state !== 'gone') { c.x = lerp(s.x, n.x, f); c.z = lerp(s.z, n.z, f); c.y = lerp(s.y, n.y, f); c.yaw = s.yaw + wrap(n.yaw - s.yaw) * f; } else { c.x = s.x; c.z = s.z; c.y = s.y; c.yaw = s.yaw; }
      c.px = c.x; c.pz = c.z; c.lv = s.lv; c.vx = s.vx; c.vz = s.vz; c.speed = Math.hypot(s.vx, s.vz); c.state = s.state; this.pose(c, s, false);
      if (s.rag) this.ragdoll(c, s, n?.rag ? n : s, f); else c.rag = null;
      if (s.task === 2) (holds ||= []).push(c);
    }
    if (holds) { const held = this.chars.filter(c => c.state === 'held'); for (const c of holds) { let best = null, bd = 9; for (const h of held) { const d = Math.hypot(h.x - c.x, h.z - c.z); if (d < bd) { bd = d; best = h; } } c.task = best ? { kind: 'hold', who: best } : null; if (best) best.heldBy = c; } }
    const held = me.prisoner; if (held && this.auto && me.escort === 1 && held.state === 'cuffed') { // your own prisoner stays at your side, not a moment behind it
      const y = this.heldYaw = this.heldYaw === undefined ? me.yaw : this.heldYaw + wrap(me.yaw - this.heldYaw) * Math.min(1, dt * 9), k = this.heldK = Math.min(1, (this.heldK || 0) + dt * 3), sn = Math.sin(y), cs = Math.cos(y);
      held.x = held.px = lerp(held.x, me.x + this.ex + cs * 0.62 - sn * 0.15, k); held.z = held.pz = lerp(held.z, me.z + this.ez - sn * 0.62 - cs * 0.15, k); held.y = me.y; held.lv = me.lv; held.yaw = y; held.vx = me.vx; held.vz = me.vz; held.speed = me.speed;
    } else { this.heldYaw = undefined; this.heldK = 0; }
    for (const c of this.chars) c.grip = null; for (const c of this.chars) if (c.state === 'cuffed') { let b = null, bd = 2.2; for (const o of this.chars) if (o.role === 'police' && o.state === 'walk' && !o.grip) { const d = Math.hypot(o.x - c.x, o.z - c.z); if (d < bd) { bd = d; b = o; } } if (b) b.grip = c; } // who is leading whom, for the drawing
    if (m) {
      const s = me.buf[0]; if (!this.auto && m.s === 'walk' && !m.dv && s && s.state === 'walk') { this.reset(m, me.state === 'walk'); this.auto = true; }
      if (m.s === 'gone') me.state = 'gone'; if (['held', 'cuffed', 'jailed'].includes(m.s) && me.state === 'walk') me.state = m.s;
      me.steal = m.ste ? { o: this.chars[m.ste[0]], prog: m.ste[1], alert: m.ste[2], behind: !!m.ste[3] } : null; me.check = m.chk ? { o: this.chars[m.chk[0]], prog: m.chk[1] } : null;
      const k = Math.exp(-dt * 11); this.ex *= k; this.ez *= k;
    }
    const pk = 1 - Math.exp(-dt * 16); for (const o of this.props) if (o.to) { const p = o.to, q = o.q, s = q.x * p[4] + q.y * p[5] + q.z * p[6] + q.w * p[7] < 0 ? -1 : 1; o.p.x = lerp(o.p.x, p[1], pk); o.p.y = lerp(o.p.y, p[2], pk); o.p.z = lerp(o.p.z, p[3], pk); q.x = lerp(q.x, p[4] * s, pk); q.y = lerp(q.y, p[5] * s, pk); q.z = lerp(q.z, p[6] * s, pk); q.w = lerp(q.w, p[7] * s, pk); const l = Math.hypot(q.x, q.y, q.z, q.w) || 1; q.x /= l; q.y /= l; q.z /= l; q.w /= l; }
  }
  pose(c, s, own) {
    c.idle = s.idle; c.cross = s.cross ? 1 : 0; c.glance = s.glance ? { t: 0.3 } : null; if (!own) { c.trip = s.trip; c.tripT = s.tripT; c.skid = s.skid ? 0.1 : 0; c.dive = s.dive; c.running = s.run; c.bag = s.bag; c.check = s.check ? {} : null; c.steal = s.steal ? { o: this.chars[s.steal[0]], prog: s.steal[1] } : null; }
    c.task = s.task === 1 ? { kind: 'sit' } : null;
    if (c.seen !== s) { c.seen = s; if (s.jolt) { c.jolt.x += s.jolt[0]; c.jolt.z += s.jolt[1]; } if (s.grab) c.grabT = this.time; if (s.shove) c.shoveT = this.time; }
  }
  ragdoll(c, a, b, f) {
    const R = c.ragB ||= Object.fromEntries(SEG_NAMES.map(n => { const q = { x: 0, y: 0, z: 0, w: 1 }, p = { x: 0, y: 0, z: 0 }; return [n, { q, p, rotation: () => q, translation: () => p }]; }));
    const p = R.pelvis.p; p.x = lerp(a.rag[0], b.rag[0], f); p.y = lerp(a.rag[1], b.rag[1], f); p.z = lerp(a.rag[2], b.rag[2], f); c.x = c.px = p.x; c.z = c.pz = p.z;
    SEG_NAMES.forEach((n, i) => { const o = 3 + i * 4, A = a.rag, B = b.rag, q = R[n].q, s = A[o] * B[o] + A[o + 1] * B[o + 1] + A[o + 2] * B[o + 2] + A[o + 3] * B[o + 3] < 0 ? -1 : 1; q.x = lerp(A[o], B[o] * s, f); q.y = lerp(A[o + 1], B[o + 1] * s, f); q.z = lerp(A[o + 2], B[o + 2] * s, f); q.w = lerp(A[o + 3], B[o + 3] * s, f); const l = Math.hypot(q.x, q.y, q.z, q.w) || 1; q.x /= l; q.y /= l; q.z /= l; q.w /= l; });
    c.rag = R;
  }
}
const id = () => { let t = sessionStorage.getItem('pm-token'); if (!t) { t = crypto.randomUUID(); sessionStorage.setItem('pm-token', t); } return t; }; // per tab: rejoin after a refresh, two tabs are two players
/** Connects, keeps reconnecting while the match lasts. onStart(sim) runs for each (re)join. */
export function connect({ name, role, code = '', onStart, onState, onVoice }) {
  let ws, sim = null, stop = false, delay = 400, tries = 0, room = sessionStorage.getItem('pm-room') || '';
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`); ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hi', name, role, token: id(), room, code }));
    ws.onmessage = ev => {
      if (typeof ev.data !== 'string') { sim?.snapshot(ev.data); return; } const m = JSON.parse(ev.data);
      if (m.t === 'welcome') { sim = new RemoteSim(m); room = m.room; role = m.role; sessionStorage.setItem('pm-room', room); delay = 400; tries = 0; const mine = ws; sim.send = x => { if (mine.readyState === 1 && mine.bufferedAmount < 20000) mine.send(JSON.stringify(x)); }; onStart(sim, x => { if (mine.readyState === 1) mine.send(JSON.stringify(x)); }); } else if (m.t === 'voice' || m.t === 'rtc') onVoice?.(m); else sim?.message(m);
    };
    ws.onclose = e => {
      if (stop || sim?.over) return; if (e.code === 4002) return onState('This match is open in another tab.', true); if (e.code === 4005) return onState('This private game is full or about to end. Try again in a few seconds.', true); if (e.code === 4004) return onState('Station is full. Try again in a minute.', true);
      if (++tries > 8) return onState('Cannot reach the station. Check your connection and try again.', true);
      onState('Connection lost. Rejoining...'); setTimeout(() => { if (!stop) open(); }, delay); delay = Math.min(delay * 2, 5000);
    };
  };
  open(); return { close() { stop = true; ws.close(); } };
}
