// Puts players into matches. Vercel may place two players of one match on different machines, so:
//   the machine that opens a match runs it; other machines relay their players to it through Redis.
// Without REDIS_URL everything happens inside this one process.
import { randomUUID } from 'node:crypto';
import { Room, MATCH, cleanName } from './room.js';
const SLOTS = 6, TTL = 5000, SILENT = 6000, PER_MACHINE = 3; // one match costs a good part of a core
const K = i => `pocketmar:slot:${i}`; // public matches are numbered; a private one is keyed by its code
export const cleanCode = s => { const c = typeof s === 'string' ? s.toUpperCase() : ''; return /^[2-9A-HJKMNP-Z]{5}$/.test(c) ? c : ''; };

export class MemoryBus {
  constructor() { this.m = new Map(); }
  at(i) { const e = this.m.get(i); return e && e.x > Date.now() ? e.v : null; }
  async slots() { return Array.from({ length: SLOTS }, (_, i) => this.at(i)); }
  async claim(i, v) { if (this.at(i)) return false; // no await between check and set: two people may join at once
    this.m.set(i, { v, x: Date.now() + TTL }); return true; }
  async get(i) { return this.at(i); }
  async refresh(i, v) { this.m.set(i, { v, x: Date.now() + TTL }); }
  async release(i) { this.m.delete(i); }
}
export class RedisBus {
  static async open(url) {
    const { createClient } = await import('redis'), b = new RedisBus();
    b.c = createClient({ url, socket: { connectTimeout: 5000 } }); b.s = b.c.duplicate();
    for (const c of [b.c, b.s]) c.on('error', e => console.error('redis', e.message));
    await Promise.all([b.c.connect(), b.s.connect()]); b.remote = true; return b;
  }
  async slots() { return (await this.c.mGet(Array.from({ length: SLOTS }, (_, i) => K(i)))).map(v => (v ? JSON.parse(v) : null)); }
  async get(i) { const v = await this.c.get(K(i)); return v ? JSON.parse(v) : null; }
  async claim(i, v) { return (await this.c.set(K(i), JSON.stringify(v), { condition: 'NX', expiration: { type: 'PX', value: TTL } })) === 'OK'; }
  async refresh(i, v) { await this.c.set(K(i), JSON.stringify(v), { expiration: { type: 'PX', value: TTL } }); }
  async release(i) { await this.c.del(K(i)); }
  pub(ch, buf) { this.c.publish(ch, buf).catch(e => console.error('redis publish', e.message)); }
  sub(ch, f) { return this.s.subscribe(ch, f, true); }
  unsub(ch) { return this.s.unsubscribe(ch).catch(() => {}); }
}
// several messages for several players in one Redis message
export function pack(list) { // [client id ('' = everyone), string | Buffer]
  const parts = [];
  for (const [to, m] of list) { const text = typeof m === 'string', d = text ? Buffer.from(m) : m, id = Buffer.from(to), h = Buffer.alloc(6); h[0] = id.length; h[1] = text ? 1 : 0; h.writeUInt32LE(d.length, 2); parts.push(h, id, d); }
  return Buffer.concat(parts);
}
export function unpack(b) { const out = []; for (let o = 0; o < b.length;) { const n = b[o], text = b[o + 1], l = b.readUInt32LE(o + 2), id = b.toString('utf8', o + 6, o + 6 + n); o += 6 + n; out.push([id, text ? b.toString('utf8', o, o + l) : Buffer.from(b.subarray(o, o + l))]); o += l; } return out; }

