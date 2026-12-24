import assert from 'node:assert/strict';
import { createSim, DT, RING, needle } from '../lib/sim.js';
const run = (s, sec, f) => { for (let i = 0; i < sec / DT; i++) { f?.(s); s.step(); } };
const quiet = { npcs: 0, thieves: 0, police: 0 };
const put = (s, c, x, z, yaw = 0) => { s.place(c, x, z); c.yaw = yaw; c.vx = c.vz = 0; };
const T = async (n, f) => { await f(); console.log('ok  ', n); };

await T('sprint into one person: both stumble, nobody falls; walking does nothing', async () => {
  for (const sprint of [true, false]) for (const seed of [1, 2, 3]) {
    const s = await createSim({ ...quiet, npcs: 1, role: 'thief', seed });
    const v = s.chars[0], p = s.player;
    put(s, p, 2, 30); put(s, v, 2, 36); v.task = { kind: 'stand', t: 99 };
    let trip = 0, me = 0, fell = false;
    run(s, sprint ? 1.8 : 4.5, () => { p.input.mz = 1; p.input.sprint = sprint; trip = Math.max(trip, v.trip); me = Math.max(me, p.trip); fell ||= v.state === 'down' || p.state === 'down'; });
    assert.equal(trip > 0, sprint); assert.equal(me > 0, sprint); assert(!fell);
  }
});
await T('two people: still up. Five in a row: I fall, crowd stays standing', async () => {
  for (const [n, falls] of [[2, false], [5, true]]) for (const seed of [1, 2, 3]) {
    const s = await createSim({ ...quiet, npcs: n, role: 'thief', seed });
    const p = s.player; put(s, p, 2, 24);
    for (let i = 0; i < n; i++) { put(s, s.chars[i], 2, 30 + i * 0.95); s.chars[i].task = { kind: 'stand', t: 99 }; }
    let me = false, them = 0;
    run(s, 2.6, () => { p.input.mz = p.z < 38 ? 1 : 0; p.input.sprint = true; me ||= p.state === 'down'; them = Math.max(them, s.chars.slice(0, n).filter(c => c.state === 'down').length); });
    assert.equal(me, falls, `${n} people seed ${seed}`); assert.equal(them, 0);
  }
});
await T('bridge: climb stairs, cross, come down on another platform; people below do not collide', async () => {
  const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
  const p = s.player, v = s.chars[0]; put(s, p, 4.5, -10); put(s, v, 14.5 - 6, -27.5); v.task = { kind: 'stand', t: 999 };
  const go = (mx, mz, sec) => run(s, sec, () => { p.input.mx = mx; p.input.mz = mz; });
  go(0, -1, 10); assert.equal(p.lv, 1); assert(Math.abs(p.y - 5.6) < 0.01, 'on deck ' + p.y);
  go(1, 0, 14.2); assert.equal(p.lv, 1); assert(Math.abs(p.x - 28.5) < 1.1, 'x ' + p.x); assert.equal(v.trip, 0);
  go(0, 1, 10); assert.equal(p.lv, 0); assert.equal(p.y, 0); assert(p.z > -14);
});
await T('NPC finds its way over the bridge; body falling on deck stays on deck', async () => {
  const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
  const v = s.chars[0]; put(s, v, 4.5, -20 + 7); const poi = s.P.wait.find(q => q.lv && q.x === 16);
  v.task = { kind: 'go', poi, t: 99 }; v.off = { x: 0, z: 0 };
  let up = false; run(s, 30, () => { up ||= v.lv === 1 && Math.hypot(v.x - 16, v.z + 27.5) < 2; }); assert(up, 'reached bridge');
  s.place(v, 16, -27.5, 1); s.knock(v, 5, 0); run(s, 4.5); assert.equal(v.lv, 1); assert(v.y > 5);
});
await T('steal from behind pays; being glanced at gets you grabbed; mashing frees you', async () => {
  const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
  const v = s.chars[0], p = s.player;
  put(s, v, 2, 30); put(s, p, 2, 29.1); v.task = { kind: 'stand', t: 99 }; v.purse = [['A', 100], ['B', 100], ['C', 100], ['D', 100], ['E', 100], ['F', 100]];
  let loot = 0;
  run(s, 6, () => { p.input.act = p.state === 'walk'; loot = Math.max(loot, p.loot); if (p.state === 'held') p.input.act = false; });
  assert(loot >= 100, 'got loot'); assert(s.stats.cries >= 1, 'greedy hold gets noticed');
});
await T('mash breaks the grab, not mashing means caught', async () => {
  for (const mash of [true, false]) {
    const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
    const v = s.chars[0], p = s.player;
    put(s, v, 2, 30); put(s, p, 2, 29); p.loot = 500; s.chor(v, p);
    let i = 0;
    run(s, 4.3, () => { p.input.dive = mash && i++ % 9 === 0; });
    assert.equal(!!p.result?.caught, !mash);
  }
});
await T('thief leaves by gate with loot = escape', async () => {
  const s = await createSim({ ...quiet, role: 'thief' });
  put(s, s.player, 0, 40); s.player.loot = 900;
  run(s, 2.5, () => { s.player.input.mz = 1; });
  assert.equal(s.stats.escaped, 900);
});
await T('police: tackle catches loaded thief; wrong search costs trust', async () => {
  let s = await createSim({ ...quiet, thieves: 1, role: 'police' });
  const p = s.player, t = s.chars.find(c => c.role === 'thief');
  put(s, p, 2, 30); put(s, t, 2, 32.5); t.loot = 700; t.brain.stand = 9; t.brain.t = 99;
  let first = true;
  run(s, 0.6, () => { p.input.dive = first; first = false; });
  assert(p.escort === t, "escort"); assert.equal(s.stats.arrests, 0, 'counts only once locked up');
  s = await createSim({ ...quiet, npcs: 1, role: 'police' });
  put(s, s.player, 2, 30); put(s, s.chars[0], 2, 31); s.chars[0].task = { kind: 'stand', t: 99 };
  run(s, 1.5, () => { s.player.input.use = true; });
  assert.equal(s.player.trust, 85);
});
await T('CCTV: circles hold only thieves with loot, off centre, gone after a few seconds, then cooldown', async () => {
  const s = await createSim({ ...quiet, thieves: 2, role: 'police' }), p = s.player, [a, b] = s.chars.filter(c => c.role === 'thief'); for (const t of [a, b]) { t.player = true; } put(s, p, 0, 34); put(s, a, 6, 30); put(s, b, -6, 30); a.loot = 500;
  p.input.k1 = true; run(s, 0.1); assert.equal(p.cctv.spots.length, 1); const d = Math.hypot(p.cctv.spots[0].x - a.x, p.cctv.spots[0].z - a.z); assert(d > 0 && d <= 5, `${d}`);
  run(s, 8.2); assert.equal(p.cctv, null); p.input.k1 = true; run(s, 0.1); assert.equal(p.cctv, null, 'cooldown'); assert.equal(a.heat, 0, 'never marks anyone');
});
await T('whistle: moving thief with loot is marked; one who freezes, is empty-handed or far away is not; crowd freezes', async () => {
  for (const [loot, move, x, hit] of [[500, 1, 4, true], [500, 0, 4, false], [0, 1, 4, false], [500, 1, 24, false]]) {
    const s = await createSim({ ...quiet, npcs: 1, thieves: 1, role: 'police' }), p = s.player, t = s.chars.find(c => c.role === 'thief'), n = s.chars.find(c => c.role === 'npc'); t.player = true; t.loot = loot; put(s, p, 0, 34); put(s, t, x, 30, Math.PI); put(s, n, -4, 34); n.task = { kind: 'go', poi: s.P.wait[0], t: 60 }; n.off = { x: 0, z: 0 };
    p.input.k2 = true; let heat = 0, walked = 0; run(s, 2.5, () => { t.input.mz = s.time > 0.6 ? -move : -1; heat = Math.max(heat, t.heat); if (s.time > 0.7) walked = Math.max(walked, n.speed); }); assert.equal(heat > 0, hit, `loot ${loot} move ${move} x ${x}`); assert(walked < 0.3, 'passenger stands');
  }
});
await T('search: one tap is enough; walking off cancels it', async () => {
  for (const away of [false, true]) {
    const s = await createSim({ ...quiet, thieves: 1, role: 'police' }), p = s.player, t = s.chars.find(c => c.role === 'thief'); t.player = true; t.loot = 500; put(s, p, 0, 30); put(s, t, 0, 31.1);
    p.input.tap = true; run(s, 0.3); assert(p.check, 'started'); if (away) put(s, p, 0, 20); run(s, 1.3); assert.equal(!!p.escort, !away);
  }
});
await T('floor scan: shows where loot was carried, not the last steps, not empty-handed walkers', async () => {
  const s = await createSim({ ...quiet, thieves: 2, role: 'police' }), p = s.player, [a, b] = s.chars.filter(c => c.role === 'thief'); a.player = b.player = true; a.loot = 500; put(s, p, 0, 26); put(s, a, 3, 34); put(s, b, -3, 34);
  run(s, 5, () => { a.input.mz = b.input.mz = -1; }); p.input.k3 = true; run(s, 0.05); const l = p.prints.list; assert(l.length >= 5, `${l.length}`); assert(l.every(q => Math.abs(q.x - 3) < 1)); assert(l.every(q => Math.hypot(q.x - a.x, q.z - a.z) > 2.5), 'no fresh steps');
  run(s, 12.2); assert(p.prints === null);
});
await T('locked gates hold a loaded thief, then open; the wait is shared by all police', async () => {
  const s = await createSim({ ...quiet, thieves: 1, police: 2, role: 'police' }), p = s.player, t = s.chars.find(c => c.role === 'thief'); t.player = true; t.loot = 500; put(s, t, s.P.gate[0].x, 41.5); put(s, p, 20, 10); for (const o of s.chars) if (o.role === 'police' && o !== p) { o.player = true; put(s, o, 24, 10); }
  p.input.k4 = true; run(s, 8, () => { t.input.mz = 1; }); assert.equal(s.stats.escaped, 0); assert(s.chars.filter(c => c.role === 'police').every(c => c.cd.gates > s.time)); run(s, 3, () => { t.input.mz = 1; }); assert.equal(s.stats.escaped, 500);
});
const nab = async (z = 31, extra = {}) => { // officer with a freshly caught thief carrying 500
  const s = await createSim({ ...quiet, thieves: 2, role: 'police', ...extra }), p = s.player, [t, pal] = s.chars.filter(c => c.role === 'thief'); t.player = pal.player = true; pal.input.mx = 0;
  put(s, p, 34, z); put(s, t, 34, z + 1.1); put(s, pal, 0, 0); t.loot = 500; p.input.tap = true; run(s, 1.3); assert(t.bust); assert(p.escort === t, "escort"); return { s, p, t, pal };
};
const toCell = (s, p, sec = 12) => run(s, sec, () => { const [x, z] = p.escort && !p.escort.bust ? s.navTo(p, s.P.cell[0]) : [0, 0]; p.input.mx = x; p.input.mz = z; });
await T('arrest: officer pins the thief from behind, cuffs click once, then they set off', async () => {
  const { s, p, t } = await nab(); let clicks = 0; const seen = () => { clicks += s.events.filter(e => e.type === 'cuff').length; s.events.length = 0; };
  run(s, 0.3); run(s, 0.3); assert(Math.hypot(p.x - t.x, p.z - t.z) < 0.6); assert.equal(p.yaw, t.yaw); assert((t.x - p.x) * Math.sin(p.yaw) + (t.z - p.z) * Math.cos(p.yaw) > 0); s.events.length = 0;
  run(s, 2, seen); seen(); assert.equal(clicks, 1); assert.equal(t.state, 'cuffed');
});
await T('arrest: thief is led to the cell, arrest and money count at the door, out again after the sentence', async () => {
  const { s, p, t } = await nab(20); const x = t.x, z = t.z; run(s, 1, () => { t.input.mz = 1; p.input.dive = true; p.input.mz = -1; }); p.input.dive = false; assert(Math.hypot(t.x - x, t.z - z) < 0.01, 'nobody moves during the arrest');
  assert.equal(s.stats.arrests, 0); let far = 0; run(s, 0.6); toCell(s, p, 1.5); far = Math.hypot(t.x - p.x, t.z - p.z); assert.equal(t.state, 'cuffed'); assert(far < 1.2, 'stays at the side ' + far); toCell(s, p);
  assert.equal(t.state, 'jailed'); assert.equal(s.stats.arrests, 1); assert.equal(s.stats.recovered, 500); assert.equal(p.arrests, 1); assert.equal(p.escort, null); const a = t.x; run(s, 5, () => { t.input.mz = -1; t.input.dive = true; }); assert.equal(t.x, a);
  run(s, 26); assert.notEqual(t.state, 'jailed'); run(s, 3.5); assert.equal(t.state, 'walk'); assert.equal(t.loot, 0);
});
await T('arrest: knocking the officer over frees the prisoner with the money; enough well-timed shoves floor the officer, more of them on a long walk; misses, early presses and lies do not', async () => {
  let { s, p, t } = await nab(); run(s, 2); assert.equal(t.state, 'cuffed'); s.knock(p, 4, 0); run(s, 0.1); assert.equal(t.state, 'walk'); assert.equal(t.loot, 500); assert(t.heat > 0); assert.equal(p.escort, null); assert.equal(s.stats.arrests, 0); run(s, 4); assert.equal(p.state, 'walk');
  const off = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180), on = (s, t) => s.time >= t.ring.t0 && off(needle(t.ring, s.time), t.ring.at) < t.ring.w / 2 - 6, wait = (s, t, hit) => { for (let i = 0; i < 600 && (s.time < t.ring.t0 || on(s, t) !== hit); i++) s.step(); }, press = (s, t, q) => { t.input.dive = true; t.input.ring = q; s.step(); };
  ({ s, p, t } = await nab()); run(s, 2); const need = t.ring.need, seen = []; assert.equal(need, RING.min, 'caught next to the station: the fewest'); let n = 0;
  while (t.state === 'cuffed' && n < 20) { const g = t.ring; seen.push([g.at, g.w, g.sp]); assert(g.w >= RING.w[0] && g.w <= RING.w[1] && Math.abs(g.sp) >= RING.sp[0] && Math.abs(g.sp) <= RING.sp[1]); wait(s, t, true); press(s, t, needle(t.ring, s.time)); n++; }
  assert.equal(n, need); assert.equal(t.state, 'walk'); assert.equal(t.loot, 500); assert.equal(p.state, 'down', 'officer on the floor'); assert.equal(p.escort, null); assert(new Set(seen.map(String)).size === seen.length, 'no two rings alike');
  ({ s, p, t } = await nab()); put(s, p, -30, 0); put(s, t, -30, 1.1); t.bust.x = t.x; t.bust.z = t.z; run(s, 2); assert.equal(t.state, 'cuffed'); assert(t.ring.need > need, 'far from the station: more shoves, ' + t.ring.need); const far = t.ring.need;
  assert(s.time < t.ring.t0); press(s, t, t.ring.at); assert.equal(t.ring.hits, 0, 'no ring yet, nothing happens'); wait(s, t, true); press(s, t, needle(t.ring, s.time)); assert.equal(t.ring.hits, 1); assert.equal(t.free, 1 / far); assert(t.ring.t0 > s.time + RING.gap[0] - 0.1, 'the next one takes a while');
  wait(s, t, true); press(s, t, needle(t.ring, s.time)); wait(s, t, true); press(s, t, needle(t.ring, s.time)); assert.equal(t.ring.hits, 3); wait(s, t, false); press(s, t, needle(t.ring, s.time)); assert.equal(t.ring.hits, 3 - RING.miss, 'a miss costs shoves');
  for (let i = 0; i < 40; i++) { wait(s, t, false); if (off(needle(t.ring, s.time), t.ring.at) > RING.lag + 10) break; s.step(); } press(s, t, t.ring.at); assert.equal(t.ring.hits, 0, 'claiming the needle was somewhere it was not'); run(s, 6); assert.equal(t.state, 'cuffed', 'doing nothing gets you nowhere');
  ({ s, p, t } = await nab()); run(s, 2); s.unseat(p); run(s, 0.1); assert.equal(t.state, 'walk', 'officer left the game'); 
});
await T('jailbreak: five loud seconds frees everybody; a stolen key is quick and silent; letting go starts over', async () => {
  for (const key of [false, true]) {
    const { s, p, t, pal } = await nab(31); run(s, 2); toCell(s, p); assert.equal(t.state, 'jailed'); put(s, p, -40, 30); p.input.mx = p.input.mz = 0; put(s, pal, 44.4, 31.4); pal.key = key; s.events.length = 0; const seen = new Set(), hold = () => { pal.input.act = true; for (const e of s.events.splice(0)) seen.add(e.type); };
    if (key) run(s, 0.8, hold); else { run(s, 3, hold); assert.equal(t.state, 'jailed'); pal.input.act = false; run(s, 0.1); run(s, 3, hold); assert.equal(t.state, 'jailed', 'started over'); run(s, 2.3, hold); }
    assert.equal(t.state, 'walk'); assert.equal(seen.has('alarm'), !key); assert.equal(pal.heat > 0, !key); assert.equal(pal.banked, 500); assert(!pal.key); assert(Math.hypot(t.x - 44.4, t.z - 31) < 4 && t.z < 32.8, 'outside the bars');
  }
});
await T('cell key: taken from behind an officer; from the front they feel it', async () => {
  for (const front of [false, true]) { const s = await createSim({ ...quiet, police: 1, role: 'thief' }), t = s.player, c = s.chars.find(c => c.role === 'police'); c.player = true; put(s, c, 0, 30, front ? Math.PI : 0); put(s, t, 0, 29.2); run(s, 2.8, () => { t.input.act = true; }); assert.equal(t.key, !front); assert.equal(t.heat > 0, front); assert.equal(c.state, 'walk'); }
});
await T('scan: coming close during a scan lights the thief up once, briefly; far away or empty-handed never', async () => {
  for (const [d, loot, want] of [[4, 300, true], [12, 300, false], [4, 0, false]]) { const s = await createSim({ ...quiet, thieves: 1, role: 'police' }), p = s.player, t = s.chars.find(c => c.role === 'thief'); t.player = true; t.loot = loot; put(s, p, 0, 30, Math.PI); put(s, t, 0, 30 - d); p.input.k3 = true; let on = 0, warned = false; run(s, 5, () => { if (p.lit) on++; if (s.events.splice(0).some(e => e.type === 'note' && e.id === t.id)) warned = true; }); assert.equal(on > 0, want); if (want) assert(on > 60 && on < 85, on); assert.equal(warned, loot > 0); }
});
await T('police presence resolves commotion', async () => {
  const s = await createSim({ ...quiet, role: 'police' });
  put(s, s.player, 2, 30); s.commotion(2, 31, 'x');
  run(s, 3.2);
  assert.equal(s.stats.resolved, 1);
});
await T('ladoos make people slip', async () => {
  const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
  const v = s.chars[0], p = s.player;
  put(s, p, 2, 30, Math.PI); p.input.k1 = true; run(s, 1.2);
  let slipped = false;
  const lad = s.props.filter(q => q.slip)[0].body.translation();
  put(s, v, lad.x - 1.5, lad.z); v.task = { kind: 'grab', x: lad.x + 3, z: lad.z, t: 9 };
  run(s, 2.5, () => { slipped ||= v.state === 'down'; });
  assert(slipped);
});
await T('ragdoll: joints hold together, body settles on floor, person gets up', async () => {
  const s = await createSim({ ...quiet, npcs: 1, role: 'thief' });
  const v = s.chars[0]; put(s, v, 2, 30); put(s, s.player, -20, 36); v.task = { kind: 'stand', t: 99 };
  s.knock(v, 7, 0);
  let gap = 0, top = 0;
  const d = (a, b) => { const p = a.translation(), q = b.translation(); return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); };
  const L = d(v.rag.armL, v.rag.foreL), K = d(v.rag.thighL, v.rag.shinL);
  run(s, 4, () => { if (!v.rag) return; gap = Math.max(gap, Math.abs(d(v.rag.armL, v.rag.foreL) - L), Math.abs(d(v.rag.thighL, v.rag.shinL) - K)); for (const k in v.rag) { const y = v.rag[k].translation().y; assert(y > -0.1, k + ' through floor ' + y); top = Math.max(top, y); } });
  assert(gap < 0.12, 'joint gap ' + gap); assert(top < 4, 'exploded ' + top); assert.equal(v.state, 'walk'); assert(v.x > 3, 'was thrown');
});
await T('reversing at sprint skids instead of flipping instantly', async () => {
  const s = await createSim({ ...quiet, role: 'thief' });
  const p = s.player; put(s, p, 2, 26); let skid = false;
  run(s, 1.2, () => { p.input.mz = 1; p.input.sprint = true; });
  const v0 = p.vz, z0 = p.z; run(s, 0.1, () => { p.input.mz = -1; skid ||= p.skid > 0; });
  assert(v0 > 6 && skid && p.vz > 2 && p.z > z0); run(s, 0.6, () => { p.input.mz = -1; }); assert(p.vz < -3);
});
await T('shoving someone floors them, not you', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const shove of [true]) {
    const s = await createSim({ ...quiet, npcs: 1, role: 'thief', seed });
    const v = s.chars[0], p = s.player; put(s, p, 2, shove ? 29 : 25); put(s, v, 2, 30); v.task = { kind: 'stand', t: 99 };
    let hit = false, self = false, i = 0;
    run(s, 1.6, () => { if (shove) p.input.dive = i++ === 2; else { p.input.mz = 1; p.input.sprint = true; } hit ||= v.state === 'down'; self ||= p.state === 'down'; });
    assert(hit, 'victim falls'); assert(!self, 'attacker stays up, seed ' + seed);
  }
});
await T('blend in: a wanted thief is forgotten 3 times faster standing casual or sitting on a bench; moving ends it', async () => {
  const left = async (prep, sec = 2) => { const s = await createSim({ ...quiet, role: 'thief' }), p = s.player; put(s, p, 2, 30); p.idle = 0; await prep?.(s, p); p.heat = 9; run(s, sec); return [p.heat, s, p]; };
  const [plain] = await left(), [casual] = await left((s, p) => { p.idle = 2; });
  assert(Math.abs(plain - 7) < 0.1, 'plain ' + plain); assert(Math.abs(casual - 3) < 0.1, 'casual ' + casual);
  const [sat, s, p] = await left((s, p) => { const b = s.P.seat.find(q => !q.lv); put(s, p, b.x + 0.6, b.z); run(s, 0.1); assert.equal(p.useLabel, 'Sit down'); p.input.tap = true; run(s, 0.3); assert.equal(p.task?.kind, 'sit'); });
  assert(Math.abs(sat - 3) < 0.1, 'sitting ' + sat); assert.equal(p.useLabel, 'Stand up');
  run(s, 0.5, () => { p.input.mz = 1; }); assert.equal(p.task, null); const h = p.heat; run(s, 1, () => { p.input.mz = 1; }); assert(Math.abs(h - p.heat - 1) < 0.05, 'walking: normal speed again');
});
await T('fake accusation: the passenger in front gets the police on them, the crowd turns, a wanted thief is not believed', async () => {
  const s = await createSim({ ...quiet, npcs: 4, police: 1, role: 'thief' }), p = s.player, [v, ...crowd] = s.chars.filter(c => c.role === 'npc'), cop = s.chars.find(c => c.role === 'police');
  put(s, p, 2, 30); put(s, v, 2, 32.5); v.task = { kind: 'stand', t: 99 }; crowd.forEach((c, i) => { put(s, c, 5 + i, 34); c.task = { kind: 'stand', t: 99 }; }); put(s, cop, 2, 42, Math.PI);
  p.input.k3 = true; s.step(); assert(v.accused > s.time, 'accused'); assert.equal(p.heat, 0, 'the accuser is not marked'); assert(!s.marks(cop).includes(p)); assert.equal(p.emote.id, 1); assert(p.cd.accuse > s.time + 39); assert(s.events.some(e => e.type === 'chor' && e.id === p.id));
  assert(crowd.every(c => c.task.kind === 'gawk'), 'crowd looks'); let chased = false; run(s, 1.5, () => { chased ||= cop.brain.target === v; }); assert(chased, 'constable goes for the passenger'); assert(s.marks(cop).includes(v) || !s.sees(cop, v, 26));
  const t = await createSim({ ...quiet, npcs: 1, role: 'thief' }), q = t.player, w = t.chars.find(c => c.role === 'npc'); put(t, q, 2, 30); put(t, w, 2, 32); w.task = { kind: 'stand', t: 99 }; q.heat = 5; q.input.k3 = true; t.step(); assert(!w.accused); assert(!q.cd.accuse);
});
await T('bribe: half the loot buys freedom if the officer takes it; ignored, refused by bots, and only once per arrest', async () => {
  const setup = async () => { const s = await createSim({ ...quiet, thieves: 1, role: 'police' }), p = s.player, t = s.seat('thief'); put(s, p, 2, 30); put(s, t, 2, 31); t.loot = 400; s.caught(t, p, 'search'); run(s, 2.3); assert.equal(t.state, 'cuffed'); t.input.tap = true; s.step(); assert.equal(t.offer.amt, 200); return [s, p, t]; };
  let [s, p, t] = await setup(); s.step(); assert.equal(p.useLabel, 'Take the bribe: ₹200'); p.input.tap = true; s.step();
  assert.deepEqual([t.state, t.loot, p.bribes, p.escort, s.stats.arrests, t.heat], ['walk', 200, 200, null, 0, 0]); assert(s.events.some(e => e.type === 'bribe'));
  s.caught(t, p, 'search'); assert.equal(t.state, 'walk', 'two seconds of grace'); run(s, 2.2); s.caught(t, p, 'search'); assert.equal(t.state, 'held');
  [s, p, t] = await setup(); run(s, 5.2); assert.equal(t.offer, null); assert.equal(t.state, 'cuffed'); t.input.tap = true; s.step(); assert.equal(t.offer, null, 'one offer per arrest'); assert(!p.bribes);
  const b = await createSim({ ...quiet, police: 1, role: 'thief' }), me = b.player, cop = b.chars.find(c => c.role === 'police'); put(b, me, 2, 30); put(b, cop, 2, 29); me.loot = 400; b.caught(me, cop, 'search'); run(b, 2.3, () => { cop.trip = 0; }); assert.equal(me.state, 'cuffed'); me.input.tap = true; b.step(); assert.equal(me.offer, null); assert.equal(me.bribed, true);
});
await T('gestures: seen once, not spammable; the taunt roots you for a second', async () => {
  const s = await createSim({ ...quiet, role: 'thief' }), p = s.player; put(s, p, 2, 30);
  p.input.emote = 3; s.step(); assert.equal(p.emote.id, 3); assert.equal(s.events.filter(e => e.type === 'emote' && e.n === 3).length, 1); const at = p.emote.at; p.input.emote = 2; s.step(); assert.equal(p.emote.at, at, 'still busy');
  const z = p.z; run(s, 0.8, () => { p.input.mz = 1; }); assert(Math.abs(p.z - z) < 0.05, 'rooted'); run(s, 1, () => { p.input.mz = 1; }); assert(p.z - z > 1, 'walks again');
  p.input.emote = 9; s.step(); assert.equal(p.emote.id, 3, 'nonsense ignored'); p.input.emote = 4; s.step(); assert.equal(p.emote.id, 4);
});
