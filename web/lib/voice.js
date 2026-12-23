// Voice for people standing near each other, private games only and only for those who switched it on.
// Sound goes straight from browser to browser; the match server passes the call setup along and says who is talking near you.
import { voiceOut, meter } from './audio.js';
export const REACH = 14; // metres
const LOUD = 0.018, HANG = 0.45; // microphone level that counts as speaking, and how long the dots stay after it drops
const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }]; // finds a way through home routers; there is no relay for networks that block direct calls
const gathered = pc => new Promise(ok => { const t = setTimeout(ok, 1500), f = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }; pc.addEventListener('icegatheringstatechange', f); f(); });

/** note(text, tone) shows a line to the player. */
export async function createVoice(note) {
  let mic = null, track = null, shut = false, me = 0, send = () => {}, talking = false, muted = false, off = false, ear = null, until = 0; const peers = new Map(), told = new Set();
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); track = mic.getAudioTracks()[0]; ear = meter(mic); } // the microphone stays open: whoever is near hears you
  catch { note('No microphone. You can hear others but not talk', 'bad'); }
  const drop = id => { const p = peers.get(id); if (!p) return; peers.delete(id); p.out?.stop(); p.pc.close(); };
  const peer = (id, name, first) => {
    const pc = new RTCPeerConnection({ iceServers: ICE }), p = { pc, name, out: null }; peers.set(id, p);
    pc.ontrack = e => { p.out?.stop(); p.out = voiceOut(e.streams[0] || new MediaStream([e.track])); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && !told.has(name)) { told.add(name); note(`No voice link to ${name}. Their network or yours blocks it`, 'bad'); } };
    if (first) { track ? pc.addTrack(track, mic) : pc.addTransceiver('audio', { direction: 'recvonly' }); }
    return p;
  };
  const tell = async (id, pc) => { await gathered(pc); if (!shut && peers.get(id)?.pc === pc) send({ t: 'rtc', to: id, d: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } }); };
  return {
    get on() { return !!track; }, get talking() { return talking; }, get muted() { return muted; }, get off() { return off; }, peers,
    mute() { muted = !muted; }, // silences everybody else, for you only
    join(f) { for (const id of [...peers.keys()]) drop(id); send = f; send({ t: 'rtc', on: 1 }); }, // also after a reconnect
    micOff() { if (track) { off = !off; track.enabled = !off; } }, // your own microphone
    talk() { if (!ear || off) return (talking = false); const now = performance.now() / 1000; if (ear.level() > LOUD) until = now + HANG; return (talking = now < until); }, // are you speaking right now
    async message(m) {
      if (shut) return;
      try {
        if (m.t === 'voice') { // who else has voice on; the higher number makes the call
          me = m.me; const now = new Map(m.list); for (const id of [...peers.keys()]) if (!now.has(id)) drop(id);
          for (const [id, name] of now) if (!peers.has(id) && me > id) { const { pc } = peer(id, name, true); await pc.setLocalDescription(); tell(id, pc); }
        } else if (m.d.type === 'offer') {
          drop(m.from); const { pc } = peer(m.from, m.name, false); await pc.setRemoteDescription(m.d);
          const a = pc.getTransceivers()[0]; if (track && a) { await a.sender.replaceTrack(track); a.direction = 'sendrecv'; a.sender.setStreams?.(mic); }
          await pc.setLocalDescription(); tell(m.from, pc);
        } else if (m.d.type === 'answer') await peers.get(m.from)?.pc.setRemoteDescription(m.d);
      } catch (e) { console.warn('voice', e); }
    },
    place(near) { for (const [id, p] of peers) { const n = near.find(n => n[0] === id); p.out?.set(n ? n[1] : 0, n ? n[2] : 0, n && !muted ? 1 : 0, REACH); } }, // near: everybody within earshot, from the server
    close() { shut = true; for (const id of [...peers.keys()]) drop(id); ear?.stop(); mic?.getTracks().forEach(t => t.stop()); },
  };
}
