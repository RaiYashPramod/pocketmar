'use client';
import { useEffect } from 'react';
// The game draws and updates these elements itself (lib/main.js); React only puts them on the page.
export default function Game() {
  useEffect(() => { import('../lib/main.js'); }, []);
  return <>
    <div id="stage"><canvas id="c" /></div>
    <div id="hud" hidden><div id="top" className="sg" /><div id="left" className="sg" /><canvas id="map" width="156" height="190" /><div id="keys" /><div id="say" /></div>
    <div id="pa" /><div id="pops" /><div id="marks" /><div id="tune" className="sg" />
    <div id="menu"><div className="sg">
      <h1 id="mt">POCKETMAR</h1><p id="mp" /><table><tbody id="ob" /></table>
      <label>Your name<input id="name" maxLength={14} autoComplete="off" spellCheck={false} placeholder="Passenger" /></label>
      <p id="now" />
      <p className="row"><button data-r="thief">Join as thief</button><button data-r="police">Join as police</button></p>
      <p id="mk" /><p><button className="q" data-r="thief" data-lab="1">Practice alone first</button></p>
    </div></div>
  </>;
}
