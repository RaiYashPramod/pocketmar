// Everything drawn over the picture during a match. Elements are made once; each frame only touches what changed.
import { CCTV, SCAN, WHISTLE, LOCK, BUST, ACCUSE, BLEND, blending, needle } from './sim.js';
import { GATES, CELL } from './world.js';
const $ = id => document.getElementById(id);
export const esc = s => String(s).replace(/[<&]/g, c => (c === '<' ? '&lt;' : '&amp;'));
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  cctv: svg('<path d="M3 7l13-3 2 6-13 3zM18 8l3 1M8 13v4H4"/>'), whistle: svg('<circle cx="9" cy="14" r="5"/><path d="M9 9h12v4h-7M9 3v2M4 5l1 2M14 5l-1 2"/>'),
  scan: svg('<ellipse cx="8" cy="9" rx="3" ry="5"/><path d="M6 17h4v2a2 2 0 0 1-4 0z"/><ellipse cx="17" cy="6" rx="2.6" ry="4"/><path d="M15 13h4v2a2 2 0 0 1-4 0z"/>'), gates: svg('<path d="M3 21V9a9 7 0 0 1 18 0v12M8 21V5M12 21V3M16 21V5M3 13h18"/>'),
  ladoo: svg('<circle cx="8" cy="16" r="4.5"/><circle cx="16.5" cy="16" r="4.5"/><circle cx="12" cy="8" r="4.5"/>'), coins: svg('<circle cx="12" cy="12" r="9"/><path d="M8 7h8M8 10h8M9 7c6 0 6 6 0 6l5 5"/>'),
  accuse: svg('<path d="M3 13h11l5-2v5l-5-1H7v3H3zM14 11V8M19 5l2-2M21 9h2M17 4V2"/>'),
};
const POWERS = {
  police: [['cctv', 'CCTV', CCTV.cd, (m, s) => (m.cctv ? m.cctv.to - s.time : 0)], ['whistle', 'Whistle', WHISTLE.cd], ['scan', 'Scan floor', SCAN.cd, (m, s) => (m.prints ? m.prints.to - s.time : 0)], ['gates', 'Lock gates', LOCK.cd, (m, s) => s.gatesShut - s.time]],
  thief: [['ladoo', 'Ladoos', 14], ['coins', 'Coins', 18], ['accuse', 'Accuse', ACCUSE.cd]],
};
const HELP = {
  thief: 'Hold <kbd>E</kbd> behind someone to steal. Let go when they show <b>?</b><br><kbd>1</kbd> ladoos make chasers slip &nbsp; <kbd>2</kbd> coins draw a crowd<br><kbd>3</kbd> accuse the passenger in front: the police look at them<br><kbd>F</kbd> use, sit &nbsp; <kbd>Space</kbd> shove, break free &nbsp; <kbd>C</kbd> act casual<br>Wanted? Sit on a bench or stand casual: forgotten 3 times faster. Caught? <kbd>F</kbd> offers a bribe<br>Friend in jail? Hold <kbd>E</kbd> at the cell door. A key stolen from an officer opens it silently',
  police: '<kbd>F</kbd> search the person in front &nbsp; <kbd>Space</kbd> dive tackle<br><kbd>1</kbd> find the area &nbsp; <kbd>2</kbd> freeze the crowd, a moving thief gets tagged<br><kbd>3</kbd> show footprints &nbsp; <kbd>4</kbd> shut the exits<br>Walk a caught thief to the police station to lock them up. If you fall, they run. They may offer a bribe: no arrest, but the money is yours',
};
const WHEEL = ['Point', 'Shrug', 'Taunt', 'Salute', 'Oye!'], SLICE = Math.PI * 2 / WHEEL.length; // clockwise from the top; the gesture number is the place + 1
const HOW = { search: 'searched you', tackle: 'tackled you' };
const SLIP = 'On the way a ring appears now and then. Space while the needle is on yellow is a shove; enough shoves floor the officer. The longer the walk, the better your chance.', TIP = { search: SLIP, tackle: SLIP, crowd: 'Steal from behind, and let go when they show a question mark.' };

