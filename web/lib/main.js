import { createSim, DT, TUNE, CCTV, needle } from './sim.js';
import { connect } from './remote.js';
import { View, loadAssets } from './render.js';
import { unlock, listen, sound, crowdLevel, announce, duck, near, state as audioState } from './audio.js';
import { obstacles, GATES } from './world.js';
import { createHud, esc } from './hud.js';
import { createVoice, REACH } from './voice.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let sim, view, H, live = false, acc = 0, last = 0, raf = 0, slow = 0, frames = 0, fpsT = 0, fps = 0;
const keys = {};
const COMMON = '<b>WASD</b> walk &nbsp; <b>Shift</b> sprint &nbsp; <b>V</b> switch camera';
$('mp').innerHTML = 'Bheedpur Junction, 17:40, rush hour. Thieves rob the crowd and walk out with the loot. Police pick them out of 220 innocent people.';
$('mk').innerHTML = COMMON;

// ---------- private games: same station, but only people with the code get in ----------
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', asCode = s => { const c = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return c.length === 5 && [...c].every(l => LETTERS.includes(l)) ? c : ''; };
let code = asCode(params.get('game'));
function setCode(c) {
  code = c; const u = new URL(location.href); c ? u.searchParams.set('game', c) : u.searchParams.delete('game'); u.searchParams.delete('role'); history.replaceState(null, '', u);
  $('priv').hidden = !c; $('pub').hidden = !!c; $('code').textContent = c; $('copy').textContent = 'Copy invite link'; $('now').textContent = ''; $('err').textContent = ''; status();
}
$('make').onclick = () => setCode([...crypto.getRandomValues(new Uint32Array(5))].map(n => LETTERS[n % LETTERS.length]).join(''));
$('leave').onclick = () => setCode('');
$('have').onsubmit = e => { e.preventDefault(); const c = asCode($('codein').value); if (c) { $('codein').value = ''; setCode(c); } else $('err').textContent = 'Codes have 5 letters or numbers, without 0, 1, I, L or O.'; };
$('copy').onclick = async () => { const l = `${location.origin}/?game=${code}`; try { await navigator.clipboard.writeText(l); $('copy').textContent = 'Link copied'; } catch { $('copy').textContent = l; } };

