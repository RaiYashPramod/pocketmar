// Signs and live departure boards. Boards read the same train schedule the simulation runs on.
import * as THREE from 'three';
import { SERVICES } from './services.js';
import { TRACKS, GATES, obstacles, BR } from './world.js';
const tex = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { c, g: c.getContext('2d'), t }; };
const FONT = '"Arial Narrow","Helvetica Neue","Kohinoor Devanagari",sans-serif';
const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
export class Boards {
  constructor(scene, sim, roof) {
    this.sim = sim; this.dark = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.5 }); this.g = new THREE.Group(); scene.add(this.g); this.roof = roof;
    // main concourse board
    this.main = tex(1536, 512); this.panel(this.main.t, 13.5, 4.5, 0, 6.35, 1.2, 0, roof, true);
    this.name(['भीड़पुर जंक्शन', 'BHEEDPUR JN.'], 'समुद्र तल से ऊँचाई 214 मी.', 9, 2.6, -22, 6.6, 0.8, roof); this.name(['भीड़पुर जंक्शन', 'BHEEDPUR JN.'], 'M.S.L. 214 M', 9, 2.6, 22, 6.6, 0.8, roof);
    // one indicator per platform end
    const px = [-43.5, -24, 0, 24, 43.5];
    this.plat = px.map((x, i) => { const b = tex(768, 192); b.k = Math.min(i, 3); b.n = i + 1; this.panel(b.t, 5.2, 1.3, x, 4.75, -3.2, 0, roof, true); this.panel(b.t, 5.2, 1.3, x, 4.75, -34.5, 0, roof, true); return b; });
    px.forEach((x, i) => { this.sign([`प्लेटफॉर्म ${i + 1}`, `PLATFORM ${i + 1}`], 2.6, 0.8, x, 3.55, -3.2, '#f0c21c', '#14110a', roof, 0, true); });
    for (const x of [-30, -6, 18]) this.name(['भीड़पुर जंक्शन', 'BHEEDPUR JN.'], '', 4.2, 1.3, x + 3, 3.2, -62, this.g, true);
    GATES.forEach(x => { this.sign(['निकास  EXIT'], 4.6, 0.95, x, 5.15, 43.7, '#0f6b3d', '#fff', this.g, Math.PI); this.sign(['प्रवेश  ENTRY'], 4.6, 0.95, x, 5.15, 45.1, '#174a8c', '#fff', this.g); });
    BR.stairs.forEach((x, i) => { this.sign([`↑ पैदल पुल  FOOT BRIDGE`], 2.9, 0.55, x, 2.75, BR.foot + 0.05, '#174a8c', '#fff', this.g); this.sign([`↓ प्लेटफॉर्म ${i + 1} PLATFORM`], 2.9, 0.5, x, BR.y + 2.35, BR.z1 - 0.1, '#f0c21c', '#14110a', this.g, Math.PI); });
    for (const o of obstacles) {
      if (o.kind === 'stall') this.sign([{ CHAI: 'चाय  GARAM CHAI', SAMOSA: 'समोसा  SNACKS', BOOKS: 'पुस्तक  BOOK STALL', PAAN: 'पान  PAAN', KAPDA: 'कपड़ा  KAPDA' }[o.label]], o.w * 0.82, 0.42, o.x, 2.78, o.z1 + 0.09, '#fdf3d6', { CHAI: '#a52a1f', SAMOSA: '#1f6b45', BOOKS: '#1f4c8a', PAAN: '#1f6b45', KAPDA: '#9a4a10' }[o.label], this.g);
      if (o.kind === 'ticket') this.sign(['टिकट घर  TICKET COUNTER'], 6, 0.6, o.x, 3.05, o.z1 + 1.02, '#174a8c', '#fff', this.g);
      if (o.kind === 'booth') this.sign(['उद्घोषणा कक्ष  P.A. ROOM'], 4.2, 0.5, o.x, 2.95, o.z1 + 1.0, '#fdf3d6', '#14110a', this.g);
      if (o.kind === 'hq') this.sign(['पुलिस चौकी  POLICE'], 5, 0.7, o.x, 3.2, o.z0 - 1.02, '#1f3f7a', '#fff', this.g, Math.PI);
      if (o.kind === 'pillar' && o.w > 1) for (const [dx, dz, r] of [[0, 0.57, 0], [0, -0.57, Math.PI], [0.57, 0, Math.PI / 2], [-0.57, 0, -Math.PI / 2]]) this.poster(o.x + dx, 1.95, o.z + dz, r, Math.abs(Math.round(o.x + o.z + r * 3)) % 4);
    }
    for (const x of [-24, 0, 24]) for (const z of [-20.95, -57.95]) this.poster(x, 2.5, z + 0.45 + 0.08, 0, 0, 0.75);
    this.clockT = tex(256, 256); for (const x of [-12, 12]) { const m = new THREE.Mesh(new THREE.CircleGeometry(0.75, 32), new THREE.MeshStandardMaterial({ map: this.clockT.t, roughness: 0.4 })); m.position.set(x, 6.6, 10.75); this.g.add(m); }
    this.tick(true);
  }
  mesh(t, w, h, x, y, z, r, parent, glow, both) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow ? new THREE.MeshBasicMaterial({ map: t, toneMapped: false }) : new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 })); m.position.set(x, y, z); m.rotation.y = r; parent.add(m);
    if (both) { const b = m.clone(); b.rotation.y = r + Math.PI; b.position.z -= Math.cos(r) * 0.2; parent.add(b); } return m;
  }
  panel(t, w, h, x, y, z, r, parent, glow) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, h + 0.24, 0.18), this.dark); f.position.set(x, y, z); f.castShadow = true; parent.add(f); this.mesh(t, w, h, x, y, z + 0.1, r, parent, glow, true);
    for (const s of [-1, 1]) { const rod = new THREE.Mesh(new THREE.BoxGeometry(0.05, 9.2 - y - h / 2, 0.05), this.dark); rod.position.set(x + s * w * 0.4, (9.2 + y + h / 2) / 2, z); parent.add(rod); }
  }
  face(lines, w, h, bg, fg, foot) {
    const H = 192, W = Math.round(H * w / h), b = tex(W, H), g = b.g; g.fillStyle = bg; g.fillRect(0, 0, W, H); g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(8, 8, W - 16, H - 16);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; const n = lines.length, hh = foot ? H - 34 : H;
    lines.forEach((l, i) => { let s = n > 1 ? 74 : 112; do { g.font = `700 ${s}px ${FONT}`; s -= 3; } while (g.measureText(l).width > W - 50); g.fillText(l, W / 2, 6 + hh * (i + 0.5) / n + (n > 1 ? (i ? -4 : 6) : 0)); });
    if (foot) { g.font = `600 24px ${FONT}`; g.fillText(foot, W / 2, H - 28); }
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(60,40,20,${Math.random() * 0.07})`; const r = Math.random() * 16; g.fillRect(Math.random() * W, Math.random() * H, r, r * (Math.random() * 2)); } // dust
    b.t.needsUpdate = true; return b.t;
  }
  sign(lines, w, h, x, y, z, bg, fg, parent, r = 0, both = false) {
    const d = Math.cos(r); const f = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.05), this.dark); f.position.set(x, y, z - 0.03 * d); parent.add(f);
    const t = this.face(lines, w, h, bg, fg); if (both) this.mesh(t, w, h, x, y, z - 0.06 * d, r + Math.PI, parent); return this.mesh(t, w, h, x, y, z, r, parent);
  }
  name(lines, foot, w, h, x, y, z, parent, posts) {
    const t = this.face(lines, w, h, '#f2c619', '#15110a', foot), f = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.12), this.dark); f.position.set(x, y, z); f.castShadow = true; parent.add(f); this.mesh(t, w, h, x, y, z + 0.07, 0, parent, false, false); this.mesh(t, w, h, x, y, z - 0.07, Math.PI, parent);
    for (const s of [-1, 1]) { const H = posts ? y : 9.2 - y, p = new THREE.Mesh(new THREE.BoxGeometry(0.09, H, 0.09), this.dark); p.position.set(x + s * w * 0.42, posts ? H / 2 : y + H / 2, z); parent.add(p); }
  }
  poster(x, y, z, r, i, k = 1) {
    this.posters ||= [['#f7e9c4', '#a01c14', ['जेबकतरों से', 'सावधान!'], 'BEWARE OF PICKPOCKETS'], ['#14407a', '#ffffff', ['स्वच्छ स्टेशन', 'सुंदर स्टेशन'], 'KEEP YOUR STATION CLEAN'], ['#d8461f', '#fff4d0', ['ज्वाला', 'मसाला चाय'], 'JWALA MASALA CHAI  ₹10'], ['#1d6b4a', '#fdf3c8', ['रानी', 'साड़ी सेंटर'], 'RANI SAREE CENTRE, STATION ROAD']].map(([bg, fg, l, foot]) => {
      const b = tex(320, 440), g = b.g; g.fillStyle = bg; g.fillRect(0, 0, 320, 440); g.fillStyle = fg; g.fillRect(16, 330, 288, 5); g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, 300, 420); g.textAlign = 'center'; g.font = `800 56px ${FONT}`; g.fillText(l[0], 160, 215, 280); g.fillText(l[1], 160, 285, 280); g.font = `700 24px ${FONT}`; g.fillText(foot, 160, 382, 280);
      g.beginPath(); g.arc(160, 95, 52, 0, 7); g.lineWidth = 10; g.stroke(); g.fillRect(132, 78, 56, 38); g.globalAlpha = 0.07; g.fillStyle = '#3a2814'; for (let q = 0; q < 200; q++) g.fillRect(Math.random() * 320, Math.random() * 440, Math.random() * 30, Math.random() * 12); g.globalAlpha = 1; b.t.needsUpdate = true; return b.t;
    });
    this.mesh(this.posters[i], 0.86 * k, 1.18 * k, x, y, z, r, this.g);
  }
  rows() {
    const { sim } = this, now = sim.clock;
    return sim.trains.map(t => {
      const eta = t.state === 'away' ? (t.t + 5) / 6 : t.state === 'arriving' ? t.t / 6 : 0, S = SERVICES[t.svc];
      const st = t.state === 'away' ? (t.t < 9 ? ['ARRIVING', '#ffd23c'] : t.late ? [`LATE ${t.late} MIN`, '#ff5a3c'] : ['ON TIME', '#58e07a']) : t.state === 'arriving' ? ['ARRIVING', '#ffd23c'] : t.state === 'stopped' ? (t.t < 8 ? ['DEPARTING', '#ff5a3c'] : ['BOARDING', '#58e07a']) : ['DEPARTED', '#9a9a9a'];
      if (t.state === 'away') t.dep = now + eta + 22 / 6;
      const dep = t.dep ??= now + 3; return { t, S, dep, sched: dep - t.late, st, eta };
    });
  }
  tick(force) {
    const rows = this.rows(), key = hhmm(this.sim.clock) + rows.map(r => r.t.svc + r.st[0] + hhmm(r.dep)).join(); if (!force && key === this.key) return; this.key = key;
    const { g, t } = this.main; g.fillStyle = '#070809'; g.fillRect(0, 0, 1536, 512); g.fillStyle = '#12408a'; g.fillRect(0, 0, 1536, 74); g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = `700 44px ${FONT}`; g.fillText('प्रस्थान  DEPARTURES', 28, 39); g.textAlign = 'right'; g.font = '700 50px Menlo,monospace'; g.fillText(hhmm(this.sim.clock), 1508, 39);
    const X = [28, 208, 700, 900, 1062, 1178]; g.textAlign = 'left'; g.font = `700 27px ${FONT}`; g.fillStyle = '#7fb4ff'; ['गाड़ी सं. No.', 'गाड़ी का नाम  Train name', 'गंतव्य To', 'समय Time', 'प्ले. PF', 'स्थिति Status'].forEach((h, i) => g.fillText(h, X[i], 104));
    rows.slice().sort((a, b) => a.dep - b.dep).forEach((r, i) => { const y = 172 + i * 88; g.fillStyle = i % 2 ? '#0c0e10' : '#14171a'; g.fillRect(0, y - 42, 1536, 84); g.font = '700 40px Menlo,monospace'; g.fillStyle = '#ffb12b'; g.fillText(r.S.no, X[0], y); g.fillText(hhmm(r.sched), X[3], y); g.fillText(String(r.t.k + 1), X[4] + 22, y); g.font = `700 38px ${FONT}`; g.fillText(r.S.name, X[1], y - 15, 470); g.font = `600 27px ${FONT}`; g.fillStyle = '#d99a3a'; g.fillText(r.S.hi, X[1], y + 21, 470); g.font = `700 36px ${FONT}`; g.fillStyle = '#ffb12b'; g.fillText(r.S.to, X[2], y, 180); g.fillStyle = r.st[1]; g.font = `700 40px ${FONT}`; g.fillText(r.st[0], X[5], y, 330); });
    g.globalAlpha = 0.16; g.fillStyle = '#000'; for (let y = 0; y < 512; y += 4) g.fillRect(0, y, 1536, 1.6); g.globalAlpha = 1; t.needsUpdate = true;
    for (const b of this.plat) {
      const r = rows[b.k], q = b.g; q.fillStyle = '#060707'; q.fillRect(0, 0, 768, 192); q.textBaseline = 'middle'; q.textAlign = 'left'; q.fillStyle = '#ff9d1f'; q.font = '700 52px Menlo,monospace'; q.fillText(r.S.no, 20, 46); q.fillText(hhmm(r.dep), 590, 46); q.font = `700 44px ${FONT}`; q.fillText(r.S.name, 200, 47, 375); q.font = `700 38px ${FONT}`; q.fillText(`${r.S.hi}  →  ${r.S.toHi}`, 20, 106, 728);
      q.fillStyle = r.st[1]; q.font = `700 36px ${FONT}`; q.fillText(r.st[0], 20, 160); q.fillStyle = '#ff9d1f'; q.textAlign = 'right'; q.fillText('ENG  S1  S2  S3', 748, 160); q.globalAlpha = 0.18; q.fillStyle = '#000'; for (let y = 0; y < 192; y += 4) q.fillRect(0, y, 768, 1.6); q.globalAlpha = 1; b.t.needsUpdate = true;
    }
    const c = this.clockT.g, m = this.sim.clock; c.fillStyle = '#f7f3e6'; c.fillRect(0, 0, 256, 256); c.translate(128, 128); c.strokeStyle = '#15110a'; c.lineCap = 'round'; for (let i = 0; i < 12; i++) { c.rotate(Math.PI / 6); c.lineWidth = i % 3 === 2 ? 9 : 4; c.beginPath(); c.moveTo(0, -112); c.lineTo(0, -96); c.stroke(); }
    for (const [a, l, w] of [[m / 720, 58, 10], [m / 60, 88, 6]]) { c.save(); c.rotate(a * 2 * Math.PI); c.lineWidth = w; c.beginPath(); c.moveTo(0, 12); c.lineTo(0, -l); c.stroke(); c.restore(); } c.setTransform(1, 0, 0, 1, 0, 0); this.clockT.t.needsUpdate = true;
  }
}
