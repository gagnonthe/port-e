// Portée — service worker réseau d'abord : les nouvelles versions arrivent
// sans réinstaller. Le cache ne sert que hors ligne.
const CACHE_NAME = 'portee-v4';
const CORE = ['/', '/monitor', '/app.css', '/js/dashboard.js', '/js/monitor.js', '/js/sw-register.js', '/manifest.json', '/favicon.svg', '/icons/icon.svg'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE)).catch(() => {}));
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    // Jamais de cache pour le temps réel ni la config
    if (event.request.method !== 'GET' || url.pathname.startsWith('/socket.io') || url.pathname === '/config.js') return;
    event.respondWith(
        fetch(event.request)
            .then((response) => {
                if (response && response.status === 200 && url.origin === self.location.origin) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
                }
                return response;
            })
            .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/')))
    );
});