export class Hub {
  constructor(bus, opts = {}) { this.bus = bus; this.id = randomUUID().slice(0, 8); this.rooms = new Map(); this.relays = new Map(); this.opts = opts; }
  async status(code = '') { // private matches are only reported to someone who knows the code
    const s = (code ? [await this.bus.get(code)] : await this.bus.slots()).filter(Boolean);
    return { thieves: s.reduce((a, r) => a + r.t, 0), police: s.reduce((a, r) => a + r.p, 0), matches: s.map(r => ({ left: Math.max(0, Math.round((r.ends - Date.now()) / 1000)), players: r.t + r.p })) };
  }
  // ---------- one browser connection ----------
  accept(ws, done = () => {}) {
    const S = { alive: true, n: 0, room: null, relay: null, cid: randomUUID().slice(0, 12), hosts: null,
      send: m => { if (ws.readyState === 1 && ws.bufferedAmount < 400000) ws.send(m); else if (ws.readyState === 1 && typeof m === 'string') ws.send(m); }, // a slow line skips movement, never facts
      close: (code, why) => { try { ws.close(code, why); } catch {} } };
    const late = setTimeout(() => S.close(4003, 'no hello'), 6000), rate = setInterval(() => { S.n = 0; }, 1000);
    ws.on('message', async (data, binary) => {
      if (binary || ++S.n > 120) return; let m; try { m = JSON.parse(String(data)); } catch { return; } if (!m || typeof m !== 'object') return;
      if (m.t === 'hi' && !S.hello) {
        S.hello = true; clearTimeout(late);
        const p = { name: cleanName(m.name), role: m.role === 'police' ? 'police' : 'thief', code: cleanCode(m.code), token: typeof m.token === 'string' && /^[\w-]{8,64}$/.test(m.token) ? m.token : randomUUID() };
        try { if (!await this.place(S, p, typeof m.room === 'string' ? m.room : '')) S.close(4004, 'station full'); } catch (e) { console.error('join failed', e); S.close(1011, 'join failed'); }
      } else if (m.t === 'i' || m.t === 'rtc') { if (S.room) S.room.input(S, m); else if (S.relay) S.relay.out.push([S.cid, JSON.stringify(m)]); }
    });
    const gone = () => {
      if (!S.alive) return; S.alive = false; clearTimeout(late); clearInterval(rate);
      S.room?.leave(S); S.relay?.drop(S);
      if (S.hosts) S.hosts.ended.then(done); else done(); // keep this machine awake while a match it opened is still on
    };
    ws.on('close', gone); ws.on('error', gone);
  }
  async place(S, p, again) {
    if (p.code) return this.placePrivate(S, p);
    for (let tries = 0; tries < 12 && S.alive; tries++) {
      const slots = await this.bus.slots(), open = slots.map((r, i) => ({ r, i })).filter(x => x.r && (x.r.id === again || x.r.open)).sort((a, b) => (b.r.id === again) - (a.r.id === again) || (b.r.t + b.r.p) - (a.r.t + a.r.p));
      for (const { r } of open) if (await this.enter(S, p, r)) return true;
      const free = slots.findIndex(r => !r); if (free < 0 || this.rooms.size >= PER_MACHINE) return false;
      const room = new Room(randomUUID().slice(0, 8), this.opts); if (await this.host(room, free)) { S.hosts = room; if (await this.enter(S, p, { id: room.id, host: this.id })) return true; }
      await new Promise(r => setTimeout(r, 80 + Math.random() * 200)); // someone else opened it first: look again
    }
    return false;
  }
  async placePrivate(S, p) {
    for (let tries = 0; tries < 12 && S.alive; tries++) {
      const r = await this.bus.get(p.code);
      if (r) { if (await this.enter(S, p, r)) return true; if (!r.open) { S.close(4005, 'private game full or ending'); return true; } }
      else {
        if (this.rooms.size >= PER_MACHINE) return false;
        const room = new Room(randomUUID().slice(0, 8), { ...this.opts, bots: false }); if (await this.host(room, p.code)) { S.hosts = room; if (await this.enter(S, p, { id: room.id, host: this.id })) return true; }
      }
      await new Promise(r => setTimeout(r, 80 + Math.random() * 200));
    }
    return false;
  }
  async enter(S, p, r) {
    if (r.host === this.id) { const room = this.rooms.get(r.id); if (!room) return false; await room.ready; if (!S.alive || !room.join(S, p)) return false; S.room = room; return true; }
    if (!this.bus.remote) return false;
    let relay = this.relays.get(r.id); if (!relay) { relay = new Relay(this, r.id); this.relays.set(r.id, relay); }
    await relay.ready; return relay.join(S, p);
  }
  // ---------- running a match here ----------
  async host(room, slot) {
    const info = () => { const h = room.humans; return { id: room.id, host: this.id, t: h.t, p: h.p, open: room.sim ? room.joinable : true, ends: Date.now() + room.left * 1000 }; };
    if (!await this.bus.claim(slot, info())) return false;
    this.rooms.set(room.id, room);
    const inCh = `pocketmar:in:${room.id}`, far = new Map(); // machine id -> { out, seen, players }
    const flush = () => { for (const [inst, f] of far) if (f.out.length) { this.bus.pub(`pocketmar:out:${room.id}:${inst}`, pack(f.out)); f.out = []; } };
    room.ready = (async () => {
      await room.start();
      if (this.bus.remote) {
        room.onBroadcast = m => { for (const f of far.values()) f.out.push(['', m]); }; room.flush = flush;
        await this.bus.sub(inCh, buf => {
          const [[inst], ...msgs] = unpack(buf); let f = far.get(inst); if (!f) far.set(inst, f = { out: [], players: new Map() }); f.seen = Date.now();
          for (const [cid, text] of msgs) {
            let m; try { m = JSON.parse(text); } catch { continue; } const c = f.players.get(cid);
            if (m.t === 'join') { if (c) continue; const s = { remote: true, send: x => f.out.push([cid, x]), close: (code, why) => f.out.push([cid, JSON.stringify({ t: 'close', code, why })]) }; f.players.set(cid, s); if (!room.join(s, m)) { f.players.delete(cid); s.send(JSON.stringify({ t: 'no' })); } }
            else if (m.t === 'bye') { if (c) { room.leave(c); f.players.delete(cid); } } else if (c) room.input(c, m);
          }
        });
      }
    })();
    const beat = setInterval(() => {
      this.bus.refresh(slot, info()).catch(() => {});
      for (const [inst, f] of far) if (Date.now() - f.seen > SILENT) { for (const c of f.players.values()) room.leave(c); far.delete(inst); }
    }, 1000);
    room.onOver = () => { clearInterval(beat); this.bus.release(slot).catch(() => {}); }; // next match can open at once
    room.ended.then(() => { flush(); clearInterval(beat); this.rooms.delete(room.id); if (this.bus.remote) this.bus.unsub(inCh); });
    try { await room.ready; } catch (e) { clearInterval(beat); this.rooms.delete(room.id); await this.bus.release(slot); throw e; }
    await this.bus.refresh(slot, info());
    return true;
  }
}
class Relay { // players connected here whose match runs on another machine
  constructor(hub, room) {
    this.hub = hub; this.room = room; this.out = []; this.players = new Map(); this.seen = Date.now(); this.idle = 0; let n = 0;
    const ch = `pocketmar:out:${room}:${hub.id}`; this.ch = ch;
    this.ready = hub.bus.sub(ch, buf => {
      this.seen = Date.now();
      for (const [cid, m] of unpack(buf)) {
        if (typeof m === 'string' && m.startsWith('{"t":"over"')) this.seen = Date.now() + 8000; // results are up; the host has nothing more to say
        if (!cid) { for (const p of this.players.values()) if (p.in) p.S.send(m); continue; }
        const p = this.players.get(cid); if (!p) continue;
        if (typeof m === 'string' && !p.in) { if (m === '{"t":"no"}') { p.yes(false); continue; } p.in = true; p.yes(true); }
        if (typeof m === 'string' && m.startsWith('{"t":"close"')) { const x = JSON.parse(m); p.S.close(x.code, x.why); } else p.S.send(m);
      }
    });
    this.timer = setInterval(() => {
      if (this.out.length || ++n % 20 === 0) { hub.bus.pub(`pocketmar:in:${room}`, pack([[hub.id, ''], ...this.out])); this.out = []; }
      if (this.players.size) this.idle = 0; else if (++this.idle > 100) this.stop();
      if (this.players.size && Date.now() - this.seen > SILENT) { for (const p of this.players.values()) p.S.close(4001, 'match lost'); this.stop(); }
    }, 50);
  }
  join(S, p) {
    if (!this.players.size) this.seen = Date.now();
    return new Promise(res => {
      const e = { S, in: false, yes: ok => { clearTimeout(t); if (ok) S.relay = this; else this.players.delete(S.cid); res(ok); } }, t = setTimeout(() => { this.out.push([S.cid, '{"t":"bye"}']); e.yes(false); }, 2500);
      this.players.set(S.cid, e); this.out.push([S.cid, JSON.stringify({ t: 'join', ...p })]);
    });
  }
  drop(S) { this.players.delete(S.cid); this.out.push([S.cid, '{"t":"bye"}']); }
  stop() { clearInterval(this.timer); this.hub.relays.delete(this.room); this.hub.bus.unsub(this.ch); }
}
// one hub per process, even if the bundler loads this file twice
export const getHub = () => (globalThis.__pocketmarHub ||= (async () => new Hub(process.env.REDIS_URL ? await RedisBus.open(process.env.REDIS_URL) : new MemoryBus(), { match: +process.env.MATCH_SECONDS || MATCH }))().catch(e => { globalThis.__pocketmarHub = null; throw e; }));
