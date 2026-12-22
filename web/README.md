# Pocketmar

Next.js app. Pages, game files and the match server deploy together on Vercel.

    npm install
    npm run dev          # http://localhost:3000 (use this, not `next dev`: that cannot serve our sockets)
    npm test             # game rules, networking
    npm run test:round   # four bot matches
    npm run build && node test/vercel-route.mjs   # the socket route as Vercel calls it

## How a match works
- `app/api/ws/route.js` accepts sockets on Vercel; `dev-server.mjs` does it locally. Both use `lib/hub.js`.
- `lib/hub.js` puts players into matches. The machine that opens a match runs it; others relay to it through Redis.
- `lib/room.js` is one match: 4 minutes, up to 16 people, bots in the empty places. All rules run here (`lib/sim.js`).
- `lib/remote.js` is the browser side: predicts your own walking, smooths everyone else.
- Never send anything that tells one player who the thieves are. `test/net.test.js` checks this.

## Private games
A 5-character code (`/?game=K7M2P`) picks the match; nothing is stored, the code simply names it. They are left out of the public counts and have no bot thieves or police; someone who drops stands still until they return or lose the seat after 30 s.

## Deploy
1. `npx vercel login`, then `npx vercel` in this folder.
2. In the Vercel dashboard: Storage, add **Redis**, connect it to this project so `REDIS_URL` is set.
3. `npx vercel --prod`

Without `REDIS_URL` the game still runs, but players who land on different machines get separate matches.
A match must end within one function call: 240 s + 8 s results, under the 300 s limit in `route.js`. `vercel.json` picks Mumbai (`bom1`).
