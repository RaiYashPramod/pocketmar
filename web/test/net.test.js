import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Hub, MemoryBus, RedisBus, pack, unpack } from '../lib/hub.js';
import { RemoteSim } from '../lib/remote.js';
import { decode, DT } from '../lib/net.js';
import { needle } from '../lib/sim.js';
import { fakeRedis } from './fake-redis.js';
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (f, what, ms = 6000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out: ' + what); await wait(20); } };
const only = process.argv[2]; // part of a test name, to run just that one
const T = async (n, f) => { if (only && !n.includes(only)) return; await f(); console.log('ok  ', n); };
let tok = 0;
class Player { // a browser without the pictures; lag is one way, milliseconds
  constructor(hub, role, { lag = 0, token = 'test-token-' + ++tok, room = '', code = '', name = 'P' + tok } = {}) {
    const ws = this.ws = new EventEmitter(); Object.assign(ws, { readyState: 1, bufferedAmount: 0 }); this.token = token; this.raw = []; this.bytes = 0; this.done = false;
    const later = f => (lag ? setTimeout(f, lag) : queueMicrotask(f));
    ws.send = m => { this.bytes += m.length; later(() => this.got(m)); }; ws.close = code => { if (ws.readyState === 1) { ws.readyState = 3; this.code = code; ws.emit('close'); } };
    this.say = m => later(() => ws.emit('message', Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)), false));
    hub.accept(ws, () => { this.done = true; }); this.say({ t: 'hi', name, role, token, room, code });
  }
  got(m) {
    if (typeof m !== 'string') { this.snaps = (this.snaps || 0) + 1; this.sim?.snapshot(m.buffer.slice(m.byteOffset, m.byteOffset + m.length)); return; }
    this.raw.push(m); const j = JSON.parse(m); if (j.t === 'welcome') { this.welcome = j; this.sim = new RemoteSim(j); this.sim.send = x => this.say(x); this.run(); } else if (j.t === 'over') { this.over = j; this.sim.message(j); } else this.sim?.message(j);
  }
  run() { let last = performance.now(), acc = 0; this.timer = setInterval(() => { const n = performance.now(); acc = Math.min(acc + (n - last) / 1000, 0.1); last = n; while (acc >= DT) { this.keys?.(this.sim); this.sim.step(); acc -= DT; } this.sim.frame(0.016); this.each?.(this.sim); }, 8); }
  quit() { clearInterval(this.timer); this.ws.close(1000); }
}
const inHub = (hub, p) => { for (const r of hub.rooms.values()) { const s = r.seats.get(p.token); if (s) return { room: r, seat: s, c: s.c }; } };

