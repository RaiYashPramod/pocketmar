import assert from 'node:assert/strict';
import { createSim, DT } from '../lib/sim.js';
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
  assert.equal(s.stats.arrests, 1);
  s = await createSim({ ...quiet, npcs: 1, role: 'police' });
  put(s, s.player, 2, 30); put(s, s.chars[0], 2, 31); s.chars[0].task = { kind: 'stand', t: 99 };
  run(s, 1.5, () => { s.player.input.use = true; });
  assert.equal(s.player.trust, 85);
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
