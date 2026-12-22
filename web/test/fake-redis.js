// Just enough of Redis for the tests: SET NX PX, GET, MGET, DEL, PUBLISH, SUBSCRIBE. The real client library talks to it.
import net from 'node:net';
export function fakeRedis() {
  const kv = new Map(), subs = new Map(), log = { cmds: 0, bytes: 0 };
  const bulk = b => (b === null ? '$-1\r\n' : Buffer.concat([Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n')]));
  const arr = (l, t = '*') => Buffer.concat([Buffer.from(`${t}${l.length}\r\n`), ...l.map(x => Buffer.from(x))]);
  const server = net.createServer(s => {
    let buf = Buffer.alloc(0), v3 = false; s.on('error', () => {}); s.on('close', () => { for (const x of subs.values()) x.delete(s); });
    const T = x => Buffer.from(String(x)); s.push3 = l => s.write(arr(l, v3 ? '>' : '*'));
    s.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (!buf.length) return; let o = buf.indexOf('\r\n'); if (o < 0) return; const n = +buf.toString('utf8', 1, o); o += 2; const a = [];
        for (let i = 0; i < n; i++) { const e = buf.indexOf('\r\n', o); if (e < 0) return; const l = +buf.toString('utf8', o + 1, e); if (buf.length < e + 4 + l) return; a.push(buf.subarray(e + 2, e + 2 + l)); o = e + 4 + l; }
        buf = buf.subarray(o); log.cmds++; log.bytes += o; const c = a[0].toString().toUpperCase(), k = a[1]?.toString();
        if (c === 'HELLO') { v3 = k === '3'; s.write(arr([bulk(T('server')), bulk(T('redis')), bulk(T('version')), bulk(T('7.4.0')), bulk(T('proto')), ':' + (v3 ? 3 : 2) + '\r\n'], v3 ? '%' : '*').toString().replace(/^%6/, '%3')); }
        else if (c === 'SET') { const f = a.slice(3).map(x => x.toString().toUpperCase()), e = kv.get(k), live = e && e.x > Date.now(); if (f.includes('NX') && live) s.write(v3 ? '_\r\n' : '$-1\r\n'); else { const p = f.indexOf('PX'); kv.set(k, { v: Buffer.from(a[2]), x: p < 0 ? Infinity : Date.now() + +f[p + 1] }); s.write('+OK\r\n'); } }
        else if (c === 'MGET') s.write(arr(a.slice(1).map(x => { const e = kv.get(x.toString()); return e && e.x > Date.now() ? bulk(e.v) : v3 ? '_\r\n' : '$-1\r\n'; })));
        else if (c === 'GET') { const e = kv.get(k); s.write(e && e.x > Date.now() ? bulk(e.v) : v3 ? '_\r\n' : '$-1\r\n'); }
        else if (c === 'DEL') s.write(`:${kv.delete(k) ? 1 : 0}\r\n`);
        else if (c === 'PUBLISH') { const t = subs.get(k) || []; for (const x of t) x.push3([bulk(T('message')), bulk(T(k)), bulk(a[2])]); s.write(`:${t.size || 0}\r\n`); }
        else if (c === 'SUBSCRIBE') { (subs.get(k) || subs.set(k, new Set()).get(k)).add(s); s.push3([bulk(T('subscribe')), bulk(T(k)), ':1\r\n']); }
        else if (c === 'UNSUBSCRIBE') { subs.get(k)?.delete(s); s.push3([bulk(T('unsubscribe')), bulk(T(k)), ':0\r\n']); }
        else s.write('+OK\r\n');
      }
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ url: `redis://127.0.0.1:${server.address().port}`, log, server })));
}
