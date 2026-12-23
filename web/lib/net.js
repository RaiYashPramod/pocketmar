// Network format shared by server and browser. Binary for things that move, JSON for things that happen.
import { SEGS } from './ragdoll.js';
import { heightAt } from './world.js';
export const DT = 1 / 60, SNAP = 4; // one snapshot every 4 steps = 15 per second
export const STATES = ['walk', 'down', 'getup', 'held', 'suspended', 'gone', 'cuffed', 'jailed']; // three bits: this is the most that fits
export const KINDS = ['sari', 'salwar', 'shirt', 'young', 'kurta', 'elder', 'coolie', 'police'];
export const TRAIN_STATES = ['away', 'arriving', 'stopped', 'leaving'];
export const SEG_NAMES = SEGS.map(s => s.name);
const B = { trip: 1, cross: 2, skid: 4, dive: 8, steal: 16, check: 32, glance: 64, jolt: 128, grab: 256, shove: 512, run: 1024 };
const i8 = v => Math.max(-127, Math.min(127, Math.round(v))), i16 = v => Math.max(-32767, Math.min(32767, Math.round(v)));
const TAU = Math.PI * 2;

export class Encoder { // remembers what was sent last, so people standing still cost nothing
  constructor() { this.buf = new ArrayBuffer(65536); this.v = new DataView(this.buf); this.u = new Uint8Array(this.buf); this.last = []; this.lastProp = new Map(); }
  /** full: for someone who just joined; does not touch the remembered state */
  encode(sim, tick, net, full = false) {
    const v = this.v, u = this.u; let o = 0;
    v.setUint8(o, 1); v.setUint32(o + 1, tick, true); v.setFloat32(o + 5, sim.left, true); o += 9;
    const n = sim.counts(); v.setUint8(o++, n.thief); v.setUint8(o++, n.police);
    for (const t of sim.trains) { v.setUint8(o, TRAIN_STATES.indexOf(t.state)); v.setFloat32(o + 1, t.t, true); v.setUint8(o + 5, t.svc); v.setUint8(o + 6, t.late); o += 7; }
    const at = o++; let count = 0;
    for (const c of sim.chars) {
      const id = net[c.id], start = o; let b = 0;
      if (c.trip > 0) b |= B.trip; if (c.cross > 0) b |= B.cross; if (c.skid > 0) b |= B.skid; if (c.dive > 0) b |= B.dive;
      if (c.steal) b |= B.steal; if (c.check) b |= B.check; if (c.glance) b |= B.glance; if (c.jolt && (Math.abs(c.jolt.x) > 0.05 || Math.abs(c.jolt.z) > 0.05)) b |= B.jolt;
      if (sim.time - c.grabT < SNAP * DT) b |= B.grab; if (sim.time - c.shoveT < SNAP * DT) b |= B.shove; if (c.running && c.role !== 'npc') b |= B.run;
      const st = STATES.indexOf(c.state), task = c.task?.kind === 'sit' ? 1 : c.task?.kind === 'hold' ? 2 : 0;
      u[o++] = id; u[o++] = st | (c.lv ? 8 : 0) | (c.bag ? 16 : 0) | (task << 5) | (b ? 128 : 0);
      if (c.state === 'gone') { for (let k = 0; k < 8; k++) u[o++] = 0; }
      else { v.setInt16(o, i16(c.x * 256), true); v.setInt16(o + 2, i16(c.z * 256), true); u[o + 4] = Math.round(((c.yaw % TAU) + TAU) % TAU / TAU * 256) & 255; v.setInt8(o + 5, i8(c.vx * 12)); v.setInt8(o + 6, i8(c.vz * 12)); u[o + 7] = c.idle || 0; o += 8; }
      if (b) {
        v.setUint16(o, b, true); o += 2;
        if (b & B.trip) { u[o++] = Math.min(255, c.trip * 100); u[o++] = Math.min(255, (c.tripT || 1) * 100); }
        if (b & B.dive) u[o++] = Math.min(255, c.dive * 400);
        if (b & B.steal) { u[o++] = net[c.steal.o.id]; u[o++] = Math.min(255, c.steal.prog * 255); }
        if (b & B.jolt) { v.setInt8(o++, i8(c.jolt.x * 6)); v.setInt8(o++, i8(c.jolt.z * 6)); }
      }
      if (c.state === 'down') {
        const p = c.rag.pelvis.translation(); v.setInt16(o, i16(p.x * 256), true); v.setInt16(o + 2, i16(p.y * 256), true); v.setInt16(o + 4, i16(p.z * 256), true); o += 6;
        for (const s of SEG_NAMES) { const q = c.rag[s].rotation(); v.setInt8(o, i8(q.x * 127)); v.setInt8(o + 1, i8(q.y * 127)); v.setInt8(o + 2, i8(q.z * 127)); v.setInt8(o + 3, i8(q.w * 127)); o += 4; }
      } else if (!full && !b) {
        const l = this.last[id]; let same = !!l; if (l) for (let k = 0; k < 10; k++) if (l[k] !== u[start + k]) { same = false; break; }
        if (same) { o = start; continue; }
      }
      if (!full) this.last[id] = b || c.state === 'down' ? null : u.slice(start, start + 10);
      count++;
    }
    u[at] = count;
    const pa = o; o += 2; let pn = 0;
    for (const p of sim.props) {
      if (o > 65000) break;
      if (!full && p.body.isSleeping() && this.lastProp.get(p.nid) === 's') continue;
      const t = p.body.translation(), q = p.body.rotation();
      v.setUint16(o, p.nid, true); v.setInt16(o + 2, i16(t.x * 256), true); v.setInt16(o + 4, i16(t.y * 256), true); v.setInt16(o + 6, i16(t.z * 256), true);
      v.setInt8(o + 8, i8(q.x * 127)); v.setInt8(o + 9, i8(q.y * 127)); v.setInt8(o + 10, i8(q.z * 127)); v.setInt8(o + 11, i8(q.w * 127)); o += 12; pn++;
      if (!full) { if (p.body.isSleeping()) this.lastProp.set(p.nid, 's'); else this.lastProp.delete(p.nid); }
    }
    v.setUint16(pa, pn, true);
    return Buffer.from(this.buf.slice(0, o));
  }
}
export function decode(ab) {
  const v = new DataView(ab), s = { tick: v.getUint32(1, true), left: v.getFloat32(5, true), thief: v.getUint8(9), police: v.getUint8(10), trains: [], chars: [], props: [] }; let o = 11;
  for (let i = 0; i < 4; i++, o += 7) s.trains.push({ state: TRAIN_STATES[v.getUint8(o)], t: v.getFloat32(o + 1, true), svc: v.getUint8(o + 5), late: v.getUint8(o + 6) });
  for (let n = v.getUint8(o++); n > 0; n--) {
    const f = v.getUint8(o + 1), c = { id: v.getUint8(o), state: STATES[f & 7], lv: f & 8 ? 1 : 0, bag: !!(f & 16), task: (f >> 5) & 3, x: v.getInt16(o + 2, true) / 256, z: v.getInt16(o + 4, true) / 256, yaw: v.getUint8(o + 6) / 256 * TAU, vx: v.getInt8(o + 7) / 12, vz: v.getInt8(o + 8) / 12, idle: v.getUint8(o + 9), trip: 0, tripT: 1, dive: 0, steal: null, jolt: null, rag: null };
    o += 10; let b = 0; if (f & 128) { b = v.getUint16(o, true); o += 2; }
    if (b & B.trip) { c.trip = v.getUint8(o++) / 100; c.tripT = v.getUint8(o++) / 100; } if (b & B.dive) c.dive = v.getUint8(o++) / 400;
    if (b & B.steal) { c.steal = [v.getUint8(o), v.getUint8(o + 1) / 255]; o += 2; } if (b & B.jolt) { c.jolt = [v.getInt8(o) / 6, v.getInt8(o + 1) / 6]; o += 2; }
    c.cross = !!(b & B.cross); c.skid = !!(b & B.skid); c.check = !!(b & B.check); c.glance = !!(b & B.glance); c.grab = !!(b & B.grab); c.shove = !!(b & B.shove); c.run = !!(b & B.run);
    c.y = heightAt(c.z, c.lv) + (c.dive ? Math.sin(c.dive / 0.42 * Math.PI) * 0.45 : 0);
    if (c.state === 'down') { const r = new Float32Array(3 + SEG_NAMES.length * 4); for (let k = 0; k < 3; k++, o += 2) r[k] = v.getInt16(o, true) / 256; for (let k = 3; k < r.length; k++) r[k] = v.getInt8(o++) / 127; c.rag = r; c.y = r[1] - 0.82; }
    s.chars.push(c);
  }
  const pn = v.getUint16(o, true); o += 2;
  for (let i = 0; i < pn; i++, o += 12) s.props.push([v.getUint16(o, true), v.getInt16(o + 2, true) / 256, v.getInt16(o + 4, true) / 256, v.getInt16(o + 6, true) / 256, v.getInt8(o + 8) / 127, v.getInt8(o + 9) / 127, v.getInt8(o + 10) / 127, v.getInt8(o + 11) / 127]);
  return s;
}
