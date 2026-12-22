// Appens egne filer hentes fra telefonen, så den åbner straks og virker uden net.
// Kun index.html spørger serveren først (højst 2,5 sekunder). Den peger på filerne med ?v=, så en ny udgave slår igennem med det samme.
const VERSION = '20261222a'; // samme som ?v= i index.html
const CACHE_NAME = `todo-${VERSION}`;
const v = f => `./${f}?v=${VERSION}`;
const SHELL_FILES = [
  './index.html', './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './vendor/supabase-2.121.0.js',
  v('style.css'), v('app.js'), v('store.js'), v('todo-logic.js'), v('passkey.js'), v('bronimo-settings.js'), v('bronimo-sheet.js')
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME)
    .then(cache => cache.addAll(SHELL_FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function page(request) {
  const fresh = fetch(request.url, { cache: 'no-cache' }).then(res => {
    if (!res.ok) throw new Error(res.status);
    const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put('./index.html', copy));
    return res;
  });
  fresh.catch(() => {});
  const saved = await caches.match('./index.html');
  if (!saved) return fresh;
  return Promise.race([fresh, new Promise(ok => setTimeout(ok, 2500, saved))]).catch(() => saved);
}
async function asset(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(request, copy)); }
  return res;
}

// Supabase-kald røres ikke; kun appens egne filer.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(event.request.mode === 'navigate' ? page(event.request) : asset(event.request));
});
