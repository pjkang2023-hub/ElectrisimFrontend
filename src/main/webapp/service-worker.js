// Electrisim runs from a local server, so it needs no offline copy. The service worker the original app
// installed kept old copies of index.html and app.min.js and served them after updates. This one replaces
// it: it deletes those copies, removes itself, and reloads open pages so they load the current files.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) await caches.delete(key);
        await self.registration.unregister();
        for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
    })());
});
