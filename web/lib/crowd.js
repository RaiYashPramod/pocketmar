// Everyone in the station, drawn on the GPU. Bones and clothing colours live in two textures, one row per person,
// so each body type costs one draw call however many people wear it.
import * as THREE from 'three';
import { loadModel, Rig, REGIONS } from './rig.js';
import { heightAt } from './world.js';
export const KINDS = ['sari', 'salwar', 'shirt', 'young', 'kurta', 'elder', 'coolie', 'police'];
export async function loadPeople() {
  const out = {}; await Promise.all(KINDS.flatMap(k => ['hi', 'lo'].map(async l => { (out[k] ||= {})[l] = await loadModel(`/people/${k}_${l}.glb`); }))); return out;
}
const PARS = `
in float aRegion; in float aRow; in vec4 skinIndex; in vec4 skinWeight;
uniform highp sampler2D uBones; uniform highp sampler2D uPal;
flat out vec4 vPal; flat out float vReg; out vec3 vRest;
mat4 boneM(float i) { int x = int(i + .5) * 3, y = int(aRow + .5); vec4 a = texelFetch(uBones, ivec2(x, y), 0), b = texelFetch(uBones, ivec2(x + 1, y), 0), c = texelFetch(uBones, ivec2(x + 2, y), 0);
  return mat4(a.x, b.x, c.x, 0., a.y, b.y, c.y, 0., a.z, b.z, c.z, 0., a.w, b.w, c.w, 1.); }
mat4 gSkin;
`;
const HEAD = `gSkin = boneM(skinIndex.x) * skinWeight.x + boneM(skinIndex.y) * skinWeight.y + boneM(skinIndex.z) * skinWeight.z + boneM(skinIndex.w) * skinWeight.w;
vPal = texelFetch(uPal, ivec2(int(aRegion + .5), int(aRow + .5)), 0); vReg = aRegion; vRest = position;\n`;
const FRAG = `flat in vec4 vPal; flat in float vReg; in vec3 vRest;\n`;
// woven patterns are drawn from the garment's own rest-pose coordinates, so they stick to the cloth
const CLOTH = `
  vec3 base = vPal.rgb; float pt = floor(vPal.a * 8. + .5); vec2 uvp = vec2(atan(vRest.x, vRest.z + .3) * .42, vRest.y);
  vec2 fw = fwidth(uvp) * 1.2; float keep = 1. - smoothstep(.004, .014, max(fw.x, fw.y));
  if (pt == 1.) { vec2 q = abs(fract(uvp / .052) - .5); base *= 1. - .34 * keep * (step(.33, q.x) + step(.33, q.y)) * .6; }
  if (pt == 2.) { float q = abs(fract(uvp.x / .024) - .5); base = mix(base, base * .52 + .02, keep * step(.36, q)); }
  if (pt == 3.) { vec2 g = uvp / .058; g.x += .5 * mod(floor(g.y), 2.); base = mix(base, vec3(.80, .60, .22), keep * (1. - smoothstep(.13, .19, length(fract(g) - .5)))); }
  if (pt == 4.) { float q = fract(uvp.y / .085); base = mix(base, base * .45 + vec3(.10, .07, .03), keep * step(.80, q)); }
  diffuseColor.rgb = base;`;