let link = null, session = 0, voice = null;
const quiet = () => { voice?.close(); voice = null; };
$('name').value = localStorage.getItem('pm-name') || '';
async function status() { // live numbers on the menu
  if ($('menu').style.display === 'none' || document.hidden) return;
  try {
    const asked = code, s = await (await fetch('/api/ws' + (code ? '?game=' + code : ''))).json(), m = s.matches[0]; if (asked !== code) return;
    $('now').textContent = `Playing now: ${s.thieves} ${s.thieves === 1 ? 'thief' : 'thieves'}, ${s.police} police.` + (m && code ? ` Ends in ${(m.left / 60) | 0}:${String(m.left % 60).padStart(2, '0')}.` : code ? ' No bots, only people you invite. The 4 minutes start when the first person joins.' : m ? ` Match ends in ${(m.left / 60) | 0}:${String(m.left % 60).padStart(2, '0')}.` : ' You would open a new match. Bots fill empty places.');
  } catch { $('now').textContent = ''; }
}
setCode(code); setInterval(status, 5000);
const loading = t => { $('pa').textContent = t; $('pa').style.opacity = t ? 1 : 0; paT = t ? 1e9 : 0; };
function play(role) { // a real match on the server
  unlock(); link?.close(); quiet(); live = false; const mine = ++session, talk = code && $('voice').checked && createVoice((t, tone) => H?.toast(t, tone)).then(v => { if (mine !== session) { v.close(); return null; } return (voice = v); }), name = $('name').value.trim(); localStorage.setItem('pm-name', name);
  $('menu').style.display = 'none'; loading('Entering the station...');
  loadAssets().then(assets => {
    if (mine !== session) return;
    link = connect({ name, role, code, onStart: (s, send) => { if (mine !== session) return; begin(s, assets, s.role); if (talk) talk.then(v => v?.join(send)); }, onVoice: m => voice?.message(m), onState: (t, end) => { if (mine !== session) return; if (end) { live = false; quiet(); loading(''); menu('POCKETMAR', t); } else loading(t); } });
  }).catch(e => { console.error(e); loading(''); menu('POCKETMAR', 'The station did not load. Check your connection and try again.'); });
}
function menu(title, text) { document.exitPointerLock?.(); $('mt').textContent = title; $('mp').textContent = text; $('menu').style.display = ''; status(); }
async function start(role, lab = true) { // practice yard, runs in this tab only
  unlock(); link?.close(); link = null; quiet(); const mine = ++session; live = false;
  $('menu').style.display = 'none';
  loading('Loading station...'); const assets = await loadAssets();
  const s = await createSim({ role, seed: (Math.random() * 1e9) | 0, npcs: 220, lab }); if (mine === session) begin(s, assets, role);
}
function begin(s, assets, role) {
  cancelAnimationFrame(raf); loading(''); sim = s; $('menu').style.display = 'none'; $('tune').style.display = 'none';
  const mode = view?.mode || params.get('cam') || 'behind';
  view?.dispose();
  const old = $('c'), fresh = old.cloneNode(); old.replaceWith(fresh); // new WebGL context per round
  view = new View(sim, fresh, assets); view.mode = mode; view.yaw = sim.player.yaw = Math.PI;
  $('hud').hidden = false; H = createHud(sim, code);
  $('pops').innerHTML = ''; pops.length = 0;
  window.game = { sim, view, audioState, scale: 1, // scale: slow motion / freeze for inspecting moves
    get fps() { return fps; } };
  $('ob').innerHTML = ''; live = true; last = performance.now(); acc = 0; loop(last); lock();
}
const lock = () => { if (view?.mode === 'behind' && live) $('c').requestPointerLock?.()?.catch?.(() => {}); };
document.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => (b.dataset.lab ? start(b.dataset.r) : play(b.dataset.r)); });
document.addEventListener('mousedown', e => { if (e.target.id === 'c') lock(); });
document.addEventListener('mousemove', e => {
  if (H?.wheel && live) return H.wheelMove(e.movementX, e.movementY); // choosing a gesture: the camera holds still
  if (!view || document.pointerLockElement !== $('c')) return;
  view.yaw -= e.movementX * 0.0026; view.pitch = Math.max(-0.1, Math.min(1.1, view.pitch + e.movementY * 0.002));
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; H?.wheelClose(); });
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyJ' && H?.wheel) { const n = H.wheelClose(); if (n && live) sim.player.input.emote = n; } });
addEventListener('keydown', e => {
  if (!live || e.metaKey || e.ctrlKey) return;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  const i = sim.player.input;
  if (e.code === 'Space') { i.dive = true; const me = sim.player; if (me.state === 'cuffed' && me.ring && sim.time >= me.ring.t0) i.ring = needle(me.ring, sim.time); } // the server judges the needle where you saw it
  if (e.code === 'KeyC') { if (sim.lab) sim.player.idle = (sim.player.idle + 1) % 5; else i.casual = true; }
  if (e.code === 'Digit1') i.k1 = true;
  if (e.code === 'Digit2') i.k2 = true;
  if (e.code === 'Digit3') i.k3 = true;
  if (e.code === 'Digit4') i.k4 = true;
  if (e.code === 'KeyF') i.tap = true;
  if (e.code === 'KeyM') voice?.mute();
  if (e.code === 'KeyN') voice?.micOff();
  if (e.code === 'KeyJ') H.wheelOpen();
  if (e.code === 'KeyH') H.help();
  if (/^Digit[1-4]$/.test(e.code)) H.press(e.code[5] - 1);
  if (e.code === 'KeyV') { view.mode = view.mode === 'behind' ? 'high' : 'behind'; view.hc = null; view.mode === 'high' ? document.exitPointerLock?.() : lock(); }
  if (e.code === 'KeyT' && sim.lab) { const t = $('tune').style; t.display = t.display === 'block' ? 'none' : 'block'; document.exitPointerLock?.(); }
});
for (const [k, v] of Object.entries(TUNE)) {
  const l = document.createElement('label'), out = document.createElement('b'), r = document.createElement('input');
  Object.assign(r, { type: 'range', min: v[1], max: v[2], step: 0.05 }); r.value = v[0]; out.textContent = v[0];
  r.oninput = () => { v[0] = +r.value; out.textContent = r.value; };
  l.append(k + ' ', out, r); $('tune').append(l);
}

