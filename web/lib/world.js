// Station layout + navigation grid. Units are metres. No rendering, no physics engine.
export const W = { x0: -48, x1: 48, z0: -72, z1: 44 };
export const TRACKS = [-36, -12, 12, 36];
export const TRACK_HALF = 3;
export const TRAIN = { z0: -70, z1: -6 };
export const DOORS = [-37, -41, -53]; // coach doors; the engine stands at the concourse end
export const GATES = [-30, 0, 30];
export const GATE_HALF = 3;

export const obstacles = [];
const ob = (kind, x, z, w, d, h, extra = {}) => {
  const o = { kind, x, z, w, d, h, x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, ...extra };
  obstacles.push(o);
  return o;
};
for (const x of TRACKS) ob('pit', x, -37, TRACK_HALF * 2, 70, 0);
// Foot overbridge. Level 1 = deck + stairs; level 0 = everything on the ground.
export const BR = { y: 5.6, z0: -30, z1: -25, x: 46, foot: -14, half: 1.5, stairs: [-44.5, -19.5, 4.5, 28.5, 44.5] };
for (const x of BR.stairs) ob('stair', x, (BR.z1 + BR.foot) / 2, BR.half * 2, BR.foot - BR.z1, 0);
export const onStair = (x, m = 0) => BR.stairs.find(s => Math.abs(x - s) < BR.half - m);
export const heightAt = (z, lv) => !lv ? 0 : z <= BR.z1 ? BR.y : BR.y * Math.max(0, Math.min(1, (BR.foot - z) / (BR.foot - BR.z1)));
for (const x of [-24, 0, 24]) for (const z of [-8, -21, -44, -58]) ob('pillar', x, z, 0.9, 0.9, 7);
for (const x of [-36, -12, 12, 36]) for (const z of [10, 34]) ob('pillar', x, z, 1.2, 1.2, 9);
for (const x of [-24, 0, 24]) ob('pillar', x, -27.5, 0.7, 0.7, 5.2, { bridge: true }); // bridge piers
export const BENCHES = [[-28, 38], [-20, 38], [20, 38], [-6, 33], [6, 33], [-27, -10], [-27, -48], [-3, -14], [-3, -50], [21, -12], [21, -50], [43.5, -40], [-43.5, -40]];
for (const [x, z] of BENCHES) ob('bench', x, z, 2.2, 0.6, 0);
ob('ticket', -42, 5.5, 10, 5, 3.4);
ob('stall', -18, 22, 5, 2.4, 2.4, { label: 'CHAI', c: 0xd8432f });
ob('stall', 18, 22, 5, 2.4, 2.4, { label: 'SAMOSA', c: 0x2f8f5b });
ob('stall', 0, 15, 6, 2.6, 2.4, { label: 'BOOKS', c: 0x2d6cb5 });
ob('stall', -34, 28, 4, 2.4, 2.4, { label: 'PAAN', c: 0x7a3f98 });
ob('stall', 30, 24, 5, 2.4, 2.4, { label: 'KAPDA', c: 0xe08a1e });
for (const x of [-24, 0, 24]) ob('stall', x, -37, 3, 2, 2.4, { label: 'CHAI', c: 0xd8432f });
ob('booth', 42, 6, 5, 4, 3.2, { label: 'ANNOUNCER' });
ob('hq', 42, 39, 9, 6, 3.6, { label: 'POLICE' });
ob('cell', 44.4, 34.4, 5, 3.2, 2.9); // barred lock-up in front of the police station
export const CELL = { x: 44.4, z: 31.6, slot: i => ({ x: 42.6 + (i % 5) * 0.9, z: 33.4 + (Math.floor(i / 5) % 3) * 0.85 }) }; // x, z: where people stand at the door

export const SPOT = { cloth: { x: 30, z: 26.4 }, booth: { x: 42, z: 9.2 } };