function patch(mat, uni, colour) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, uni);
    s.vertexShader = PARS + s.vertexShader.replace('void main() {', 'void main() {\n' + HEAD).replace('#include <begin_vertex>', 'vec3 transformed = (gSkin * vec4(position, 1.)).xyz;').replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mat3(gSkin) * normal);');
    if (colour) s.fragmentShader = FRAG + s.fragmentShader.replace('#include <color_fragment>', CLOTH)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vReg < 1.5 ? .58 : (vReg == 6. || vReg == 7.) ? .22 : vReg == 5. ? .5 : vReg == 13. ? .42 : vReg == 14. ? .3 : .88;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vReg == 14. ? .8 : 0.;');
  };
  mat.customProgramCacheKey = () => 'crowd' + colour; return mat;
}
// a line round somebody, drawn over everything: first the body is marked in the stencil, then a slightly fatter copy is painted outside it
const LINE = `in vec3 aTint; out vec3 vTint; uniform vec2 uRes; uniform float uPush;`;
const lineMat = (uni, push) => new THREE.ShaderMaterial({ uniforms: { ...uni, uPush: { value: push } }, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, colorWrite: push > 0,
  stencilWrite: true, stencilRef: 1, stencilFunc: push ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc, stencilZPass: push ? THREE.KeepStencilOp : THREE.ReplaceStencilOp,
  vertexShader: PARS + LINE + `void main() {\n${HEAD} vTint = aTint; vec4 p = projectionMatrix * viewMatrix * (gSkin * vec4(position, 1.)); vec2 n = (mat3(viewMatrix) * mat3(gSkin) * normal).xy; p.xy += n / max(length(n), .001) * uPush * 2. / uRes * p.w; gl_Position = p; }`,
  fragmentShader: `in vec3 vTint; void main() { gl_FragColor = vec4(vTint, 1.); }` });
