/* BlanQet clinic portal service worker.
   Network-first for everything on this origin, so a new deploy shows up
   immediately. The cache is only a fallback for when the phone has no signal. */
const CACHE = 'blanqet-v2';
const SHELL = [
    '/', '/login', '/book', '/app.css', '/staff.js', '/book.js',
    '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE)
            .then((cache) => Promise.all(SHELL.map((u) => cache.add(u).catch(() => null))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    // patient data and X-rays always come from the server, never from cache
    if (url.pathname.startsWith('/api/')) return;
    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.ok && res.type === 'basic') {
                    const copy = res.clone();
                    caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => null);
                }
                return res;
            })
            .catch(() => caches.match(req).then((hit) => hit || caches.match('/')))
    );
});