// ---- grid ----
export const GW = W.x1 - W.x0, GH = W.z1 - W.z0, N = GW * GH; // cells per level; level 1 cells are offset by N
export const blocked = new Uint8Array(N * 2);
const nearWall = new Uint8Array(N * 2);
export const cellOf = (x, z, lv = 0) => {
  const i = Math.min(GW - 1, Math.max(0, Math.floor(x - W.x0)));
  const j = Math.min(GH - 1, Math.max(0, Math.floor(z - W.z0)));
  return j * GW + i + (lv ? N : 0);
};
export const cx = c => ((c % N) % GW) + W.x0 + 0.5;
export const cz = c => Math.floor((c % N) / GW) + W.z0 + 0.5;
for (let c = 0; c < N; c++) {
  const x = cx(c), z = cz(c), m = 0.4;
  for (const o of obstacles) if (x > o.x0 - m && x < o.x1 + m && z > o.z0 - m && z < o.z1 + m) blocked[c] = 1;
  blocked[c + N] = (z > BR.z0 && z < BR.z1 && Math.abs(x) < BR.x) || (z > BR.z1 && z < BR.foot && onStair(x) !== undefined) ? 0 : 1;
}
const NB = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
const eachNb = (c0, f) => {
  const L = c0 >= N ? N : 0, c = c0 - L, i = c % GW, j = (c / GW) | 0;
  if (onStair(cx(c)) !== undefined) { // step on or off at the foot of a stair
    if (L && cz(c) > BR.foot - 1) f(c + GW, 10); else if (!L && cz(c) > BR.foot && cz(c) < BR.foot + 1) f(c - GW + N, 10);
  }
  for (const [dx, dz, w] of NB) {
    const a = i + dx, b = j + dz;
    if (a < 0 || b < 0 || a >= GW || b >= GH) continue;
    const n = b * GW + a + L;
    if (blocked[n]) continue;
    if (dx && dz && (blocked[j * GW + a + L] || blocked[b * GW + i + L])) continue; // no corner cutting
    f(n, w);
  }
};
for (let q = 0; q < N * 2; q++) {
  const L = q >= N ? N : 0, c = q - L, i = c % GW, j = (c / GW) | 0;
  for (const [dx, dz] of NB) {
    const a = i + dx, b = j + dz;
    if (a >= 0 && b >= 0 && a < GW && b < GH && blocked[b * GW + a + L]) nearWall[q] = 1;
  }
}
export function nearestFree(x, z, lv = 0) {
  const c0 = cellOf(x, z, lv), L = lv ? N : 0;
  if (!blocked[c0]) return { x, z };
  let best = null, bd = 1e9;
  for (let c = L; c < L + N; c++) if (!blocked[c]) {
    const d = (cx(c) - x) ** 2 + (cz(c) - z) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return { x: cx(best), z: cz(best) };
}
// Dijkstra with bucket queue: distance-to-goal for every cell. One field serves the entire crowd.
export function flowField(x, z, lv = 0, out = new Int32Array(N * 2)) {
  out.fill(1e9);
  const f = nearestFree(x, z, lv), start = cellOf(f.x, f.z, lv), buckets = [[start]];
  out[start] = 0;
  for (let d = 0; d < buckets.length; d++) {
    const b = buckets[d];
    if (!b) continue;
    for (const c of b) {
      if (out[c] !== d) continue;
      eachNb(c, (n, w) => {
        const nd = d + w + (nearWall[n] ? 6 : 0);
        if (nd < out[n]) { out[n] = nd; (buckets[nd] ||= []).push(n); }
      });
    }
  }
  return out;
}
export function descend(field, c, steps) {
  for (let s = 0; s < steps; s++) {
    let best = c;
    eachNb(c, n => { if (field[n] < field[best]) best = n; });
    if (best === c) break;
    c = best;
  }
  return c;
}
export function walkLine(x0, z0, x1, z1, lv = 0) {
  const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d * 2);
  for (let i = 1; i <= n; i++) if (blocked[cellOf(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, lv)]) return false;
  return true;
}
export function segHitsBox(x0, z0, x1, z1, o) {
  let a = 0, b = 1;
  for (const [p, q, lo, hi] of [[x0, x1 - x0, o.x0, o.x1], [z0, z1 - z0, o.z0, o.z1]]) {
    if (Math.abs(q) < 1e-9) { if (p < lo || p > hi) return -1; continue; }
    let t0 = (lo - p) / q, t1 = (hi - p) / q;
    if (t0 > t1) [t0, t1] = [t1, t0];
    a = Math.max(a, t0); b = Math.min(b, t1);
    if (a > b) return -1;
  }
  return a;
}

export const pois = [];
const poi = (type, x, z, r = 2, extra = {}) => pois.push({ type, x, z, r, field: flowField(x, z, extra.lv || 0), lv: 0, ...extra });
GATES.forEach(x => poi('gate', x, 42.5, 1.6));
poi('cell', CELL.x, CELL.z, 1);
[-45, -42, -39].forEach(x => poi('ticket', x, 10, 1.6, { fx: x, fz: 5 }));
obstacles.filter(o => o.kind === 'stall').forEach(o => poi('stall', o.x, o.z1 + 1.3, 1.8, { fx: o.x, fz: o.z }));
BENCHES.forEach(([x, z]) => [-0.7, 0, 0.7].forEach(d => poi('seat', x + d, z + 0.66, 0.3, { fz: z + 9, fx: x + d })));
for (const x of [-43, -28, -20, -4, 4, 20, 28, 43]) for (const z of [-8, -22, -40, -56]) poi('wait', x, z, 2.5);
for (const [x, z] of [[-26, 16], [8, 28], [-8, 30], [24, 12], [26, 36], [-22, 37]]) poi('wait', x, z, 3);
for (const x of [-32, -8, 16, 38]) poi('wait', x, -27.5, 1.6, { lv: 1 }); // people pause on the bridge to look at trains
TRACKS.forEach((t, k) => DOORS.forEach(z => [-1, 1].forEach(s => poi('door', t + s * 3.8, z, 1.4, { track: k, fx: t, fz: z }))));
export const byType = t => pois.filter(p => p.type === t);