function readInput() {
  const i = sim.player.input, on = (...k) => k.some(c => keys[c]);
  const f = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown'), r = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft');
  const y = view.mode === 'behind' ? view.yaw : Math.PI, s = Math.sin(y), c = Math.cos(y);
  i.mx = s * f - c * r; i.mz = c * f + s * r;
  i.sprint = on('ShiftLeft', 'ShiftRight'); i.act = !!keys.KeyE; i.use = !!keys.KeyF; i.talk = !!voice?.talk();
}
const pops = [];
function pop(x, y, z, text, cls = '') {
  if (pops.length > 22) pops.shift().el.remove();
  const el = document.createElement('div'); el.className = 'pop ' + cls; el.textContent = text; $('pops').append(el);
  pops.push({ x, y, z, el, t: 1.3 });
}
let paT = 0;
function handleEvents() {
  const now = performance.now();
  const me = sim.player, f = view.focus || me;
  if (view.mode === 'high') listen(f.x, f.z + 2, Math.PI); else listen(f.x, f.z, view.yaw);
  for (const e of sim.events) {
    const d = Math.hypot(e.x - f.x, e.z - f.z, (e.y || 0) - (f.y || 0)), mine = e.id === me.id, any = a => a[Math.floor(Math.random() * a.length)];
    if (e.type === 'announce') { announce([`hi_a${e.svc}`, `hi_${e.kind}${e.plat}`, `en_a${e.svc}`, `en_${e.kind}${e.plat}`]); $('pa').textContent = e.text; $('pa').style.opacity = 1; paT = 6; continue; }
    if (e.type === 'gates') { $('pa').textContent = e.text; $('pa').style.opacity = 1; paT = 4; sound('whistle', f.x, f.z, 0.6, 40); continue; }
    if (e.type === 'alarm') { $('pa').textContent = e.text; $('pa').style.opacity = 1; paT = 4; for (const t of [0, 350, 700]) setTimeout(() => sound('whistle', e.x, e.z, 0.8, 90, 1.25), t); if (me.role === 'police') sound('chime', null, 0, 0.5); }
    if (e.type === 'breakout') { view.doorT = 1.6; sound('thud', e.x, e.z, 0.9, 40, 1.5); }
    if (e.type === 'jailed') { view.doorT = 0.35; sound('thud', e.x, e.z, 1, 40, 0.6); }
    if (e.type === 'emote') { if (e.n === 5 && d < 34) sound('oye', e.x, e.z, 0.9, 18, 0.95 + Math.random() * 0.1); continue; }
    if (H.event(e)) continue;
    if (e.type === 'over') { finish(); continue; }
    if (d > 34) continue;
    if (e.type === 'loot' && !mine) continue; // pickpocketing is silent to everyone else
    const snd = { knock: 'thud', bump: 'bump', tug: 'bump', loot: 'cloth', chor: 'chor', caught: 'whistle', cuff: 'cuff', whistle: 'whistle', slip: 'skid', skid: 'skid' }[e.type];
    if (snd) sound(snd, e.x, e.z, { bump: 0.55, loot: 0.8, skid: 0.5, whistle: 0.45 }[e.type] ?? 1, e.type === 'chor' ? 45 : 26, 0.94 + Math.random() * 0.12);
    if (e.type === 'bump' && e.text && now > shoutT) { shoutT = now + (mine ? 700 : 3500); sound(any(['angry0', 'angry1', 'angry2', 'angry3', 'angry4']), e.x, e.z, 0.9, 16); }
    if (e.type === 'knock') { view.puff(e.x, (e.y || 0) + 0.2, e.z, 6); if (d < 9) view.shake = Math.min(1, view.shake + (mine ? 0.7 : 0.2) * (1 - d / 9)); }
    if (e.type === 'bump' && mine) view.shake = Math.min(1, view.shake + 0.3);
    if (e.type === 'skid') view.puff(e.x, (e.y || 0) + 0.1, e.z, 5);
    if (['caught', 'escape', 'poof'].includes(e.type)) view.puff(e.x, 1, e.z, 14, 2.5, 0.9);
    if (e.type === 'glance' && !(me.steal?.o.id === e.id)) continue;
    if (e.text && e.type !== 'commotion') pop(e.x, 2 + (e.y || 0), e.z, e.text, ['chor', 'caught', 'freed'].includes(e.type) || e.type === 'glance' ? 'r' : ['loot', 'escape', 'calm'].includes(e.type) ? 'y' : ['bump', 'wrong'].includes(e.type) ? 's' : '');
  }
  sim.events.length = 0;
}
function finish() {
  live = false; quiet(); document.exitPointerLock?.();
  sessionStorage.removeItem('pm-room'); const s = sim.stats, won = s.escaped > s.recovered ? 'Thieves win' : 'Police win';
  menu(won, `Escaped with ₹${s.escaped}. Recovered ₹${s.recovered}. Arrests ${s.arrests}. Commotions calmed ${s.resolved}. People knocked over ${s.knocks}.`);
  $('ob').innerHTML = (sim.board || []).map(([n, r, v, b]) => `<tr><td>${esc(n)}</td><td>${r === 'thief' ? 'Thief' : 'Police'}</td><td>${r === 'thief' ? '₹' + v + ' escaped with' : v + ' arrests' + (b ? ', ₹' + b + ' in bribes' : '')}</td></tr>`).join('');
}
function hud(dt) {
  H.update(dt, view);
  paT -= dt; if (paT < 0) $('pa').style.opacity = 0;
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i]; p.t -= dt; p.y += dt * 0.7;
    const q = view.project(p.x, p.y, p.z);
    if (p.t <= 0) { p.el.remove(); pops.splice(i, 1); continue; }
    p.el.style.transform = q ? `translate(${q[0]}px,${q[1]}px) translate(-50%,-50%) scale(${Math.min(1, (1.3 - p.t) * 8)})` : 'translate(-999px,0)';
    p.el.style.opacity = Math.min(1, p.t * 3);
  }
}
function map() {
  const g = $('map').getContext('2d'), k = 1.6, X = x => (x + 48) * k + 1, Z = z => (z + 72) * k + 2, me = sim.player, f = view.focus;
  g.clearRect(0, 0, 156, 190);
  for (const o of obstacles) { g.fillStyle = o.kind === 'pit' ? '#8d7258' : o.kind === 'hq' || o.kind === 'cell' ? '#3b5f9e' : '#a9875a'; g.fillRect(X(o.x0), Z(o.z0), o.w * k, o.d * k); }
  g.fillStyle = '#2f62b5'; for (const t of sim.trains) if (t.off < 5) g.fillRect(X(t.x - 1.6), Z(-70), 3.2 * k, 64 * k);
  g.fillStyle = sim.gatesShut > sim.time ? '#e0321b' : '#1f8f4a'; for (const x of GATES) g.fillRect(X(x - 3), Z(42), 6 * k, 4);
  g.fillStyle = '#ff3b1d'; if (me.role === 'police') for (const m of sim.commotions) { g.beginPath(); g.arc(X(m.x), Z(m.z), 4 + Math.sin(sim.time * 6), 0, 7); g.fill(); }
  g.fillStyle = '#5a10f0'; for (const p of me.prints?.list || []) g.fillRect(X(p.x) - 1, Z(p.z) - 1, 2, 2);
  g.strokeStyle = '#0a84d6'; g.lineWidth = 2; for (const p of me.cctv?.spots || []) { g.beginPath(); g.arc(X(p.x), Z(p.z), CCTV.r * k, 0, 7); g.stroke(); }
  if (sim.jail || sim.inmates?.().length) { g.fillStyle = Math.sin(sim.time * 7) > 0 ? '#fff' : '#ff3b1d'; g.beginPath(); g.arc(X(44.4), Z(34.4), 4, 0, 7); g.fill(); }
  if (me.role === 'thief') { g.fillStyle = '#e08a1e'; g.beginPath(); g.arc(X(30), Z(26), 3, 0, 7); g.fill(); }
  if (f) { g.save(); g.translate(X(f.x), Z(f.z)); g.rotate(-me.yaw); g.fillStyle = '#1c1408'; g.beginPath(); g.moveTo(0, 6); g.lineTo(-4, -4); g.lineTo(4, -4); g.fill(); g.restore(); }
}
let shoutT = 0, stepD = 0, stallT = 3;
function ambience(dt) { // footsteps, vendors, trains, crowd level
  const me = sim.player, f = view.focus; if (me.state === 'walk' && me.speed > 0.5) { stepD += me.speed * dt; const L = me.speed > 3 ? 1.35 : 0.62; if (stepD > L) { stepD = 0; sound('step' + Math.floor(Math.random() * 3), f.x, f.z, me.speed > 3 ? 0.42 : 0.16, 10, 0.9 + Math.random() * 0.2); } }
  if ((stallT -= dt) < 0) { stallT = 4 + Math.random() * 6; const S = obstacles.filter(o => ['CHAI', 'SAMOSA', 'PAAN'].includes(o.label)), o = S[Math.floor(Math.random() * S.length)], n = o.label === 'SAMOSA' ? 'v_samosa' : o.label === 'PAAN' ? 'v_paani' : Math.random() < 0.5 ? 'v_chai1' : 'v_chai2'; sound(n, o.x, o.z, 0.8, 30); }
  if (frames % 30 === 0) { let n = 0; for (const c of sim.chars) if (c.state !== 'gone' && Math.hypot(c.x - f.x, c.z - f.z) < 18) n++; crowdLevel(0.11 + Math.min(1, n / 55) * 0.29); }
}
function loop(now) {
  raf = requestAnimationFrame(loop);
  const real = Math.min(0.1, (now - last) / 1000), dt = real * window.game.scale; last = now;
  if (live) {
    acc = Math.min(acc + dt, DT * 5);
    readInput();
    while (acc >= DT) { sim.step(); acc -= DT; }
    sim.frame?.(dt);
    handleEvents(); if (voice) voice.place(sim.talkers || []); H.voice = voice;
    let k = 0; if (voice && !voice.muted) for (const [, x, z, , on] of sim.talkers || []) if (on) k = Math.max(k, 0.35 + 0.65 * near(x, z, REACH)); duck(k); // a voice close by pushes the station noise down
  } else duck(0);
  view.frame(acc / DT, dt); if (live) ambience(dt);
  if (live) { hud(dt); if (frames % 6 === 0) map(); }
  frames++; fpsT += real;
  if (fpsT > 1) { // drop resolution before dropping frames
    fps = frames / fpsT; frames = 0; fpsT = 0;
    slow = fps < 27 || (fps > 32 && fps < 50) ? slow + 1 : 0; // a steady 30 is the browser's battery-saver cap, not us
    if (slow >= 3 && view.ratio > 0.8) { view.ratio *= 0.85; view.resize(); slow = 0; }
  }
}
if (params.get('role')) (params.get('lab') === null ? play : start)(params.get('role'));
