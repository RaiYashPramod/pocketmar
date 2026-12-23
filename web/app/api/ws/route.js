import { upgradeWebSocket, waitUntil } from '@vercel/functions';
import { getHub, cleanCode } from '../../../lib/hub.js';
export const dynamic = 'force-dynamic';
export const maxDuration = 300; // free plan limit; a match plus results takes 248 s

// Plain GET: live player counts for the menu. With an upgrade header: join a match.
export async function GET(req) {
  const hub = await getHub();
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return Response.json(await hub.status(cleanCode(new URL(req.url).searchParams.get('game'))), { headers: { 'cache-control': 'no-store' } });
  const from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (from && new URL(from).host !== host) return new Response('wrong site', { status: 403 });
  let done; waitUntil(new Promise(r => { done = r; }));
  return upgradeWebSocket(ws => hub.accept(ws, done), { maxPayload: 16384 });
}