export function createHud(sim, code) {
  const root = $('hud'), th = sim.player.role === 'thief', powers = sim.lab && !th ? [] : POWERS[sim.player.role], cache = new Map();
  const text = (e, v) => { if (cache.get(e) !== v) { cache.set(e, v); e.textContent = v; } }, html = (e, v) => { if (cache.get(e) !== v) { cache.set(e, v); e.innerHTML = v; } };
  const cls = (e, n, on) => { const k = n + '|'; const c = e._c ||= {}; if (c[k] !== !!on) { c[k] = !!on; e.classList.toggle(n, !!on); } };
  const fill = (e, v) => { const q = Math.round(Math.max(0, Math.min(1, v)) * 100); if (e._v !== q) { e._v = q; e.style.transform = `scaleX(${q / 100})`; } };
  const show = (e, on) => { if (e._s !== on) { e._s = on; e.hidden = !on; } };
  const el = (id, h = '', c = '') => { let e = $(id); if (!e) { e = document.createElement('div'); e.id = id; root.append(e); } e.className = c; e.innerHTML = h; e._c = e._v = e._s = undefined; return e; };
  const q = (e, s) => e.querySelector(s);

  const top = el('top', '<span>Thieves <b></b></span><b class="clock"></b><span>Police <b></b></span>', 'sg'), [nT, , nP] = top.querySelectorAll('b'), clock = q(top, '.clock');
  const left = el('left', `<div id="money"></div><p class="sub"></p>${th ? '' : '<div class="lb">Trust <b></b></div><div class="bar t"><i></i></div>'}<div class="lb">Stamina</div><div class="bar s"><i></i></div><p class="hq"></p>`, 'sg');
  const L = { money: q(left, '#money'), sub: q(left, '.sub'), trust: q(left, '.lb b'), tb: q(left, '.t i'), sb: q(left, '.s i'), hq: q(left, '.hq') };
  const bar = el('powers', powers.map(([k, n], i) => `<div class="pw"><kbd>${i + 1}</kbd>${ICON[k]}<u></u><em></em><span>${n}</span></div>`).join('')), slots = [...bar.children].map(e => ({ e, cover: q(e, 'u'), num: q(e, 'em'), ready: true }));
  const say = el('say', '<div class="msg"></div><div class="meter a"><span></span><i></i></div><div class="meter b"><span></span><i></i></div>'), S = { msg: q(say, '.msg'), a: q(say, '.a'), b: q(say, '.b') };
  const wanted = el('wanted', '<b>WANTED</b><span></span><div class="bar"><i></i></div>'), frame = el('frame'), card = el('card', '<h2></h2><p class="why"></p><p class="money"></p><p class="tip"></p><div class="bar"><i></i></div><p class="back"></p>'), C = Object.fromEntries(['h2', '.why', '.money', '.tip', '.bar i', '.back'].map(s => [s, q(card, s)]));
  const toastE = el('toast'), feed = el('feed'), keys = el('keys', `<kbd>WASD</kbd> walk &nbsp; <kbd>Shift</kbd> sprint &nbsp; <kbd>V</kbd> camera &nbsp; <kbd>J</kbd> hold for gestures${sim.lab ? ' &nbsp; <kbd>T</kbd> physics sliders' : ''}<br>${HELP[sim.player.role]}`), hint = el('hint', '<kbd>H</kbd> help'), mic = el('mic');
  const wheel = el('wheel', '<i></i>' + WHEEL.map((n, i) => `<b style="transform:translate(-50%,-50%) translate(${Math.round(Math.sin(i * SLICE) * 96)}px,${Math.round(-Math.cos(i * SLICE) * 96)}px)">${n}</b>`).join('')), knob = wheel.firstChild, aim = { on: false, x: 0, y: 0, pick: 0 }; show(wheel, false);
  const ring = el('ring', '<svg viewBox="-50 -50 100 100"><circle r="40"/><path class="arc"/><line class="nd" y1="-30" y2="-49"/><text></text></svg>'), R = { arc: q(ring, '.arc'), nd: q(ring, '.nd'), n: q(ring, 'text'), g: null }; show(ring, false);
  const on40 = a => `${(40 * Math.sin(a * Math.PI / 180)).toFixed(1)} ${(-40 * Math.cos(a * Math.PI / 180)).toFixed(1)}`;
  show(card, false); show(wanted, false); show(frame, false); show(toastE, false); show(say, false); show(mic, false);
  let toastT = 0, helpT = 25, seenC = null, seenP = null, wantMax = 1, arrestT = 0, arrest = null; const marks = [];
  const mark = (i, c, t, x, y) => { const m = marks[i] ||= (() => { const e = document.createElement('div'); $('marks').append(e); return e; })(); const k = 'mark ' + c; if (m.className !== k) m.className = k; text(m, t); m.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; };
  $('marks').innerHTML = '';

  const hud = {
    toast(t, tone = '') { toastE.className = tone; text(toastE, t); show(toastE, true); toastE.getAnimations?.().forEach(a => { a.cancel(); a.play(); }); toastT = 2.6; },
    news(h, tone) { const e = document.createElement('div'); e.className = tone; e.innerHTML = h; feed.prepend(e); while (feed.children.length > 4) feed.lastChild.remove(); setTimeout(() => e.remove(), 7000); },
    help() { helpT = helpT > 0 ? 0 : 1e9; },
    get wheel() { return aim.on; },
    wheelOpen() { aim.on = true; aim.x = aim.y = aim.pick = 0; hud.wheelMove(0, 0); show(wheel, true); },
    wheelMove(dx, dy) { // the mouse pushes a knob away from the middle; the slice it leans into is the choice
      aim.x += dx; aim.y += dy; const d = Math.hypot(aim.x, aim.y); if (d > 90) { aim.x *= 90 / d; aim.y *= 90 / d; }
      aim.pick = d < 28 ? 0 : 1 + ((Math.round(Math.atan2(aim.x, -aim.y) / SLICE) + WHEEL.length) % WHEEL.length);
      knob.style.transform = `translate(${aim.x.toFixed(0)}px,${aim.y.toFixed(0)}px)`; for (let i = 0; i < WHEEL.length; i++) cls(wheel.children[i + 1], 'on', aim.pick === i + 1);
    },
    wheelClose() { const n = aim.on ? aim.pick : 0; aim.on = false; show(wheel, false); return n; }, // 0: let go in the middle, nothing happens
    press(i) { // pressed a power that is still recharging
      const p = powers[i], me = sim.player; if (!p || me.state !== 'walk') return; const w = (me.cd[p[0]] || 0) - sim.time; if (w <= 0.1) return;
      hud.toast(`${p[1]} ready in ${Math.ceil(w)}s`); slots[i].e.animate?.([{ transform: 'none' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], 160);
    },
    event(e) { // returns true when nothing else needs to show it
      const own = e.id === sim.player.id; // the card says it already
      if (e.type === 'caught') { hud.news(`<b>${esc(e.by || (e.how === 'crowd' ? 'The crowd' : 'A constable'))}</b> caught <b>${esc(e.who || 'a thief')}</b>`, 'p'); if (own) e.text = ''; return false; }
      if (e.type === 'escape') { hud.news(`<b>${esc(e.who || 'A thief')}</b> escaped with ₹${e.loot}`, 't'); if (own) e.text = ''; return false; }
      if (e.type === 'jailed') { hud.news(`<b>${esc(e.who || 'A thief')}</b> is locked up${e.loot ? `, ₹${e.loot} recovered` : ''}`, 'p'); if (own) e.text = ''; return false; }
      if (e.type === 'freed') { if (e.text !== 'AZAAD!') hud.news(`<b>${esc(e.who || 'A thief')}</b> got away from the police`, 't'); return false; }
      if (e.type === 'breakout') { hud.news(`<b>${esc(e.who || 'A thief')}</b> opened the cell${e.quiet ? ' with a stolen key' : ''}: ${e.n} out`, 't'); return true; }
      if (e.type === 'bribe') { hud.news('An officer looked the other way', 't'); return false; }
      if (e.type === 'alarm') { if (!th) hud.toast('Jailbreak! Get to the police station', 'bad'); return true; }
      if (e.type === 'arrest') { arrest = e; arrestT = 2.8; return true; }
      if (e.type === 'note') { hud.toast(e.text, e.tone || ''); return true; }
      return false;
    },
    update(dt, view) {
      const me = sim.player, n = sim.counts(), now = sim.time, m = Math.max(0, Math.ceil(sim.left)), gone = me.state === 'gone', res = me.result;
      text(nT, n.thief); text(nP, n.police); text(clock, sim.lab ? 'Practice' : `${code ? code + '  ' : ''}${(m / 60) | 0}:${String(m % 60).padStart(2, '0')}`); cls(top, 'hurry', !sim.lab && m <= 30);
      if (th) { text(L.money, `₹${me.loot}`); text(L.sub, me.loot ? 'on you. Reach an exit to keep it' : `Safe so far: ₹${me.banked || 0}`); text(L.hq, me.key ? 'You have a cell key' : me.loot && me.banked ? `Safe so far: ₹${me.banked}` : ''); }
      else { text(L.money, `${me.arrests || 0} ${me.arrests === 1 ? 'arrest' : 'arrests'}`); text(L.sub, me.bribes ? `Bribes pocketed: ₹${me.bribes}` : ''); text(L.trust, Math.round(me.trust)); fill(L.tb, me.trust / 100); text(L.hq, sim.commotions.length ? `HQ: ${sim.commotions[0].label}, go calm it` : ''); }
      fill(L.sb, me.stamina); cls(left, 'winded', me.winded);

      powers.forEach(([k, , total, act], i) => {
        const s = slots[i], w = Math.max(0, (me.cd[k] || 0) - now), on = act ? act(me, sim) : 0, ready = w <= 0; cls(s.e, 'ready', ready); cls(s.e, 'on', on > 0);
        const f = Math.round(Math.min(1, w / total) * 50) / 50; if (s.f !== f) { s.f = f; s.cover.style.transform = `scaleY(${f})`; } text(s.num, ready ? '' : Math.ceil(w));
        if (ready && !s.ready) s.e.animate?.([{ transform: 'scale(1.18)' }, { transform: 'none' }], 260); s.ready = ready;
      });
      if (me.cctv && me.cctv !== seenC && (!seenC || seenC.to !== me.cctv.to)) { const c = me.cctv.spots.length; hud.toast(c ? `CCTV: ${c} ${c === 1 ? 'thief' : 'thieves'} carrying money. Check the blue circles` : 'CCTV: nobody is carrying stolen money', c ? 'good' : ''); } if (me.cctv) seenC = me.cctv;
      if (me.prints && me.prints !== seenP) hud.toast(me.prints.list.length ? 'Footprints found. Darkest is freshest' : 'No stolen money was carried through here', me.prints.list.length ? 'good' : ''); if (me.prints) seenP = me.prints;

      // one line of guidance: the most urgent thing only
      let t = '', a = null, b = null, tone = '';
      const cells = sim.jail || (sim.inmates ? (sim.inmates().length ? [sim.inmates().length, 0] : 0) : 0), atCell = !me.lv && Math.hypot(CELL.x - me.x, CELL.z - me.z) < 2.3;
      if (gone || me.bust) t = '';
      else if (me.state === 'cuffed') { t = (me.ring && now < me.ring.t0 ? 'Under arrest. Wait for the ring' : 'Under arrest. <kbd>Space</kbd> when the needle is on yellow') + ((sim.lab ? me.loot > 1 && !me.bribed : me.canBribe) ? ` &nbsp; <kbd>F</kbd> offer ₹${Math.floor(me.loot / 2)} bribe` : ''); a = ['Loose', me.free]; tone = 'bad'; }
      else if (me.state === 'jailed') t = `In the cell. Out in ${Math.max(1, Math.ceil(me.t))}, or sooner if a friend opens the door`;
      else if (me.state === 'held') { t = '<kbd>Space</kbd> Mash to break free!'; a = ['Free', me.free]; b = ['Time left', me.t / 4]; tone = 'bad'; }
      else if (me.state === 'suspended') { t = `Suspended for searching innocent people. Back in ${Math.max(1, Math.ceil(me.t))}`; tone = 'bad'; }
      else if (me.state !== 'walk') t = '';
      else if (me.breaking > 0) { t = me.key ? 'Unlocking...' : 'Breaking the lock. Everyone can hear it!'; a = ['Door', me.breaking]; tone = me.key ? '' : 'bad'; }
      else if (!th && me.escort) t = me.bust ? '' : me.useLabel ? `<kbd>F</kbd> ${esc(me.useLabel)}, or walk on to refuse` : 'Walk your prisoner to the police station';
      else if (me.steal?.o.role === 'police') { t = me.steal.behind ? 'Taking the cell key...' : 'They can see you. Get behind them'; a = ['Key', me.steal.prog]; b = ['Suspicion', me.steal.alert]; }
      else if (me.steal) { const g = me.steal.o.glance; t = g ? 'LET GO OF <kbd>E</kbd>' : me.steal.behind ? 'Stealing...' : 'They can see you. Get behind them'; tone = g ? 'bad' : ''; a = ['Taking', me.steal.prog]; b = ['Suspicion', me.steal.alert]; }
      else if (th && me.whistled > now) { t = me.loot ? 'POLICE WHISTLE. STAND STILL!' : 'Police whistle'; tone = me.loot ? 'bad' : ''; }
      else if (th && me.loot && sim.gatesShut > now && me.z > 38) t = `Gates locked for ${Math.ceil(sim.gatesShut - now)}s. Wait, or take a train`;
      else if (me.check) { t = 'Searching...'; a = ['Search', me.check.prog]; }
      else if (me.useLabel) t = `<kbd>F</kbd> ${esc(me.useLabel)}`;
      else if (th && cells && atCell) t = me.key ? '<kbd>E</kbd> Open the cell with your key' : '<kbd>E</kbd> Hold to break the cell open';
      else if (th && sim.stealTarget(me)) t = sim.stealTarget(me).role === 'police' ? '<kbd>E</kbd> Hold to steal the cell key' : '<kbd>E</kbd> Hold to pick pocket';
      else if (th && !me.bag && sim.bagNear(me)) t = '<kbd>E</kbd> Grab suitcase';
      else if (!th && me.speed < 5 && sim.chars.some(o => { if ((o.role !== 'npc' && o.role !== 'thief') || o.state !== 'walk' || o.lv !== me.lv) return false; const x = o.x - me.x, z = o.z - me.z, d = Math.hypot(x, z); return d < 1.8 && (x * Math.sin(me.yaw) + z * Math.cos(me.yaw)) / (d || 1) > 0.3; })) t = '<kbd>F</kbd> Search';
      else if (me.winded) t = 'Out of breath';
      show(say, !!t); if (t) { html(S.msg, t); cls(say, 'bad', tone === 'bad'); for (const [e, v] of [[S.a, a], [S.b, b]]) { show(e, !!v); if (v) { text(e.firstChild, v[0]); fill(e.lastChild, v[1]); } } }

      const hot = th && me.heat > 0 && !gone && !me.bust; wantMax = hot ? Math.max(wantMax, me.heat) : 1; show(wanted, hot); if (hot) { text(wanted.children[1], blending(me) ? `Blending in. Forgotten in ${Math.ceil(me.heat / BLEND)}s` : `Hide for ${Math.ceil(me.heat)}s. Sit or stand casual to cut it, or change clothes at KAPDA`); fill(q(wanted, 'i'), me.heat / wantMax); }
      show(frame, hot || me.state === 'held');
      const g = me.state === 'cuffed' ? me.ring : null; show(ring, !!g); // the way out of an officer's grip
      if (g) {
        if (R.g !== g || R.at !== g.at) { R.g = g; R.at = g.at; R.arc.setAttribute('d', `M ${on40(g.at - g.w / 2)} A 40 40 0 0 1 ${on40(g.at + g.w / 2)}`); }
        const up = now >= g.t0; if (up) R.nd.setAttribute('transform', `rotate(${needle(g, now).toFixed(1)})`); text(R.n, `${g.hits}/${g.need}`); cls(ring, 'wait', !up); // between chances only the count shows
      }

      // caught / escaped / made an arrest
      if (arrest && (arrestT -= dt) <= 0) arrest = null; const mine = (gone || me.bust) && res;
      show(card, !!mine || !!arrest);
      if (mine) {
        const left = gone ? Math.max(0, me.t) : me.bust?.t ?? me.bust; card.className = res.caught && !res.served ? 'bad' : 'good'; text(C.h2, res.served ? 'RELEASED' : res.caught ? 'CAUGHT' : 'ESCAPED');
        text(C['.why'], res.caught ? (res.served ? 'You served your time' : res.how === 'crowd' ? 'The crowd held on to you' : `${res.by || 'A constable'} ${HOW[res.how] || 'arrested you'}`) : res.how === 'train' ? 'You left by train' : 'You walked out of the station');
        text(C['.money'], res.caught ? (res.served ? '' : res.loot ? `₹${res.loot} is gone if they lock you up` : 'You had nothing on you') : `₹${res.loot} is safe`); text(C['.tip'], res.caught && !res.served ? TIP[res.how] || '' : ''); fill(C['.bar i'], left / (gone ? 4 : BUST)); text(C['.back'], gone ? `Back in ${Math.max(1, Math.ceil(left))}` : '');
      } else if (arrest) {
        card.className = 'good small'; text(C.h2, 'LOCKED UP'); text(C['.why'], typeof arrest.who === 'string' ? arrest.who : 'Thief caught'); text(C['.money'], arrest.loot ? `₹${arrest.loot} recovered` : 'No money on them'); text(C['.tip'], '+15 trust'); fill(C['.bar i'], arrestT / 2.8); text(C['.back'], '');
      }
      if (toastT > 0 && (toastT -= dt) <= 0) show(toastE, false);
      if (helpT > 0) helpT -= dt; show(keys, helpT > 0); show(hint, helpT <= 0);

      const vc = hud.voice, said = vc ? (sim.talkers || []).filter(t => t[4]).map(t => vc.peers.get(t[0])?.name).filter(Boolean) : []; show(mic, !!vc); if (vc) { html(mic, (!vc.on ? 'Voice: listening only' : vc.off ? '<kbd>N</kbd> Your mic is off' : `Mic on${vc.peers.size ? ', people near you hear you' : ' (nobody else has voice on)'} &nbsp; <kbd>N</kbd> Mic off`) + (vc.muted ? ' &nbsp; <kbd>M</kbd> Others muted' : ' &nbsp; <kbd>M</kbd> Mute others') + (said.length ? `<br>Speaking near you: <b>${said.map(esc).join(', ')}</b>` : '')); cls(mic, 'live', vc.talking); } // names only: nothing in the station shows which person a voice belongs to

      // labels that hang in the world
      let k = 0; const walking = me.state === 'walk', put = (c, t, x, y, z) => { const p = view.project(x, y, z); if (p) mark(k++, c, t, p[0], p[1]); };
      for (const c of sim.marks(me)) put('', 'CHOR', c.x, 2.4 + c.y, c.z);
      for (const p of me.cctv?.spots || []) put('cam', 'CCTV', p.x, p.y + 3.2, p.z);
      for (const { c, name } of sim.mates || []) if (c.state !== 'gone') put(th ? 'mate' : 'mate blue', c.state === 'jailed' ? `${name}, in jail` : c.state === 'cuffed' ? `${name}, arrested` : name, c.x, 2.15 + c.y, c.z);
      // a sign that hangs over a place, or sits at the screen edge pointing the shorter way round
      const sign = (c, t, x, y, z) => { if (view.project(x, y, z)) return put(c, t, x, y, z); const d = Math.atan2(x - me.x, z - me.z) - (view.mode === 'high' ? Math.PI : view.yaw), s = Math.sin(d); edge.push([c, s > 0 ? `\u25C0 ${t}` : `${t} \u25B6`, s > 0]); }, edge = [], away = (x, z) => Math.round(Math.hypot(x - me.x, z - me.z));
      if (!th && me.escort) sign('cam', `POLICE STATION ${away(CELL.x, CELL.z)} m`, CELL.x, 3.6, CELL.z);
      if (th && cells && walking && Math.hypot(CELL.x - me.x, CELL.z - me.z) > 5) sign('mate', `JAIL: ${cells[0]} inside${cells[1] ? `, ${cells[1]}s` : ''}`, CELL.x, 3.6, 34);
      const lit = me.lit?.who || me.lit; if (lit) put('', 'THIEF', lit.x, 2.45 + lit.y, lit.z);
      const fresh = me.prints?.list[0]; if (fresh && !lit) sign('trail', `TRAIL ${away(fresh.x, fresh.z)} m`, fresh.x, fresh.y + 0.9, fresh.z);
      if (th && me.loot && walking && !sim.lab) { const g = GATES.reduce((p, x) => (Math.abs(x - me.x) < Math.abs(p - me.x) ? x : p)), shut = sim.gatesShut - now, t2 = shut > 0 ? `LOCKED ${Math.ceil(shut)}s` : `EXIT ${away(g, 43)} m`; sign(shut > 0 ? '' : 'exit', t2, g, 3.2, 43); }
      const rows = { true: 0, false: 0 }; for (const [c, t, l] of edge) mark(k++, c, t, l ? 100 : innerWidth - 100, innerHeight * 0.52 + 34 * rows[l]++);
      for (let i = k; i < marks.length; i++) if (marks[i].className !== 'mark off') marks[i].className = 'mark off';
    },
  };
  return hud;
}
