export default {
  reactStrictMode: false, // the page starts a game loop once
  headers: async () => [{ source: '/:dir(people|snd|tex)/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] }, { source: '/station.glb', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] }],
};
