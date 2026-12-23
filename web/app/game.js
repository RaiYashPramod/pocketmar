'use client';
import { useEffect } from 'react';
// The game draws and updates these elements itself (lib/main.js); React only puts them on the page.
export default function Game() {
  useEffect(() => { import('../lib/main.js'); }, []);
  return <>
    <div id="stage"><canvas id="c" /></div>
    <div id="hud" hidden><canvas id="map" width="156" height="190" /></div>
    <div id="pa" /><div id="pops" /><div id="marks" /><div id="tune" className="sg" />
    <div id="menu"><div className="sg">
      <h1 id="mt">POCKETMAR</h1><p id="mp" /><table><tbody id="ob" /></table>
      <label>Your name<input id="name" maxLength={14} autoComplete="off" spellCheck={false} placeholder="Passenger" /></label>
      <p id="now" />
      <p className="row"><button data-r="thief">Join as thief</button><button data-r="police">Join as police</button></p>
      <div id="pub"><p className="row"><button className="q" id="make">Create private game</button></p>
        <form id="have" className="row"><input id="codein" maxLength={7} autoComplete="off" spellCheck={false} placeholder="Code" aria-label="Private game code" /><button className="q">Enter private game</button></form><p id="err" role="alert" /></div>
      <div id="priv" hidden><p>Private game <b id="code" /></p><p>Send the link to your friends first, then join.</p><p className="row"><button className="q" id="copy">Copy invite link</button><button className="q" id="leave">Back to public game</button></p>
        <label className="tick"><input type="checkbox" id="voice" /><span>Voice chat. Your microphone stays on: everyone near you hears you, thieves and police alike. Headphones recommended.<br />Calls go directly between players, so others with voice on could see your IP address.</span></label></div>
      <p id="mk" /><p><button className="q" data-r="thief" data-lab="1">Practice alone first</button></p>
    </div></div>
  </>;
}
