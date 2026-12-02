/* Garage Iron service worker: keeps the app usable with no signal.
   - The page (index.html) is network-first with a short timeout, so updates arrive when there's signal
     and the saved copy opens instantly in a dead-zone gym.
   - Form clips live in their own cache (filled by the page) and are answered with byte ranges,
     which iPhone video playback requires.
   Bump VERSION when the app files change so old copies are cleared. */
const VERSION = 'gi-app-v1';
const CLIPS = 'gi-clips-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'fonts/fonts.css', 'fonts/Barlow-400.woff2', 'fonts/Barlow-500.woff2', 'fonts/Barlow-600.woff2', 'fonts/Barlow-700.woff2',
  'fonts/Barlow-Condensed-500.woff2', 'fonts/Barlow-Condensed-600.woff2', 'fonts/Barlow-Condensed-700.woff2',
  'fonts/Big-Shoulders-Display-700.woff2', 'fonts/Big-Shoulders-Display-900.woff2',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== CLIPS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('.mp4')) { e.respondWith(clip(req)); return; }
  if (req.mode === 'navigate') { e.respondWith(page(req)); return; }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  })));
});

async function page(req) {
  const cache = await caches.open(VERSION);
  const net = fetch(req).then(res => { if (res.ok) cache.put('index.html', res.clone()); return res; });
  net.catch(() => {});
  const timeout = new Promise(r => setTimeout(r, 3000));
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
  } catch (err) { /* offline: fall through to the saved copy */ }
  const saved = await cache.match('index.html');
  if (saved) return saved;
  return net;
}

async function clip(req) {
  const cache = await caches.open(CLIPS);
  const key = req.url.split('#')[0];
  let res = await cache.match(key);
  if (!res) {
    try {
      const net = await fetch(key, { cache: 'no-store' });
      if (net.status !== 200) return net;
      await cache.put(key, net.clone());
      res = net;
    } catch (err) {
      return new Response('', { status: 504, statusText: 'Offline and not saved yet' });
    }
  }
  return ranged(req, res);
}

async function ranged(req, res) {
  const range = req.headers.get('range');
  const blob = await res.blob();
  const total = blob.size;
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
  if (!range) return new Response(blob, { status: 200, headers: { ...base, 'Content-Length': String(total) } });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = 0, end = total - 1;
  if (m && m[1] === '' && m[2] !== '') { start = Math.max(0, total - Number(m[2])); }
  else if (m) { start = Number(m[1] || 0); if (m[2] !== '') end = Math.min(Number(m[2]), total - 1); }
  if (start > end || start >= total) {
    return new Response('', { status: 416, headers: { ...base, 'Content-Range': `bytes */${total}` } });
  }
  return new Response(blob.slice(start, end + 1, 'video/mp4'), {
    status: 206,
    headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) },
  });
}
