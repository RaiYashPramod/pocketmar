// Scene, lighting and cameras. The station itself is modelled in art/station.py.
import { CCTV, SCAN } from './sim.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Crowd, loadPeople } from './crowd.js';
import { Boards } from './boards.js';
import { obstacles, GATES, CELL, W, BR, heightAt, segHitsBox } from './world.js';

const M4 = THREE.Matrix4, V3 = THREE.Vector3, Q = THREE.Quaternion;
const std = (color, roughness = 0.75, o) => new THREE.MeshStandardMaterial({ color, roughness, ...o });
const TILE = { stone: 4.8, paver: 4, ballast: 2.6, plaster: 4, sandstone: 3.4, steel: 2.4, sheet: 1.6, wood: 1.1 };

let assets;
export const loadAssets = () => (assets ||= (async () => {
  const tl = new THREE.TextureLoader(), T = {};
  const tex = (n, srgb) => tl.loadAsync(`/tex/${n}.jpg`).then(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; });
  const [people, gltf, ao] = await Promise.all([loadPeople(), new GLTFLoader().loadAsync('/station.glb'), tex('floor_ao'), ...Object.keys(TILE).map(async k => {
    const [map, normalMap, roughnessMap] = await Promise.all([tex(k, true), tex(k + '_n'), tex(k + '_r')]); T[k] = { map, normalMap, roughnessMap };
    for (const t of [map, normalMap, roughnessMap]) { t.repeat.setScalar(1 / TILE[k]); if (k === 'sheet') t.rotation = Math.PI / 2; }
  })]);
  ao.channel = 1; ao.flipY = false; // glTF UVs start at the top
  ao.wrapS = ao.wrapT = THREE.ClampToEdgeWrapping; ao.needsUpdate = true;
  const mats = {};
  gltf.scene.traverse(o => {
    if (!o.isMesh) return; const n = o.material.name, key = n.split('_')[0], floor = o.geometry.attributes.uv1 && ['stone', 'paver', 'ballast'].includes(key) && !/^bridge/.test(o.name) && /^floor/.test(o.parent.name + o.name);
    const id = n + (floor ? '+ao' : '');
    if (!mats[id]) {
      const m = mats[id] = std(o.material.color.clone(), 0.6); m.name = n; if (T[key]) Object.assign(m, T[key], { roughness: 1 }); m.side = THREE.DoubleSide;
      if (floor) { m.aoMap = ao; m.aoMapIntensity = 1.15; }
      if (key === 'steel') { m.metalness = /silver|rail/.test(n) ? 0.65 : 0.1; m.normalScale.setScalar(0.4); }
      if (n === 'flat_glass') { m.roughness = 0.08; m.metalness = 0.5; }
      if (key === 'glow') { mats[id] = new THREE.MeshBasicMaterial({ color: new THREE.Color(o.material.color).multiplyScalar(1.6) }); }
      if (n === 'sky_panel') { mats[id] = new THREE.MeshBasicMaterial({ color: 0xf3efe0, transparent: true, opacity: 0.92, side: THREE.DoubleSide }); }
    }
    o.material = mats[id]; o.castShadow = key !== 'glow' && n !== 'sky_panel' && !floor; o.receiveShadow = true;
  });
  return { people, station: gltf.scene };
})());

