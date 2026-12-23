// Full matches with bots only. With a seed: one match. Without: four matches side by side, and arrests are judged on
// the total, because a single match with no arrest is normal (measured over 8 seeds: 0 to 7, average 2.6).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createSim } from '../lib/sim.js';
import { obstacles } from '../lib/world.js';
if (!process.argv[2]) {
  const runs = await Promise.all([7, 21, 5, 3].map(s => promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), s])));
  let arrests = 0, away = 0; for (const r of runs) { console.log(r.stdout.trimEnd()); away += +r.stdout.match(/escaped: (\d+)/)[1]; arrests += +r.stdout.match(/arrests: (\d+)/)[1]; }
  assert(away > 0, 'no thief ever got away');
  assert(arrests >= 4, `police too weak: ${arrests} arrests in 4 matches`); console.log('ok   4 matches,', arrests, 'arrests'); process.exit(0);
}
const seed = +process.argv[2];
const T = async (n, f) => { await f(); console.log('ok  ', n, 'seed', seed); };
const inWall = c => !c.lv && obstacles.some(o => c.x > o.x0 + 0.1 && c.x < o.x1 - 0.1 && c.z > o.z0 + 0.1 && c.z < o.z1 - 0.1);
await T('full bot round: stays finite, in bounds, things happen', async () => {
  const s = await createSim({ role: null, roundTime: 300, seed });
  const times = []; let worst = 0, sum = 0, n = 0, run0 = 0;
  while (!s.over) {
    const a = performance.now(); s.step(); const d = performance.now() - a;
    times.push(d); worst = Math.max(worst, d); sum += d; n++;
    s.events.length = 0;
    for (const c of s.chars) {
      assert(Number.isFinite(c.x + c.z + c.y), 'NaN');
      if (c.state === 'walk') { assert(!inWall(c), `inside obstacle ${c.role} ${c.x},${c.z}`); assert(Math.abs(c.x) <= 48 && c.z <= 44 && c.z >= -72, 'out of bounds'); }
    }
  }
  console.log('     ', s.stats, `step avg ${(sum / n).toFixed(2)}ms p99.9 ${times.sort((a, b) => a - b)[Math.floor(n * 0.999)].toFixed(1)}ms worst ${worst.toFixed(1)}ms`);
  assert(s.stats.cries > 0);
  const stuck = s.chars.filter(c => c.state === 'down').length;
  assert(stuck < 40, 'too many down');
});
