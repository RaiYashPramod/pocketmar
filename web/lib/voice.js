// Voice for people standing near each other, private games only and only for those who switched it on.
// Sound goes straight from browser to browser; the match server passes the call setup along and says who is talking near you.
import { voiceOut } from './audio.js';
export const REACH = 14; // metres
const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }]; // finds a way through home routers; there is no relay for networks that block direct calls
const gathered = pc => new Promise(ok => { const t = setTimeout(ok, 1500), f = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }; pc.addEventListener('icegatheringstatechange', f); f(); });

/** note(text, tone) shows a line to the player. */
export async function createVoice(note) {
  let mic = null, track = null, shut = false, me = 0, send = () => {}, talking = false, muted = false; const peers = new Map(), told = new Set();
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); track = mic.getAudioTracks()[0]; track.enabled = false; }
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
    get on() { return !!track; }, get talking() { return talking; }, get muted() { return muted; }, peers,
    mute() { muted = !muted; }, // silences everybody else, for you only
    join(f) { for (const id of [...peers.keys()]) drop(id); send = f; send({ t: 'rtc', on: 1 }); }, // also after a reconnect
    talk(v) { v = !!(v && track); if (v !== talking) { talking = v; track.enabled = v; } return talking; },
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
    place(near) { for (const [id, p] of peers) { const n = near.find(n => n[0] === id); p.out?.set(n ? n[1] : 0, n ? n[2] : 0, n && !muted ? 1 : 0, REACH); } },
    close() { shut = true; for (const id of [...peers.keys()]) drop(id); mic?.getTracks().forEach(t => t.stop()); },
  };
}