export const TINT = { lit: [1, 0.84, 0.08], thief: [1, 0.55, 0.12], police: [0.25, 0.68, 1] };
const c = new THREE.Color();
export class Crowd {
  constructor(scene, models, sim) {
    const n = this.n = sim.chars.length, B = this.B = models.kurta.hi.bones.length; this.sim = sim; this.scene = scene;
    this.bones = new Float32Array(B * 12 * n); this.tb = new THREE.DataTexture(this.bones, B * 3, n, THREE.RGBAFormat, THREE.FloatType); this.tb.needsUpdate = true;
    this.pal = new Float32Array(16 * 4 * n); this.tp = new THREE.DataTexture(this.pal, 16, n, THREE.RGBAFormat, THREE.FloatType); this.tp.needsUpdate = true;
    const uni = { uBones: { value: this.tb }, uPal: { value: this.tp } };
    const mat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), uni, true), dep = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), uni, false);
    this.batches = {};
    for (const k of KINDS) for (const l of ['hi', 'lo']) {
      const g = new THREE.InstancedBufferGeometry(), src = models[k][l].geo; g.index = src.index; for (const a in src.attributes) g.setAttribute(a, src.attributes[a]);
      const row = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); row.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aRow', row); g.instanceCount = 0;
      const m = new THREE.Mesh(g, mat); m.customDepthMaterial = dep; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; scene.add(m); this.batches[k + l] = { g, row, n: 0, m };
    }
    const res = { value: new THREE.Vector2(1, 1) }; this.res = res.value; this.lines = {}; const mark = lineMat({ ...uni, uRes: res }, 0), line = lineMat({ ...uni, uRes: res }, 2.6);
    for (const k of KINDS) {
      const g = new THREE.InstancedBufferGeometry(), src = models[k].lo.geo; g.index = src.index; for (const a in src.attributes) g.setAttribute(a, src.attributes[a]);
      const row = new THREE.InstancedBufferAttribute(new Float32Array(n), 1), tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); row.setUsage(THREE.DynamicDrawUsage); tint.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aRow', row); g.setAttribute('aTint', tint); g.instanceCount = 0;
      const ms = [mark, line].map((mt, i) => { const m = new THREE.Mesh(g, mt); m.frustumCulled = false; m.renderOrder = 900 + i; m.visible = false; scene.add(m); return m; }); this.lines[k] = { g, row, tint, ms, n: 0 };
    }
    this.rigs = sim.chars.map((p, i) => (p.role === 'cow' ? null : new Rig(models.kurta.hi, i, this.bones))); this.ver = sim.chars.map(() => -1); this.acc = sim.chars.map(() => 1);
    const inst = (geo, col, cap) => { const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 }), cap); m.frustumCulled = false; m.castShadow = true; m.count = 0; scene.add(m); return m; };
    const box = (w, h, d, y) => new THREE.BoxGeometry(w, h, d).translate(0, y, 0);
    this.bag = inst(box(0.17, 0.38, 0.54, -0.26), 0xffffff, n); this.bag.setColorAt(0, c.set(0xffffff)); this.strap = inst(box(0.18, 0.045, 0.55, -0.26), 0x2a2220, n); this.grip = inst(box(0.03, 0.03, 0.18, -0.03), 0x1c1816, n);
    this.phone = inst(new THREE.BoxGeometry(0.012, 0.13, 0.065), 0x15171a, n); this.phone.castShadow = false;
    this.wallet = inst(new THREE.BoxGeometry(0.12, 0.024, 0.09), 0x5e341e, 4); this.cash = inst(new THREE.BoxGeometry(0.1, 0.012, 0.105), 0x8fbf82, 4);
    this.cuff = inst(new THREE.TorusGeometry(0.041, 0.0095, 6, 14), 0xdfe5ea, 24); this.cuff.material.metalness = 0.3; this.cuff.material.roughness = 0.35;
    // soft contact shadow, so feet sit on the floor even in the shade
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d'), gr = x.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,.62)'); gr.addColorStop(0.45, 'rgba(0,0,0,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 1.15).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n); this.blob.frustumCulled = false; this.blob.renderOrder = 1; scene.add(this.blob);
    this.M = new THREE.Matrix4(); this.R = new THREE.Matrix4(); this.frame = 0; this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3(1, 1, 1); this.e = new THREE.Euler();
  }
  dress(p, i) { // palette row from a seed, so a person keeps one outfit until they change clothes
    let h = Math.floor(p.look.seed * 1e9); const rnd = () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
    const skin = pick([['a86c45', '95573a'], ['8f5b3a', '7d4a2f'], ['c08e64', 'ae7850'], ['744a2f', '633b25'], ['b57d53', 'a26844']]), P = { white: ['f4efe4', 0], ink: ['14100f', 0], mouth: ['6b2a26', 0], nail: ['c99a80', 0], sole: ['3a2a20', 0], metal: ['c39a45', 0], leather: [pick(['3a241a', '1c1917', '5a3823']), 0], scarf2: ['efe2c8', 0], skin: [skin[0], 0], skin_dk: [skin[1], 0], hair: [pick(['17110f', '17110f', '1f1714', '2c1d16', '6f6a66']), 0] };
    const rich = ['8c1f2f', 'b5472a', '1f5c57', '6a2a5e', 'c98a1b', '1f3f78', '2f6b3a', 'a83260', 'd3622a', '4a3a86'], soft = ['c9d6e2', 'e9e2d2', 'b9c8a8', 'd9b9a6', '9fb3c8', 'f1ede4', 'c7a9b8', 'a8bfb8'], dark = ['262a33', '3b3a38', '4a4238', '2c3a52', '5a5148', '6b6252'];
    const set = (a, col, pt = 0) => { P[a] = [col, pt]; };
    if (p.kind === 'sari') { set('kurta', pick(rich)); set('pants', pick(rich), pick([0, 3, 3, 4])); set('trim', pick(['c99a2e', 'd8b24a', 'a8202c'])); set('scarf', 'a3141c'); }
    if (p.kind === 'salwar') { set('kurta', pick([...rich, ...soft]), pick([0, 3, 4, 1])); set('pants', pick([...soft, ...dark])); set('trim', pick(['d8b24a', 'f1ede4', '7a1f2a'])); set('scarf', pick([...rich, ...soft])); }
    if (p.kind === 'shirt') { set('kurta', pick(soft), pick([0, 1, 2, 2])); set('pants', pick(dark)); set('trim', 'e8e0d0'); set('scarf', '444444'); }
    if (p.kind === 'young') { set('kurta', pick(['20232a', 'a8322a', '2f5d8a', 'e6e1d6', '3f6b52', 'c98a1b', '5a4a7a']), pick([0, 0, 4, 1])); set('pants', pick(['2f4260', '253248', '3a3a3c', '6d7f95'])); set('trim', 'dddddd'); set('scarf', pick(['22262c', '7a2a22', '2c4a3a', '35456b'])); }
    if (p.kind === 'kurta') { set('kurta', pick([...soft, '1f6f6a', 'b5672a', '7a3a3a']), pick([0, 0, 2])); set('pants', pick(['efe8d8', 'e2d8c2', '4a4238'])); set('trim', pick(['d8b24a', 'efe8d8', '5a3823'])); set('scarf', pick(['a8322a', '2f5d8a', '8a6a2a'])); }
    if (p.kind === 'elder') { set('kurta', pick(['f1ede4', 'e6dcc6', 'd6cdb8'])); set('pants', 'f3efe6'); set('trim', 'd9cfb8'); set('scarf', pick(['b5672a', '8c1f2f', '5b6b4a']), 1); P.hair = [pick(['c9c5bf', 'aaa6a0', 'dedad4']), 0]; }
    if (p.kind === 'coolie') { set('kurta', 'a81f1f'); set('pants', pick(['d8cdb4', '4a4238'])); set('trim', 'a81f1f'); set('scarf', pick(['a81f1f', 'b8322a']), 1); }
    if (p.kind === 'police') { set('kurta', 'a98a58'); set('pants', '93764a'); set('trim', '4a2a1c'); set('scarf', '4a2a1c'); P.leather = ['2a1710', 0]; }
    REGIONS.forEach((r, k) => { c.set('#' + P[r][0]); const o = (i * 16 + k) * 4; this.pal[o] = c.r; this.pal[o + 1] = c.g; this.pal[o + 2] = c.b; this.pal[o + 3] = P[r][1] / 8; }); this.tp.needsUpdate = true;
    const g = this.rigs[i], w = p.kind === 'sari' || p.kind === 'salwar'; g.scale = (w ? 0.93 : 1) * (0.94 + rnd() * 0.12); g.fat = p.kind === 'young' ? 0.92 + rnd() * 0.08 : 0.95 + rnd() * 0.16; g.last = undefined; g.snapT = 0;
  }
  update(a, dt, cam, focus, high, lookYaw, hideDeck, hideMe) {
    const { sim, rigs, M, R } = this, me = sim.player; this.frame++; for (const k in this.batches) this.batches[k].n = 0;
    this.res.set(innerWidth, innerHeight); for (const k in this.lines) this.lines[k].n = 0; const glow = this.glow ||= new Map(); glow.clear(); for (const o of sim.mates || []) glow.set(o.c, TINT[me.role]); const lit = me.lit?.who || me.lit; if (lit) glow.set(lit, TINT.lit);
    let nl = 0, nb = 0, np = 0, nw = 0, nc = 0, posed = 0; cam.getWorldDirection(this.v); const fx = this.v.x, fz = this.v.z, cx = cam.position.x, cz = cam.position.z;
    sim.chars.forEach((p, i) => {
      const g = rigs[i]; if (!g || p.state === 'gone') { if (g) g.last = 'gone'; return; }
      let x = p.px + (p.x - p.px) * a, z = p.pz + (p.z - p.pz) * a; if (p === me && sim.ex !== undefined) { x += sim.ex; z += sim.ez; } g.x = x; g.z = z;
      if (this.ver[i] !== p.lookV) { this.ver[i] = p.lookV; this.dress(p, i); this.acc[i] = 9; }
      const d = high ? Math.hypot(x - focus.x, z - focus.z) : Math.hypot(x - cx, z - cz), ahead = high ? d < 40 : d < 6 || ((x - cx) * fx + (z - cz) * fz) / d > 0.35;
      if (hideDeck && p.lv && p.y > 2.2 && p !== me) return; if (!high && p !== me && d < 0.75) return;
      // people far away or behind the camera are re-posed less often
      const every = p === me || p.rag ? 1 : !ahead ? 12 : d < 12 ? 1 : d < 24 ? 2 : d < 45 ? 3 : 5; this.acc[i] += dt;
      if ((this.frame + i) % every === 0 || this.acc[i] > 5) { g.update(p, x, z, Math.min(this.acc[i], 0.12), sim.time, p === me ? lookYaw : 0, d > (high ? 14 : 18) && p !== me); this.acc[i] = 0; posed++; }
      else this.shift(i, g, x, z, p);
      if (!ahead && d > 22) return;
      if (p === me && hideMe) return;
      if (!p.rag) this.blob.setMatrixAt(nl++, R.makeTranslation(x, (p.lv ? heightAt(z, p.lv) : 0) + 0.02, z)); // not under someone mid-fall
      const b = this.batches[p.kind + (p === me || d < (high ? 9 : 11) ? 'hi' : 'lo')]; b.row.array[b.n++] = i;
      const tint = glow.get(p); if (tint) { const l = this.lines[p.kind]; l.tint.array.set(tint, l.n * 3); l.row.array[l.n++] = i; }
      R.makeRotationY(p.yaw).setPosition(x, p.rag ? 0 : p.y, z); this.s.setScalar(1);
      if (g.bag.on) { M.compose(this.v.copy(g.bag.p).multiplyScalar(g.scale), this.q.setFromEuler(this.e.set(0, 0, 0)), this.s); if (p.kind === 'coolie') { M.multiply(this.t ||= new THREE.Matrix4().makeRotationZ(Math.PI / 2)); M.elements[12] += 0.26 * -1; } else M.multiply(this.u ||= new THREE.Matrix4()).multiply((this.w ||= new THREE.Matrix4()).makeRotationX(g.bag.rx)); M.premultiply(R); for (const k of [this.bag, this.strap, this.grip]) k.setMatrixAt(nb, M); this.bag.setColorAt(nb++, c.set(p.look.bagColor)); }
      if (g.phone && d < 25) { M.compose(this.v.set(0.012, -0.05, 0.0).applyQuaternion(g.D.idxbR).add(g.P.idxbR).multiplyScalar(g.scale), g.D.handR, this.s).premultiply(R); this.phone.setMatrixAt(np++, M); }
      if (g.cuffs.on && nc < 23) for (const k of [0, 1]) { M.compose(this.v.copy(g.cuffs.p[k]).multiplyScalar(g.scale), g.cuffs.q[k], this.s).premultiply(R); this.cuff.setMatrixAt(nc++, M); }
      if (g.wallet.on && nw < 4) { M.compose(this.v.copy(g.wallet.p).multiplyScalar(g.scale), g.wallet.q, this.s).premultiply(R); this.wallet.setMatrixAt(nw, M); this.cash.setMatrixAt(nw++, M); }
    });
    for (const k in this.batches) { const b = this.batches[k]; b.g.instanceCount = b.n; b.m.visible = b.n > 0; if (b.n) b.row.needsUpdate = true; }
    for (const k in this.lines) { const l = this.lines[k]; l.g.instanceCount = l.n; for (const m of l.ms) m.visible = l.n > 0; if (l.n) l.row.needsUpdate = l.tint.needsUpdate = true; }
    for (const [m, n] of [[this.blob, nl], [this.bag, nb], [this.strap, nb], [this.grip, nb], [this.phone, np], [this.wallet, nw], [this.cash, nw], [this.cuff, nc]]) { m.count = n; m.instanceMatrix.needsUpdate = true; } if (nb) this.bag.instanceColor.needsUpdate = true;
    this.tb.needsUpdate = true; this.posed = posed;
  }
  shift(i, g, x, z, p) { // between poses just slide the body so motion stays smooth
    const dx = x - g.pos.x, dy = (p.rag ? 0 : p.y) - g.pos.y, dz = z - g.pos.z, o = this.bones; if (!dx && !dz && !dy) return; g.pos.set(x, g.pos.y + dy, z);
    for (let k = i * this.B * 12, e = k + this.B * 12; k < e; k += 12) { o[k + 3] += dx; o[k + 7] += dy; o[k + 11] += dz; }
  }
}
