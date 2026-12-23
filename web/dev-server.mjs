// Runs the Next.js app on this computer, sockets included. Vercel does not use this file: there, app/api/ws/route.js
// accepts the sockets. Both hand them to the same hub.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import next from 'next';
import { WebSocketServer } from 'ws';
if (existsSync('.env.local')) for (const l of readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)="?(.*?)"?$/); if (m) process.env[m[1]] ??= m[2]; }
const { getHub } = await import('./lib/hub.js');
const port = +(process.env.PORT || 3000), dev = process.env.NODE_ENV !== 'production', server = createServer(), spare = createServer();
const app = next({ dev, port, httpServer: spare }); // Next listens for upgrades on whatever server it is given and would cut our sockets, so give it a spare one
await app.prepare(); await getHub();
const page = app.getRequestHandler(), wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
server.on('request', (q, s) => page(q, s));
server.on('upgrade', (q, sock, head) => {
  if (new URL(q.url, 'http://x').pathname !== '/api/ws') return spare.emit('upgrade', q, sock, head) || sock.destroy(); // Next's own dev connection: pages stay dead without it (app.getUpgradeHandler() ignores it)
  if (q.headers.origin && new URL(q.headers.origin).host !== q.headers.host) return sock.destroy();
  wss.handleUpgrade(q, sock, head, async ws => (await getHub()).accept(ws));
});
server.listen(port, () => console.log(`Pocketmar on http://localhost:${port}`));