await T('messages for many players survive packing', async () => {
  const m = [['', Buffer.from([1, 2, 255])], ['abc', '{"x":"भीड़"}'], ['', '']]; assert.deepEqual(unpack(pack(m)), m);
});
await T('one machine: join, see the crowd, nothing reveals who is a thief', async () => {
  const hub = new Hub(new MemoryBus()), cop = new Player(hub, 'police'), thief = new Player(hub, 'thief');
  await until(() => cop.snaps > 5 && thief.snaps > 5, 'snapshots'); await wait(400);
  assert.equal(hub.rooms.size, 1, 'both in one match'); const { room } = inHub(hub, thief), t = inHub(hub, thief).c, sim = room.sim;
  const L = cop.welcome.looks; assert.equal(L.length, sim.chars.length); assert.deepEqual(new Set(L.map(l => l[4])), new Set([0, 1, 2]));
  assert.equal(L.filter(l => l[4] === 1).length, sim.chars.filter(c => c.role === 'police').length, 'only police are marked');
  const at = c => cop.sim.chars[room.net[c.id]]; let near = 0, all = 0; for (const c of sim.chars) if (c.state === 'walk') { all++; if (Math.hypot(at(c).x - c.x, at(c).z - c.z) < 1) near++; } assert(near / all > 0.97, `${near}/${all} people in the right place`);
  t.steal = null; sim.emit('loot', t, 'Wallet ₹500'); await wait(300);
  assert(thief.raw.some(m => m.includes('Wallet ₹500')), 'thief hears own theft'); assert(!cop.raw.some(m => m.includes('Wallet ₹500')), 'police must not'); assert(!cop.raw.some(m => m.includes('"mates"') && m.includes(room.net[t.id] + ',"')), 'police must not get thief names');
  for (const [p, role] of [[thief, 'thief'], [cop, 'police']]) for (const m of p.raw.map(x => JSON.parse(x)).filter(m => m.t === 'mates')) { assert(m.list.length > 1); for (const [n] of m.list) assert.equal(sim.chars.find(c => room.net[c.id] === n).role, role, 'team list holds own side only'); }
  assert(!thief.done); cop.quit(); thief.quit(); await wait(50); room.finish(); await room.ended; await wait(20); assert(thief.done && cop.done, 'connections released'); assert.equal(hub.rooms.size, 0);
});
await T('nonsense input is ignored', async () => {
  const hub = new Hub(new MemoryBus()), p = new Player(hub, 'thief'); await until(() => p.snaps > 2, 'join');
  for (const m of ['{', 'null', '[]', '5', { t: 'i', s: 'x' }, { t: 'i', s: 1e9, x: 1e99, z: NaN, k: 'boo' }, { t: 'i', s: 1e9 + 1, x: { a: 1 }, k: -1 }, { t: 'hi', name: '<b>' }]) p.say(m);
  await wait(300); const { c, room } = inHub(hub, p); assert(Number.isFinite(c.x + c.z) && Math.abs(c.input.mx) <= 1); assert(!room.over);
  const q = new Player(hub, 'police', { name: '<img onerror=1>लम्बा नाम बहुत' }); await until(() => q.snaps > 2, 'join 2'); assert(!/[<>=]/.test(inHub(hub, q).seat.name)); p.quit(); q.quit(); room.finish();
});
await T('own movement under 80 ms lag each way: starts at once, stays close to the server', async () => {
  const hub = new Hub(new MemoryBus()), p = new Player(hub, 'thief', { lag: 80 }); await until(() => p.sim?.auto, 'control'); const { c, room } = inHub(hub, p);
  room.sim.place(c, 2, 38); for (const o of room.sim.chars) if (o !== c && o.z > 30) room.sim.place(o, o.x, 5); await wait(500);
  let dir = 1, n = 0, sum = 0, big = 0, jump = 0, lx = null, lz; p.keys = s => { const i = s.player.input; i.mx = dir; i.mz = 0; i.sprint = true; }; const x0 = p.sim.player.x; await wait(150); assert(p.sim.player.x - x0 > 0.15, 'moved before any answer could arrive');
  p.each = s => { const m = s.player; if (!s.auto) { lx = null; return; } const X = m.x + s.ex, Z = m.z + s.ez; if (lx !== null) jump = Math.max(jump, Math.hypot(X - lx, Z - lz)); lx = X; lz = Z; const h = s.hist.find(h => h.n === s.priv.a + s.priv.g - 1); if (h && h !== p.lh) { p.lh = h; const e = Math.hypot(h.x - s.priv.x, h.z - s.priv.z); n++; sum += e; if (e > 0.6) big++; } };
  for (let i = 0; i < 6; i++) { dir = -dir; await wait(700); }
  console.log(`      average error ${(sum / n * 100).toFixed(1)} cm over ${n} checks, above 60 cm: ${big}, largest single-frame jump ${(jump * 100).toFixed(0)} cm`); assert(sum / n < 0.3 && jump < 0.8); p.quit(); room.finish();
});
await T('drop and rejoin: same person, same money', async () => {
  const hub = new Hub(new MemoryBus()), p = new Player(hub, 'thief'), o = new Player(hub, 'police'); await until(() => p.snaps > 2 && o.snaps > 2, 'join'); const { c, room } = inHub(hub, p); room.sim.place(c, 10, 30); /* not at the gate, or the bot walks out with it */ c.loot = 700; c.banked = 1200; p.quit(); await wait(200); assert.equal(c.player, false, 'bot covers');
  c.state === 'walk' && (c.loot = 700); const q = new Player(hub, 'thief', { token: p.token, room: room.id }); await until(() => q.snaps > 2, 'rejoin'); assert.equal(inHub(hub, q).c, c); assert.equal(q.welcome.role, 'thief'); assert.equal(c.banked, 1200); assert(c.player); q.quit(); o.quit(); room.finish();
});
await T('16 players fit, the 17th opens another match', async () => {
  const hub = new Hub(new MemoryBus()), ps = Array.from({ length: 16 }, (_, i) => new Player(hub, i % 3 ? 'thief' : 'police')); await until(() => ps.every(p => p.welcome), 'all in'); assert.equal(hub.rooms.size, 1); assert.equal(new Set(ps.map(p => p.welcome.me)).size, 16);
  const x = new Player(hub, 'thief'); await until(() => x.welcome, '17th'); assert.equal(hub.rooms.size, 2); const s = await hub.status(); assert.equal(s.matches.length, 2); for (const p of [...ps, x]) p.quit(); for (const r of [...hub.rooms.values()]) r.finish();
});
await T('two machines through Redis: one match, hidden handover, match end, host dying', async () => {
  const R = process.env.TEST_REDIS ? { url: process.env.TEST_REDIS } : await fakeRedis(), A = new Hub(await RedisBus.open(R.url), { match: 14 }), B = new Hub(await RedisBus.open(R.url), { match: 14 });
  const a = new Player(A, 'thief'), b = new Player(B, 'police'), b2 = new Player(B, 'thief'); await until(() => a.snaps > 3 && b.snaps > 3 && b2.snaps > 3, 'all three');
  assert.equal(A.rooms.size + B.rooms.size, 1, 'one match, not two'); const H = A.rooms.size ? A : B, far = H === A ? b : a; assert.equal(a.welcome.room, b.welcome.room);
  const { c, room } = inHub(H, far); far.keys = s => { s.player.input.mz = -1; }; const z = c.z; await wait(1200); assert(c.z < z - 0.8, 'player on the other machine walks'); const s = await A.status(); assert.deepEqual([s.thieves, s.police], [2, 1]);
  if (R.log) { const c0 = R.log.cmds, y0 = R.log.bytes; await wait(2000); console.log(`      Redis traffic: ${((R.log.cmds - c0) / 2).toFixed(0)} commands and ${((R.log.bytes - y0) / 2048).toFixed(0)} KB per second`); }
  await until(() => far.over && a.over, 'result', 15000); assert(far.over.board.length === 3); const slots = await H.bus.slots(); assert(slots.every(x => !x), 'slot free for the next match');
  a.quit(); b.quit(); b2.quit(); const d = new Player(A, 'thief'), e = new Player(B, 'thief'); await until(() => d.snaps > 3 && e.snaps > 3, 'next match'); assert.notEqual(d.welcome.room, room.id);
  const h2 = A.rooms.has(d.welcome.room) ? A : B, other = h2 === A ? e : d; for (const r of h2.rooms.values()) clearInterval(r.timer); h2.bus.pub = () => {}; await until(() => other.code === 4001, 'told that the match is lost', 9000);
});
await T('private game: only people with the code get in, on any machine', async () => {
  const R = process.env.TEST_REDIS ? { url: process.env.TEST_REDIS } : await fakeRedis(), A = new Hub(await RedisBus.open(R.url), { match: 12 }), B = new Hub(await RedisBus.open(R.url), { match: 12 }), code = 'K7M2P';
  const a = new Player(A, 'thief', { code }), b = new Player(B, 'police', { code: 'k7m2p' }), pub = new Player(A, 'thief'), wrong = new Player(B, 'thief', { code: 'K7M2Q' }); await until(() => [a, b, pub, wrong].every(p => p.snaps > 3), 'all in');
  assert.equal(a.welcome.room, b.welcome.room, 'friends together'); assert.equal(new Set([a, pub, wrong].map(p => p.welcome.room)).size, 3, 'strangers elsewhere');
  await wait(2500); // counts are published on a heartbeat
  const s = await A.status(); assert.equal(s.matches.length, 1, 'public list hides private games'); assert.deepEqual([s.thieves, s.police], [1, 0]); const mine = await B.status(code); assert.deepEqual([mine.thieves, mine.police], [1, 1]);
  await until(() => a.over && b.over, 'result', 15000); a.quit(); b.quit(); const c = new Player(B, 'thief', { code }); await until(() => c.snaps > 3, 'same code, next match'); assert.notEqual(c.welcome.room, a.welcome.room); for (const p of [c, pub, wrong]) p.quit();
});
await T('private game has no bots; leaving never hands you to one; all 16 may pick the same side', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'N2B3T', a = new Player(H, 'thief', { code }); await until(() => a.snaps > 3, 'in');
  const room = [...H.rooms.values()][0], sim = room.sim; assert(sim.chars.length <= 255); assert.deepEqual(sim.counts(), { thief: 1, police: 0 });
  const b = new Player(H, 'police', { code }); await until(() => b.snaps > 3, 'police in'); assert.deepEqual(sim.counts(), { thief: 1, police: 1 });
  const c = [...room.seats.values()].find(s => s.c.role === 'thief').c; a.quit(); await wait(400); const x = c.x, z = c.z; await wait(2500); assert(Math.hypot(c.x - x, c.z - z) < 1, 'left player stands still');
  const more = Array.from({ length: 14 }, () => new Player(H, 'thief', { code })); await until(() => more.every(p => p.snaps > 3), 'all in'); assert.deepEqual(sim.counts(), { thief: 15, police: 1 });
  room.seats.forEach(s => { if (!s.client) s.away = 30; }); await until(() => sim.counts().thief === 14, 'empty seat cleared'); assert(sim.chars.filter(k => k.role !== 'npc' && k.role !== 'cow' && k.state !== 'gone').every(k => k.player), 'only people'); for (const p of [b, ...more]) p.quit();
});
await T('police powers over the network: officer gets rough circles without names, thief only gets the whistle warning', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'P4W5R', got = { a: [], b: [] }, a = new Player(H, 'thief', { code }), b = new Player(H, 'police', { code }); await until(() => a.snaps > 3 && b.snaps > 3, 'in');
  const room = [...H.rooms.values()][0], find = r => [...room.seats.values()].find(s => s.c.role === r), t = find('thief'), p = find('police'); room.sim.place(p.c, 0, 34); room.sim.place(t.c, 4, 32); t.c.loot = 300;
  for (const [k, s] of [['a', t], ['b', p]]) { const f = s.client.send.bind(s.client); s.client.send = m => { if (typeof m === 'string' && m.startsWith('{"t":"me"')) got[k].push(JSON.parse(m)); f(m); }; }
  room.input(p.client, { t: 'i', s: 1e6, x: 0, z: 0, k: 16 | 32 }); await wait(1000);
  const m = got.b.find(m => m.cam); assert(m, 'circles arrive'); assert.equal(m.cam[1].length, 1); assert.equal(m.cam[1][0].length, 3, 'position only'); assert(got.a.every(m => !m.cam)); t.c.trail = [{ t: room.sim.time - 4, x: 3, y: 0, z: 33, yaw: 0, lv: 0 }]; room.input(p.client, { t: 'i', s: 1e6 + 1, x: 0, z: 0, k: 128 | 256 | 4 }); room.input(p.client, { t: 'i', s: 1e6 + 2, x: 0, z: 0, k: 0 }); await wait(500); assert.equal(got.b.filter(m => m.fp).length, 1, 'footprints sent once'); assert.equal(got.b.find(m => m.fp)[ 'fp'][5].length, 1); assert(got.a.every(m => !m.fp)); assert(b.sim?.gatesShut !== 0); assert(room.sim.gatesShut > room.sim.time, 'gates'); assert(got.a.some(m => m.wh)); assert(got.b.every(m => !m.wh), 'officer is not told who was in range'); a.quit(); b.quit();
});
await T('arrest over the network: both sides see names and money, only the officer gets the arrest note', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'A7R3S', got = { a: [], b: [], ev: [] }, a = new Player(H, 'thief', { code, name: 'Meena' }), b = new Player(H, 'police', { code, name: 'Raju' }); await until(() => a.snaps > 3 && b.snaps > 3, 'in');
  const room = [...H.rooms.values()][0], find = r => [...room.seats.values()].find(s => s.c.role === r), t = find('thief'), p = find('police'); t.c.loot = 300;
  for (const [k, s] of [['a', t], ['b', p]]) { const f = s.client.send.bind(s.client); s.client.send = m => { if (typeof m === 'string') { const j = JSON.parse(m); if (j.t === 'me') got[k].push(j); if (j.t === 'ev' && k === 'a') got.ev.push(...j.ev); } f(m); }; }
  room.sim.caught(t.c, p.c, 'tackle'); await wait(400); const r = got.a.find(m => m.bu); assert(r); assert.deepEqual([r.res.caught, r.res.loot, r.res.how, r.res.by], [true, 300, 'tackle', 'Raju']); room.sim.place(p.c, 44, 31); t.c.bust.t = 0.01; await wait(700); assert(got.a.some(m => m.s === 'jailed')); assert(got.b.some(m => m.es)); assert.equal(a.sim?.player.state ?? 'jailed', 'jailed');
  const e = got.ev.find(e => e.type === 'caught'); assert.deepEqual([e.by, e.who, e.loot], ['Raju', 'Meena', 300]); assert.equal(got.b.flatMap(m => m.ev || []).filter(e => e.type === 'arrest' && e.who === 'Meena').length, 1); assert.equal(got.a.flatMap(m => m.ev || []).filter(e => e.type === 'arrest').length, 0); assert.deepEqual(room.jail(), [1, Math.ceil(t.c.t)]);
  room.sim.events.push({ type: 'breakout', id: t.c.id, x: 44, y: 0, z: 31, quiet: true, n: 1 }); await wait(150); const o = got.ev.find(e => e.type === 'breakout'); assert.equal(o.who, 'Meena'); assert.equal(o.id, undefined, 'does not point at the person who opened it'); a.quit(); b.quit();
});
await T('gestures and bribes over the network: everyone sees the gesture, only the officer sees the offer, the money moves', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'B7R3B', got = { a: [], b: [], ev: [] }, a = new Player(H, 'thief', { code, name: 'Meena' }), b = new Player(H, 'police', { code, name: 'Raju' }); await until(() => a.snaps > 3 && b.snaps > 3, 'in');
  const room = [...H.rooms.values()][0], find = r => [...room.seats.values()].find(s => s.c.role === r), t = find('thief'), p = find('police');
  for (const [k, s] of [['a', t], ['b', p]]) { const f = s.client.send.bind(s.client); s.client.send = m => { if (typeof m === 'string') { const j = JSON.parse(m); if (j.t === 'me') got[k].push(j); if (j.t === 'ev' && k === 'a') got.ev.push(...j.ev); } f(m); }; }
  const once = (pl, f) => { let n = 0; pl.keys = s => { if (!n++) f(s.player.input); }; }, notes = k => got[k].flatMap(m => m.ev || []).filter(e => e.type === 'note').map(e => e.text);
  room.sim.place(t.c, 0, 30); room.sim.place(p.c, 1, 30); once(a, i => { i.emote = 2; }); await until(() => b.sim.chars[a.welcome.me].emote?.id === 2, 'police see the shrug'); assert.equal(a.sim.player.emote.id, 2);
  t.c.loot = 300; room.sim.caught(t.c, p.c, 'search'); t.c.bust.t = 0.01; await until(() => got.a.some(m => m.s === 'cuffed' && m.bo), 'cuffed, may offer'); assert.equal(got.a.at(-1).rg.length, 6); assert(got.a.at(-1).rg[5] >= 3); assert.equal(got.b.at(-1).rg, undefined, 'the ring is the thief\'s business');
  let shoved = false; a.keys = s => { const g = s.player.ring, n = g && needle(g, s.time); if (g && !shoved && s.time > g.t0 + 0.05 && Math.abs(((n - g.at) % 360 + 540) % 360 - 180) < g.w / 2 - 8) { shoved = true; s.player.input.dive = true; s.player.input.ring = n; } }; await until(() => got.a.at(-1).rg?.[4] === 1, 'a well-timed Space on the browser counts on the server'); once(a, i => { i.tap = true; });
  await until(() => got.b.some(m => m.u === 'Take the bribe: ₹150'), 'officer sees the offer'); assert(notes('b').some(n => n.includes('₹150'))); assert(notes('a').some(n => n.startsWith('Offered'))); assert(!got.ev.some(e => e.type === 'note'), 'nobody else is told'); assert(got.a.at(-1).bo === undefined, 'one offer');
  once(b, i => { i.tap = true; }); await until(() => got.ev.some(e => e.type === 'bribe'), 'taken'); await wait(150); assert.deepEqual([got.a.at(-1).s, got.a.at(-1).loot, got.b.at(-1).bb, got.b.at(-1).ar, got.b.at(-1).es], ['walk', 150, 150, 0, undefined]); a.quit(); b.quit();
});
await T('coming back on the other side works; coming back on the same side keeps the person', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'S7D3S', token = 'switching-sides-1', a = new Player(H, 'thief', { code, token }); await until(() => a.snaps > 3, 'in'); const me = a.welcome.me; a.quit(); await wait(100);
  const b = new Player(H, 'thief', { code, token }); await until(() => b.snaps > 3, 'back'); assert.equal(b.welcome.me, me); // b stays connected: on a refresh the new line opens before the old one closes
  const c = new Player(H, 'police', { code, token }); await until(() => c.snaps > 3, 'police'); assert.equal(c.welcome.role, 'police'); assert.deepEqual([...H.rooms.values()][0].sim.counts(), { thief: 0, police: 1 }); b.quit(); await wait(100); assert.equal([...H.rooms.values()][0].humans.p, 1, 'old line closing late changes nothing'); c.quit();
});
await T('voice: setup is passed on only between people who switched it on; you hear everyone nearby, thief or police, and see who is speaking; never in public games', async () => {
  const H = new Hub(new MemoryBus(), { match: 60 }), code = 'V7C3S', ps = ['thief', 'police', 'police'].map((r, i) => new Player(H, r, { code, name: 'N' + i })), [a, b, c] = ps; await until(() => ps.every(p => p.snaps > 3), 'in');
  const last = (p, t) => p.raw.map(x => JSON.parse(x)).filter(m => m.t === t).at(-1); a.say({ t: 'rtc', on: 1 }); b.say({ t: 'rtc', on: 1 }); await wait(100); const va = last(a, 'voice'), vb = last(b, 'voice'); assert.deepEqual(va.list, [[vb.me, 'N1']]); assert.equal(last(c, 'voice'), undefined);
  a.say({ t: 'rtc', to: vb.me, d: { type: 'offer', sdp: 'x', extra: 1 } }); a.say({ t: 'rtc', to: vb.me, d: { type: 'offer', sdp: 'y'.repeat(13000) } }); c.say({ t: 'rtc', to: vb.me, d: { type: 'offer', sdp: 'z' } }); await wait(100); assert.deepEqual(b.raw.map(x => JSON.parse(x)).filter(m => m.t === 'rtc'), [{ t: 'rtc', from: va.me, name: 'N0', d: { type: 'offer', sdp: 'x' } }]);
  const A = inHub(H, a), B = inHub(H, b); A.room.sim.place(A.c, 0, 30); A.room.sim.place(B.c, 5, 30); await wait(250); assert.deepEqual([last(b, 'me').vo?.[0][0], last(b, 'me').vo[0][4]], [va.me, 0], 'police hear a silent thief nearby: the line is open'); assert.deepEqual([last(a, 'me').vo?.[0][0], last(a, 'me').vo[0][4]], [vb.me, 0], 'and the thief hears the police');
  a.keys = s => { s.player.input.talk = true; }; await wait(300); assert.equal(last(b, 'me').vo[0][4], 1, 'speaking'); assert(Math.abs(last(b, 'me').vo[0][1]) < 1); assert.equal(last(a, 'me').vo[0][4], 0); assert.equal(last(c, 'me').vo, undefined);
  A.room.sim.place(B.c, 30, 20); await wait(250); assert.equal(last(b, 'me').vo, undefined, 'too far'); a.quit(); await wait(100); assert.deepEqual(last(b, 'voice').list, []); b.quit(); c.quit();
  const P = new Hub(new MemoryBus(), { match: 60 }), d = new Player(P, 'thief'); await until(() => d.snaps > 3, 'public'); d.say({ t: 'rtc', on: 1 }); await wait(100); assert.equal(last(d, 'voice'), undefined); d.quit();
});
await T('cost of a match with 8 players', async () => {
  const hub = new Hub(new MemoryBus()), ps = Array.from({ length: 8 }, (_, i) => new Player(hub, i % 2 ? 'thief' : 'police')); await until(() => ps.every(p => p.snaps > 3), 'in'); for (const p of ps) clearInterval(p.timer); const room = [...hub.rooms.values()][0];
  let ms = 0, n = 0; const st = room.step.bind(room); room.step = () => { const t = performance.now(); st(); ms += performance.now() - t; n++; }; const b0 = ps[0].bytes, t0 = performance.now(); await wait(5000); const s = (performance.now() - t0) / 1000;
  console.log(`      ${(n / s).toFixed(1)} steps/s, ${(ms / n).toFixed(2)} ms each = ${(ms / s / 10).toFixed(0)}% of one core here, ${((ps[0].bytes - b0) / s / 1024).toFixed(0)} KB/s to each player`); assert(n / s > 57);
});
process.exit(0);
