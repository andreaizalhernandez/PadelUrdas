const CACHE = 'padelurdas-v20';
const SHELL = ['./', 'index.html', 'app.css?v=q', 'm3.css?v=q', 'app.js?v=q', 'pdf.js?v=q', 'config.js?v=q',
  'app.css', 'm3.css', 'app.js', 'pdf.js', 'config.js',
  'fotos/adela.jpg', 'fotos/uxue.jpg', 'fotos/txiki.jpg', 'fotos/andrea.jpg',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return; // la API va directa
  // Primero red (para recibir actualizaciones), y si no hay conexión, caché.
  e.respondWith(fetch(req).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(req, copy));
    return res;
  }).catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});
