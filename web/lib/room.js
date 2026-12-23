// One match, run on the server. Clients are anything with send(): a local socket or a player on another machine.
import { createSim, DT, EMOTES } from './sim.js';
import { Encoder, SNAP, KINDS } from './net.js';
export const MATCH = 240, RESULTS = 8, MAX_PLAYERS = 16, HOLD_SEAT = 30, EMPTY = 15, HEAR = 14;
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
export const cleanName = s => (typeof s === 'string' ? s : '').replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').trim().slice(0, 14) || 'Passenger';

export class Room {
  constructor(id, { match = MATCH, bots = true } = {}) {
    this.bots = bots; // private games have none: only real players, plus the ordinary crowd
    this.id = id; this.match = match; this.clients = new Map(); this.seats = new Map(); this.tick = 0; this.over = false; this.empty = 0; this.info = '';
    this.ended = new Promise(r => { this._end = r; });
  }
  async start() {
    const sim = this.sim = await createSim({ role: null, roundTime: this.match, seed: (Math.random() * 2 ** 31) | 0, ...(this.bots ? { extra: [6, 6] } : { thieves: 0, police: 0, extra: [MAX_PLAYERS, MAX_PLAYERS] }) });
    const n = sim.chars.length; if (n > 255) throw new Error('too many characters for one-byte ids');
    // public ids are shuffled, otherwise "high id" would mean "thief"
    const ids = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    this.net = ids; this.enc = new Encoder(); this.lookV = new Map(); this.nextProp = 1; this.knownProps = new Map();
    sim.step(); this.syncProps(); // first physics step is slow; get it over with
    this.last = performance.now(); this.acc = 0; this.timer = setInterval(() => this.pump(), 8);
    return this;
  }
  get left() { return this.sim ? this.sim.left : this.match; }
  get humans() { let t = 0, p = 0; for (const s of this.seats.values()) if (s.client) s.c.role === 'thief' ? t++ : p++; return { t, p }; }
  get joinable() { return !this.over && this.left > Math.min(20, this.match / 4) && this.seats.size < MAX_PLAYERS; }

