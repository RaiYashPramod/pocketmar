// Runs the built app/api/ws/route.js the way Vercel does: the upgrade arrives as a request, with the raw socket in the
// request context. Vercel's own machinery is imitated here, so this checks our route, not their platform. Needs `npm run build`.
import assert from 'node:assert/strict';
import { createServer, ServerResponse } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Writable } from 'node:stream';
import next from 'next';
import WebSocket from 'ws';
setTimeout(() => { console.error('FAIL: took over 20 s'); process.exit(1); }, 20000).unref();
process.on('unhandledRejection', e => { console.error('FAIL', e); process.exit(1); });
const als = new AsyncLocalStorage(); globalThis[Symbol.for('@vercel/request-context')] = { get: () => als.getStore() };
const server = createServer(), app = next({ dev: false, httpServer: createServer() }); await app.prepare(); const page = app.getRequestHandler();
let held = 0, released = 0; const waitUntil = p => { held++; p.then(() => released++); };
server.on('request', (q, s) => als.run({ waitUntil, headers: q.headers }, () => page(q, s)));
server.on('upgrade', (req, socket, head) => { const res = new ServerResponse(req); let used = false; res.assignSocket(new Writable({ write(c, e, f) { f(); } })); als.run({ waitUntil, headers: req.headers, upgradeWebSocket: () => { used = true; return { req, socket, head }; } }, async () => { await page(req, res); if (!used) socket.end(`HTTP/1.1 ${res.statusCode} x\r\nconnection: close\r\n\r\n`); }); });
await new Promise(r => server.listen(0, r)); const port = server.address().port, url = `ws://localhost:${port}/api/ws`;
const idle = await (await fetch(`http://localhost:${port}/api/ws`)).json(); assert.deepEqual(idle, { thieves: 0, police: 0, matches: [] }); console.log('ok   plain request gives live counts');
const code = await new Promise(r => { const w = new WebSocket(url, { origin: 'https://evil.example' }); w.on('unexpected-response', (q, s) => r(s.statusCode)); w.on('error', () => r('error')); w.on('open', () => r('open')); }); assert.equal(code, 403); console.log('ok   other websites cannot open a socket');
const w = new WebSocket(url, { origin: `http://localhost:${port}` }); let text = 0, bin = 0; w.on('message', (d, b) => (b ? bin++ : text++)); await new Promise((r, x) => { w.on('open', r); w.on('error', x); }); w.send('{"t":"hi","name":"Probe","role":"police"}'); await new Promise(r => setTimeout(r, 2500)); assert(bin > 20 && text > 20, `${bin} ${text}`);
const s = await (await fetch(`http://localhost:${port}/api/ws`)).json(); assert.equal(s.police, 1); console.log('ok   socket through the route joins a match; counts see it'); w.close(); await new Promise(r => setTimeout(r, 300)); assert.equal(released, 0, 'machine kept awake while its match runs'); assert(held >= 1); console.log('ok   machine stays awake for its match'); process.exit(0);