export class View {
  constructor(sim, canvas, A) {
    this.sim = sim; this.mode = 'behind'; this.yaw = Math.PI; this.pitch = 0.2; this.shake = 0; this.parts = [];
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.ratio = Math.min(devicePixelRatio, 1.5); this.r.shadowMap.enabled = true; this.r.shadowMap.type = THREE.PCFShadowMap;
    this.r.toneMapping = THREE.ACESFilmicToneMapping; this.r.toneMappingExposure = 1.12;
    const s = this.scene = new THREE.Scene(), sky = 0xd9cdb8; s.background = new THREE.Color(sky); s.fog = new THREE.Fog(sky, 30, 150);
    this.cam = new THREE.PerspectiveCamera(60, 1, 0.12, 240);
    // soft daylight from above for reflections and shade
    const env = new THREE.Scene(), pm = new THREE.PMREMGenerator(this.r); env.add(new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 p; void main(){ float h = normalize(p).y; vec3 c = mix(vec3(.30,.25,.20), vec3(.80,.76,.68), smoothstep(-.35,.25,h)); c = mix(c, vec3(1.25,1.22,1.15), smoothstep(.35,.95,h)); gl_FragColor = vec4(c, 1.); }' })));
    s.environment = pm.fromScene(env, 0.02).texture; s.environmentIntensity = 0.72;
    s.add(this.hemi = new THREE.HemisphereLight(0xfff6e6, 0x8d7a66, 0.5));
    this.sun = new THREE.DirectionalLight(0xffdfb0, 3.6); this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -26; sc.right = sc.top = 26; sc.far = 80; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.035; this.sun.shadow.intensity = 0.82; s.add(this.sun, this.sun.target);
    const st = this.st = A.station.clone(true); s.add(st); const by = n => st.children.find(c => c.name === n) || st.getObjectByName(n);
    this.roof = by('roof'); this.bridge = by('bridge'); this.canopy = by('canopy'); const fan = by('fan'), coach = by('coach'), engine = by('engine');
    for (const o of [fan, coach, engine]) o.removeFromParent();
    this.overhead = new THREE.Group(); s.add(this.overhead);
    st.updateMatrixWorld(true); st.traverse(o => { o.matrixAutoUpdate = false; });
    this.fans = []; for (const x of [-42, -30, -18, -6, 6, 18, 30, 42]) for (const z of [8.5, 24.5, 36]) { const f = fan.clone(true); f.position.set(x, 7.6, z); this.overhead.add(f); this.fans.push(f); }
    this.trains = sim.trains.map(t => { const g = new THREE.Group(), e = engine.clone(true); e.position.z = 24; g.add(e); for (const z of [8, -8, -24]) { const c = coach.clone(true); c.position.z = z; g.add(c); } g.position.x = t.x; s.add(g); return g; });
    this.boards = new Boards(s, sim, this.overhead); this.crowd = new Crowd(s, A.people, sim);
    this.cowAndProps(); this.resize(); this._onr = () => this.resize(); addEventListener('resize', this._onr); this.warm();
  }
  warm() { // draw everything once, tiny, so nothing has to be sent to the graphics chip in the middle of a match
    const undo = [], set = (o, k, v) => { const old = o[k]; undo.push(() => { o[k] = old; }); o[k] = v; };
    this.scene.traverse(o => { set(o, 'visible', true); set(o, 'frustumCulled', false); if (o.isInstancedMesh) set(o, 'count', Math.max(1, o.count)); else if (o.geometry?.isInstancedBufferGeometry) set(o.geometry, 'instanceCount', 1); });
    this.r.setViewport(0, 0, 16, 16); this.r.render(this.scene, this.cam); undo.reverse().forEach(f => f()); this.resize();
  }
  dispose() { removeEventListener('resize', this._onr); this.r.dispose(); }
  resize() { this.r.setPixelRatio(this.ratio); this.r.setSize(innerWidth, innerHeight, false); this.cam.aspect = innerWidth / innerHeight; this.cam.updateProjectionMatrix(); }
  cowAndProps() {
    const w = std(0xe9e1d2, 0.9), br = std(0x7a5236, 0.9), dk = std(0x1c1715, 0.4), g = this.cow = new THREE.Group(); this.cowPh = 0;
    const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    add(new THREE.CapsuleGeometry(0.42, 1.0, 8, 18).rotateX(Math.PI / 2), w, 0, 1, 0); add(new THREE.SphereGeometry(0.24, 14, 10), w, 0, 1.42, 0.34); add(new THREE.SphereGeometry(0.3, 14, 10).scale(1, 0.9, 1.3), br, 0.16, 1.1, -0.2);
    add(new THREE.CapsuleGeometry(0.2, 0.4, 6, 12).rotateX(0.7), w, 0, 1.25, 0.8); add(new THREE.CapsuleGeometry(0.16, 0.3, 6, 12).rotateX(1.25), w, 0, 1.42, 1.15); add(new THREE.SphereGeometry(0.13, 10, 8), std(0x6b4a40), 0, 1.35, 1.38);
    for (const s of [-1, 1]) { add(new THREE.ConeGeometry(0.05, 0.3, 8).rotateZ(-s * 0.5), dk, s * 0.15, 1.68, 1.02); add(new THREE.SphereGeometry(0.035, 8, 6), dk, s * 0.14, 1.5, 1.18); add(new THREE.SphereGeometry(0.1, 8, 6).scale(1.5, 0.5, 0.8), w, s * 0.25, 1.52, 0.98); }
    this.cowLegs = [[-0.22, 0.52], [0.22, 0.52], [-0.22, -0.52], [0.22, -0.52]].map(([x, z]) => add(new THREE.CapsuleGeometry(0.085, 0.55, 4, 10).translate(0, -0.3, 0), w, x, 0.68, z)); this.scene.add(g);
    const inst = (geo, n, m) => { const o = new THREE.InstancedMesh(geo, m, n); o.frustumCulled = false; o.castShadow = o.receiveShadow = true; o.setColorAt(0, new THREE.Color(1, 1, 1)); o.count = 0; this.scene.add(o); return o; };
    this.boxes = inst(new THREE.BoxGeometry(2, 2, 2), 170, std(0xffffff, 0.62)); this.trim = inst(new THREE.BoxGeometry(2.04, 0.16, 2.04), 170, std(0x2b2320, 0.5)); this.balls = inst(new THREE.SphereGeometry(1, 16, 12), 120, std(0xffffff, 0.7));
    const pot = [[0, -1], [0.45, -0.95], [0.82, -0.62], [1, -0.1], [0.9, 0.36], [0.58, 0.66], [0.42, 0.76], [0.44, 0.9], [0.6, 1], [0.56, 1.04], [0.36, 0.92], [0.33, 0.7], [0, 0.6]].map(a => new THREE.Vector2(...a));
    this.pots = inst(new THREE.LatheGeometry(pot, 24), 40, std(0xffffff, 0.92));
    this.coins = inst(new THREE.BoxGeometry(0.2, 0.05, 0.14), 60, std(0x6b3f22, 0.5, { emissive: 0xc98a2a, emissiveIntensity: 0.35 }));
    const sp = document.createElement('canvas'); sp.width = sp.height = 64; const q = sp.getContext('2d'), gr = q.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = gr; q.fillRect(0, 0, 64, 64);
    this.puffs = Array.from({ length: 90 }, () => { const o = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.pt ||= new THREE.CanvasTexture(sp), color: 0xcbb897, transparent: true, depthWrite: false })); o.visible = false; this.scene.add(o); return o; });
    const ring = (r0, r1, c, o) => { const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false })); m.visible = false; this.scene.add(m); return m; };
    this.ring = ring(0.4, 0.46, 0xffffff, 0.8); this.me = ring(0.42, 0.5, 0x37e08a, 0.85); this.scan = ring(SCAN.r - 0.25, SCAN.r, 0x6a1fff, 0.8);
    // footprints: one sole shape, drawn many times
    const sole = new THREE.CircleGeometry(0.17, 14).rotateX(-Math.PI / 2).scale(1, 1, 1.9); this.prints = new THREE.InstancedMesh(sole, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false, depthTest: false, toneMapped: false }), SCAN.max); this.prints.count = 0; this.prints.frustumCulled = false; this.scene.add(this.prints);
    this.bars = new THREE.Group(); this.bars.visible = false; this.scene.add(this.bars); for (const x of GATES) for (let i = 0; i < 12; i++) for (const y of [0.55, 1.05]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.1), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xf4ead8 : 0xd8281c })); b.position.set(x - 2.75 + i * 0.5, y, 42.9); this.bars.add(b); }
    this.lockup();
    this.cams = Array.from({ length: 16 }, () => { const m = ring(CCTV.r - 0.16, CCTV.r, 0x2fb4ff, 0.9); m.material.depthTest = false; return m; }); this.zones = Array.from({ length: 8 }, () => ring(3.05, 3.2, 0xff5a36, 0.8));
    this.m = new M4(); this.p = new V3(); this.q = new Q(); this.s = new V3(); this.c = new THREE.Color();
  }
  lockup() { // the police cell: bars are one mesh, the door swings
    const o = obstacles.find(o => o.kind === 'cell'), g = new THREE.Group(), steel = std(0x3b4248, 0.45, { metalness: 0.6 }), DOOR = 1.3, m = new M4();
    const bars = (list, parent) => { const k = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.028, 0.028, o.h, 8), steel, list.length); list.forEach(([x, z], i) => k.setMatrixAt(i, m.makeTranslation(x, o.h / 2, z))); k.castShadow = true; k.frustumCulled = false; parent.add(k); };
    const rail = (x, y, z, w, d, parent, h = 0.08) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), steel); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; parent.add(b); };
    const list = [], cx = CELL.x; for (let x = o.x0; x <= o.x1 + 0.01; x += 0.2) if (Math.abs(x - cx) > DOOR / 2 - 0.05) list.push([x, o.z0]); for (let z = o.z0 + 0.2; z < o.z1; z += 0.2) list.push([o.x0, z], [o.x1, z]); bars(list, g);
    for (const y of [0.06, 1.05, o.h - 0.04]) { for (const s of [-1, 1]) { const w = (o.w - DOOR) / 2; rail(cx + s * (DOOR + w) / 2, y, o.z0, w, 0.09, g); rail(s < 0 ? o.x0 : o.x1, y, o.z, 0.09, o.d, g); } } rail(cx, o.h - 0.04, o.z0, DOOR, 0.09, g, 0.12);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.d).rotateX(-Math.PI / 2), std(0x6f675c, 0.95)); floor.position.set(o.x, 0.015, o.z); floor.receiveShadow = true; g.add(floor);
    const bench = std(0x7a5236, 0.8), b = new THREE.Mesh(new THREE.BoxGeometry(o.w - 0.3, 0.09, 0.4), bench); b.position.set(o.x, 0.45, o.z1 - 0.22); b.castShadow = b.receiveShadow = true; g.add(b);
    const door = this.door = new THREE.Group(); door.position.set(cx - DOOR / 2, 0, o.z0); const dl = []; for (let x = 0.04; x < DOOR; x += 0.17) dl.push([x, 0]); bars(dl, door); for (const y of [0.1, 1.05, o.h - 0.14]) rail(DOOR / 2, y, 0, DOOR, 0.07, door); const lock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.14), std(0xd8a21c, 0.35, { metalness: 0.7 })); lock.position.set(DOOR - 0.12, 1.1, -0.04); lock.castShadow = true; door.add(lock); g.add(door);
    this.scene.add(g); this.doorT = 0;
  }
  puff(x, y, z, n, sp = 2, size = 0.5) { for (let i = 0; i < n && this.parts.length < 90; i++) { const a = Math.random() * 6.28; this.parts.push({ x, y, z, vx: Math.cos(a) * sp * Math.random(), vy: Math.random() * sp * 0.5, vz: Math.sin(a) * sp * Math.random(), t: 0.7, s: size * (0.6 + Math.random() * 0.8) }); } }
  things(dt) {
    const { m, p, q, s, c, sim } = this; let nb = 0, ns = 0, n = 0, np = 0;
    for (const o of sim.props) {
      const t = o.body.translation(), r = o.body.rotation(); p.set(t.x, t.y, t.z); q.set(r.x, r.y, r.z, r.w);
      if (o.kind === 'ball' && o.size[0] > 0.2) { if (np < 40) { this.pots.setMatrixAt(np, m.compose(p, q, s.setScalar(o.size[0]))); this.pots.setColorAt(np++, c.set(0x9c4f2c)); } }
      else if (o.kind === 'ball' && ns < 120) { this.balls.setMatrixAt(ns, m.compose(p, q, s.setScalar(o.size[0]))); this.balls.setColorAt(ns++, c.set(o.color)); }
      else if (o.kind === 'box' && nb < 170) { this.boxes.setMatrixAt(nb, m.compose(p, q, s.set(...o.size))); this.trim.setMatrixAt(nb, m); this.boxes.setColorAt(nb++, c.set(o.color)); }
    }
    for (const l of sim.loose) if (n < 60) this.coins.setMatrixAt(n++, m.makeRotationY(sim.time * 2).setPosition(l.x, (l.y || 0) + 0.12, l.z));
    this.boxes.count = this.trim.count = nb; this.balls.count = ns; this.pots.count = np; this.coins.count = n; for (const k of [this.boxes, this.trim, this.balls, this.pots, this.coins]) { k.instanceMatrix.needsUpdate = true; k.instanceColor.needsUpdate = true; }
    this.parts = this.parts.filter(k => (k.t -= dt) > 0); this.puffs.forEach((o, i) => { const k = this.parts[i]; o.visible = !!k; if (!k) return; k.x += k.vx * dt; k.y += k.vy * dt; k.z += k.vz * dt; k.vx *= 0.96; k.vz *= 0.96; o.position.set(k.x, k.y, k.z); o.scale.setScalar(k.s * (1.6 - k.t)); o.material.opacity = Math.min(1, k.t * 1.6); });
    this.bars.visible = sim.gatesShut > sim.time; if (this.bars.visible) { const e = this.cam.position; for (const b of this.bars.children) b.visible = !(Math.abs(b.position.z - e.z) < 2.5 && Math.abs(b.position.x - e.x) < 5); } // not right in front of the lens
    const P = sim.player?.prints; if (P !== this.printsFor) {
      this.printsFor = P; this.prints.count = P ? P.list.length : 0; const o = new THREE.Object3D(), c = new THREE.Color(), old = new THREE.Color(0xb48cff), fresh = new THREE.Color(0x4a00e0);
      P?.list.forEach((p, i) => { const s = i % 2 ? 0.2 : -0.2; o.position.set(p.x + Math.cos(p.yaw) * s, p.y + 0.05, p.z - Math.sin(p.yaw) * s); o.rotation.y = p.yaw; o.updateMatrix(); this.prints.setMatrixAt(i, o.matrix); this.prints.setColorAt(i, c.lerpColors(fresh, old, Math.min(1, p.age / SCAN.keep))); });
      this.prints.instanceMatrix.needsUpdate = true; if (this.prints.instanceColor) this.prints.instanceColor.needsUpdate = true;
    }
    this.doorT = Math.max(0, this.doorT - dt); const da = this.doorT > 0 ? 1.7 : 0; if (this.door.rotation.y !== da) { this.door.rotation.y += (da - this.door.rotation.y) * Math.min(1, dt * 9); if (Math.abs(da - this.door.rotation.y) < 0.004) this.door.rotation.y = da; }
    const sw = P ? (sim.time - P.at) / 0.8 : 2; this.scan.visible = sw >= 0 && sw < 1; if (this.scan.visible) { this.scan.position.set(P.x, P.y + 0.07, P.z); this.scan.scale.setScalar(Math.max(0.02, sw)); }
    this.cams.forEach((z, i) => { const k = sim.player?.cctv?.spots[i]; z.visible = !!k; if (k) z.position.set(k.x, k.y + 0.06, k.z); });
    this.zones.forEach((z, i) => { const k = sim.commotions[i]; z.visible = !!k && sim.player?.role === 'police'; if (k) { z.position.set(k.x, 0.05, k.z); z.scale.setScalar(1 - k.calm * 0.7); } });
    const w = sim.cow; this.cowPh += w.speed * dt * 3; this.cow.position.set(w.x, w.y, w.z); this.cow.rotation.y = w.yaw; this.cowLegs.forEach((g, k) => { g.rotation.x = Math.sin(this.cowPh + (k % 3 ? Math.PI : 0)) * Math.min(0.8, w.speed * 0.4); });
    for (const f of this.fans) f.rotation.y += dt * 9; sim.trains.forEach((t, i) => { this.trains[i].position.z = -38 - t.off; this.trains[i].visible = t.off < 89; });
  }
  frame(a, dt) {
    const { sim } = this, me = sim.player, high = this.mode === 'high'; if (me.state !== 'gone') { this.focus = { x: me.px + (me.x - me.px) * a, y: me.rag ? Math.max(heightAt(me.z, me.lv), me.y) : me.y, z: me.pz + (me.z - me.pz) * a }; if (sim.ex !== undefined) { this.focus.x += sim.ex; this.focus.z += sim.ez; } } // smoothed correction from the server
    const f = this.focus ||= { x: 0, y: 0, z: 30 }; this.fy = this.fy === undefined ? f.y : this.fy + (f.y - this.fy) * Math.min(1, dt * 14);
    this.shake = Math.max(0, this.shake - dt * 2); const sx = (Math.random() - 0.5) * this.shake * 0.14, sy = (Math.random() - 0.5) * this.shake * 0.14, under = high && !me.lv; let look = 0;
    this.scene.environmentIntensity = high ? 0.38 : 0.6; this.hemi.intensity = high ? 0.25 : 0.5; // roof is off in the high view, so sun does more of the work
    this.overhead.visible = this.roof.visible = !high; this.bridge.visible = this.canopy.visible = !under; if (high && me.lv) this.canopy.visible = false;
    if (!high) {
      look = this.yaw - me.yaw; look = Math.atan2(Math.sin(look), Math.cos(look)); if (Math.abs(look) > 2) look = 0; look = Math.max(-1.1, Math.min(1.1, look));
      const ty = this.fy + 1.62, want = this.zoom || 3.9, cp = Math.cos(this.pitch), side = 0.32; // slightly over the shoulder
      const ox = f.x - Math.cos(this.yaw) * side, oz = f.z + Math.sin(this.yaw) * side; let ex = ox - Math.sin(this.yaw) * cp * want, ez = oz - Math.cos(this.yaw) * cp * want, k = 1;
      const block = o => { const h = segHitsBox(f.x, f.z, ex, ez, o); if (h >= 0) k = Math.min(k, h * 0.88); };
      if (!me.lv) { for (const o of obstacles) if (o.kind !== 'cell' && (o.h || o.kind === 'stair')) block(o); for (const t of sim.trains) if (t.off < 40) block(t.box); }
      for (const [v, lo, hi, p0] of [[ex, W.x0, W.x1, f.x], [ez, W.z0, W.z1, f.z]]) { if (v < lo) k = Math.min(k, (p0 - lo) / (p0 - v) * 0.93); if (v > hi) k = Math.min(k, (hi - p0) / (v - p0) * 0.93); }
      this.dist = Math.min(k, (this.dist ?? 1) + dt * 2); k = Math.max(0.12, this.dist); ex = ox + (ex - ox) * k; ez = oz + (ez - oz) * k;
      let ey = ty + 0.12 + Math.sin(this.pitch) * want * k; if (me.lv) ey = Math.max(ey, heightAt(ez, 1) + 0.7); this.cam.position.set(ex + sx, Math.max(0.3, ey) + sy, ez); this.cam.lookAt(ox + sx + Math.sin(this.yaw) * 2, ty - Math.sin(this.pitch) * 2 + 0.08, oz + Math.cos(this.yaw) * 2);
      this.fov(me.running && me.speed > 4 ? 69 : 60, dt); this.scene.fog.near = 28; this.scene.fog.far = 150;
    } else {
      const c = this.hc ||= { x: f.x, z: f.z }, e = Math.min(1, dt * 6); c.x += (f.x + me.vx * 0.5 - c.x) * e; c.z += (f.z + me.vz * 0.5 - c.z) * e;
      const back = Math.max(1, Math.min(13, W.z1 - 0.6 - c.z)); // stay inside the front wall, tilting steeper beside it
      this.cam.position.set(c.x + sx, this.fy + 17 + (13 - back) * 0.3 + sy, c.z + back); this.cam.lookAt(c.x + sx, this.fy + 0.6, c.z); this.fov(40, dt * 9); this.scene.fog.near = 60; this.scene.fog.far = 170;
    }
    this.cam.updateMatrixWorld(); this.crowd.update(a, dt, this.cam, f, high, look, under, !high && Math.hypot(this.cam.position.x - f.x, this.cam.position.z - f.z) < 1.1); this.things(dt); this.boards.tick();
    this.me.visible = high && me.state !== 'gone'; this.me.position.set(f.x, f.y + 0.05, f.z);
    const tg = me.steal?.o || me.check?.o || (me.role === 'thief' && me.state === 'walk' && sim.stealTarget(me)); this.ring.visible = !!tg; if (tg) { this.ring.position.set(tg.x, tg.y + 0.04, tg.z); this.ring.material.color.set(me.steal || me.check ? 0xffd21f : 0xffffff); }
    const gx = Math.round(f.x / 2) * 2, gz = Math.round(f.z / 2) * 2 - (high ? 2 : 0); this.sun.position.set(gx + 15, 42, gz + 11); this.sun.target.position.set(gx, 0, gz);
    this.r.render(this.scene, this.cam);
  }
  fov(v, dt) { const n = this.cam.fov + (v - this.cam.fov) * Math.min(1, dt * 6); if (Math.abs(n - this.cam.fov) > 0.01) { this.cam.fov = n; this.cam.updateProjectionMatrix(); } }
  project(x, y, z) { const v = (this._v ||= new V3()).set(x, y, z).project(this.cam); return v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1 ? null : [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; }
}