  look(c) { return [this.net[c.id], KINDS.indexOf(c.kind ?? 'shirt'), Math.fround(c.look?.seed ?? 0), c.look?.bagColor ?? 0, c.role === 'police' ? 1 : c.role === 'cow' ? 2 : 0]; }
  join(client, { name, role, token }) {
    let seat = this.seats.get(token); const old = seat?.client;
    if (old && old !== client) { this.clients.delete(old); old.close(4002, 'opened elsewhere'); }
    if (seat && role !== seat.c.role && this.joinable) { this.seats.delete(token); this.sim.unseat(seat.c); seat = undefined; } // came back and picked the other side
    if (!seat) {
      if (!this.joinable) return false;
      const want = role === 'police' ? 'police' : 'thief', c = this.sim.seat(want) || this.sim.seat(want === 'police' ? 'thief' : 'police'); if (!c) return false;
      seat = { token, c, name: cleanName(name) }; this.seats.set(token, seat);
    } else if (!seat.c.player) { seat.c.player = true; seat.c.input.sprint = false; }
    seat.voice = 0; seat.talk = false; seat.client = client; seat.ack = seat.age = 0; seat.away = 0; this.clients.set(client, seat);
    const { sim, net } = this;
    client.send(JSON.stringify({ t: 'welcome', room: this.id, me: net[seat.c.id], role: seat.c.role, looks: sim.chars.map(c => this.look(c)).sort((a, b) => a[0] - b[0]), props: sim.props.map(p => this.prop(p)), tick: this.tick }));
    client.send(this.enc.encode(sim, this.tick, net, true));
    this.sendWorld(client); this.sendMates();
    return true;
  }
  leave(client) { const s = this.clients.get(client); if (!s) return; this.clients.delete(client); if (s.client === client) { const v = s.voice; s.voice = 0; s.talk = false; s.client = null; s.away = 0; if (v) this.sendVoice(); if (!this.over) { if (this.bots) { s.c.player = false; s.c.brain = { t: 3 }; } Object.assign(s.c.input, { act: false, use: false, sprint: false, mx: 0, mz: 0 }); } this.sendMates(); } }
  // ---------- voice: private games only. Numbers handed out here say nothing about which character somebody is ----------
  voice(s, m) {
    if (this.bots) return;
    if (m.on) { let v; do v = 1 + Math.floor(Math.random() * 1e6); while ([...this.seats.values()].some(o => o.voice === v)); s.voice = v; return this.sendVoice(); }
    const to = s.voice && [...this.clients.values()].find(o => o.voice === m.to), d = m.d;
    if (to && to !== s && d && ['offer', 'answer'].includes(d.type) && typeof d.sdp === 'string' && d.sdp.length < 12000) to.client.send(JSON.stringify({ t: 'rtc', from: s.voice, name: s.name, d: { type: d.type, sdp: d.sdp } }));
  }
  sendVoice() { const on = [...this.clients.values()].filter(s => s.voice); for (const s of on) s.client.send(JSON.stringify({ t: 'voice', me: s.voice, list: on.filter(o => o !== s).map(o => [o.voice, o.name]) })); }
  heard(s) { // everybody with voice on within earshot, whichever side they are on: where the sound comes from, and whether they are speaking right now
    if (!s.voice) return; const c = s.c, l = []; if (c.state === 'gone') return;
    for (const o of this.clients.values()) if (o !== s && o.voice && o.c.state !== 'gone' && Math.hypot(o.c.x - c.x, o.c.z - c.z, (o.c.lv - c.lv) * 5) < HEAR) l.push([o.voice, r2(o.c.x), r2(o.c.z), r2(o.c.y), o.talk ? 1 : 0]);
    return l.length ? l : undefined;
  }
  input(client, m) {
    const s = this.clients.get(client); if (!s || this.over) return; if (m.t === 'rtc') return this.voice(s, m);
    const i = s.c.input, num = v => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0), k = m.k | 0;
    if (!Number.isInteger(m.s) || m.s <= s.ack) return;
    s.talk = !!(k & 512); s.ack = m.s; s.age = 0; i.mx = num(m.x); i.mz = num(m.z); i.sprint = !!(k & 1); i.act = !!(k & 2); if (k & 4 && !i.use) i.tap = true; i.use = !!(k & 4);
    if (k & 8) i.dive = true; if (k & 16) i.k1 = true; if (k & 32) i.k2 = true; if (k & 128) i.k3 = true; if (k & 256) i.k4 = true; if (k & 64 && s.c.state === 'walk') s.c.idle = ((s.c.idle || 0) + 1) % 5;
    if (Number.isInteger(m.e) && m.e >= 1 && m.e <= EMOTES.length) i.emote = m.e; if (k & 8 && Number.isFinite(m.q)) i.ring = ((m.q % 360) + 360) % 360;
  }
  pump() {
    const now = performance.now(); this.acc = Math.min(this.acc + (now - this.last) / 1000, 0.25); this.last = now; // a stall slows the match rather than exploding it
    while (this.acc >= DT && !this.over) { this.acc -= DT; try { this.step(); } catch (e) { console.error('match crashed', e); this.finish(); return; } }
  }
  step() {
    const { sim } = this; sim.step(); this.tick++;
    for (const s of this.seats.values()) if (++s.age === 30 && s.client) Object.assign(s.c.input, { mx: 0, mz: 0, sprint: false, act: false, use: false }, s.talk = false); // tab hidden or line stalled: stand still
    if (this.tick % SNAP === 0) this.snapshot();
    if (sim.over) this.finish();
  }
  prop(p) { return [p.nid, p.kind === 'ball' ? 1 : 0, ...p.size.map(r2), p.color]; }
  syncProps() {
    const add = [], del = [], seen = new Set();
    for (const p of this.sim.props) { if (!p.nid) { p.nid = this.nextProp++; add.push(this.prop(p)); } this.knownProps.set(p.nid, 1); seen.add(p.nid); }
    for (const id of this.knownProps.keys()) if (!seen.has(id)) { this.knownProps.delete(id); this.enc.lastProp.delete(id); del.push(id); }
    return { add, del };
  }
  snapshot() {
    const { sim, net } = this, looks = [], ev = [], mine = new Map();
    for (const c of sim.chars) if (this.lookV.get(c.id) !== c.lookV) { this.lookV.set(c.id, c.lookV); looks.push(this.look(c)); }
    const props = this.syncProps();
    for (const e of sim.events) {
      if (e.type === 'over') continue;
      const out = { ...e, x: r2(e.x), y: r2(e.y || 0), z: r2(e.z), v: undefined, id: e.id === undefined ? undefined : net[e.id] };
      if (e.type === 'caught') { out.cop = net[e.by]; out.by = this.nameOf(e.by); out.who = this.nameOf(e.id); } if (['escape', 'jailed', 'freed', 'breakout'].includes(e.type)) out.who = this.nameOf(e.id); if (e.type === 'jailed') out.by = this.nameOf(e.by); if (e.type === 'breakout') out.id = undefined; if (e.type === 'arrest') out.who = this.nameOf(e.who);
      // a theft is known only to the thief; the warning twitch only to whoever is robbing that person
      if (['loot', 'arrest', 'note'].includes(e.type)) { const s = [...this.seats.values()].find(s => s.c.id === e.id); if (s) (mine.get(s) || mine.set(s, []).get(s)).push(out); }
      else if (e.type === 'glance') { for (const s of this.seats.values()) if (s.c.steal?.o.id === e.id) (mine.get(s) || mine.set(s, []).get(s)).push(out); }
      else ev.push(out);
    }
    sim.events.length = 0;
    if (looks.length || ev.length || props.add.length || props.del.length) this.broadcast(JSON.stringify({ t: 'ev', tick: this.tick, looks, ev, add: props.add, del: props.del }));
    this.broadcast(this.enc.encode(sim, this.tick, net));
    for (const c of sim.chars) if (c.jolt) c.jolt.x = c.jolt.z = 0;
    for (const s of this.clients.values()) s.client.send(JSON.stringify(this.self(s, mine.get(s))));
    if (this.tick % 12 === 0) this.sendWorld();
    if (this.tick % 60 === 0) this.housekeeping();
    this.flush?.();
  }
  nameOf(id) { if (id !== undefined) for (const s of this.seats.values()) if (s.c.id === id && s.client) return s.name; } // people only; bots stay nameless
  self(s, ev) { // everything only this player may know
    const { sim, net } = this, c = s.c, cd = {}; for (const k in c.cd) if (c.cd[k] > sim.time) cd[k] = r2(c.cd[k]);
    const walk = c.state === 'walk', tgt = walk && c.role === 'thief' && !c.steal ? sim.stealTarget(c) : null;
    let fp; if (c.prints && s.prints !== c.prints) { s.prints = c.prints; const p = c.prints; fp = [r2(p.at), r2(p.to), r2(p.x), r2(p.y), r2(p.z), p.list.map(q => [r2(q.x), r2(q.y), r2(q.z), r2(q.yaw), r2(q.age)])]; } // once per scan, it can be long
    return { t: 'me', fp, vo: this.heard(s), tick: this.tick, a: s.ack, g: s.age, x: r3(c.x), z: r3(c.z), yaw: r3(c.yaw), lv: c.lv, vx: r3(c.vx), vz: r3(c.vz), s: c.state, w: r2(c.t === Infinity ? 0 : c.t), dv: r2(c.dive || 0), tp: r2(c.trip || 0), sk: r2(c.skid || 0),
      st: r3(c.stamina), wd: c.winded ? 1 : 0, loot: c.loot, bk: c.banked || 0, h: r2(c.heat), tr: c.trust, ar: c.arrests || 0, bb: c.bribes || undefined, bo: c.state === 'cuffed' && c.loot > 1 && !c.bribed ? 1 : undefined, rg: c.state === 'cuffed' && c.ring ? [r3(c.ring.t0), c.ring.at, c.ring.w, c.ring.sp, c.ring.hits, r2(c.ring.lock)] : undefined, fr: r2(c.free || 0), cd, u: c.useLabel && walk ? c.useLabel : null, bag: c.bag ? 1 : 0,
      ste: c.steal ? [net[c.steal.o.id], r2(c.steal.prog), r2(c.steal.alert), c.steal.behind ? 1 : 0] : null, chk: c.check ? [net[c.check.o.id], r2(c.check.prog)] : null,
      tgt: tgt ? net[tgt.id] : null, nb: walk && c.role === 'thief' && !c.bag && sim.bagNear(c) ? 1 : 0, es: c.escort ? [net[c.escort.id], c.escort.bust ? 1 : 0] : undefined, brk: c.breaking ? r2(c.breaking) : undefined, key: c.key ? 1 : undefined, lit: c.lit ? net[c.lit.who.id] : undefined,
      res: (c.state === 'gone' || c.state === 'cuffed' || c.state === 'jailed' || c.bust) && c.result ? { ...c.result, by: this.nameOf(c.result.by) } : null, bu: c.bust ? r2(c.bust.t) : undefined, mk: sim.marks(c).map(o => net[o.id]), ev,
      cam: c.cctv ? [r2(c.cctv.to), c.cctv.spots.map(p => [r2(p.x), r2(p.y), r2(p.z)])] : undefined, wh: c.role === 'thief' && c.whistled > sim.time ? r2(c.whistled) : undefined };
  }
  jail() { const l = this.sim.inmates(); return l.length ? [l.length, Math.ceil(Math.min(...l.map(c => c.t)))] : 0; } // how many, and when the first gets out
  sendWorld(client) {
    const { sim } = this, m = JSON.stringify({ t: 'world', jail: this.jail(), gates: sim.gatesShut > sim.time ? r2(sim.gatesShut) : 0, loose: sim.loose.map(l => [r2(l.x), r2(l.y || 0), r2(l.z)]), com: sim.commotions.map(c => [r2(c.x), r2(c.z), r2(c.calm), c.label]) });
    if (client) client.send(m); else if (m !== this.lastWorld) { this.lastWorld = m; this.broadcast(m); }
  }
  sendMates() { for (const s of this.clients.values()) s.client.send(JSON.stringify({ t: 'mates', list: this.sim.chars.filter(c => c !== s.c && c.role === s.c.role).map(c => [this.net[c.id], this.nameOf(c.id) || (this.bots && !c.extra ? 'Bot' : '')]).filter(o => o[1]) })); } // your own side only
  broadcast(m) { if (this.onBroadcast) this.onBroadcast(m); for (const s of this.clients.values()) if (!s.client.remote) s.client.send(m); }
  housekeeping() {
    for (const [k, s] of this.seats) if (!s.client && ++s.away > HOLD_SEAT) { this.seats.delete(k); this.sim.unseat(s.c); this.sendMates(); }
    this.empty = this.clients.size ? 0 : this.empty + 1; if (this.empty > EMPTY) this.finish(); // nobody watching: stop paying for it
  }
  finish() {
    if (this.over) return; this.over = true; clearInterval(this.timer);
    const board = [...this.seats.values()].map(s => [s.name, s.c.role, s.c.role === 'thief' ? s.c.banked || 0 : s.c.arrests || 0, s.c.bribes || 0]).sort((a, b) => b[2] - a[2]);
    this.broadcast(JSON.stringify({ t: 'over', stats: this.sim.stats, board })); this.flush?.(); this.onOver?.();
    setTimeout(() => { for (const c of [...this.clients.keys()]) c.close(4000, 'match over'); this.flush?.(); this.sim.world.free(); this._end(); }, this.clients.size ? RESULTS * 1000 : 0);
  }
}
