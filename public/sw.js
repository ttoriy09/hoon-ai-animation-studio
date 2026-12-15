const CACHE_NAME = 'hoon-ai-animation-studio-shell-v16';
const APP_SHELL = ['./', './index.html', './styles.css', './app.js', './db.js', './manifest.webmanifest', './icon.svg', './terms.html', './privacy.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) =>
            (key.startsWith('hoon-studio-shell-') || key.startsWith('hoon-ai-animation-studio-shell-')) &&
            key !== CACHE_NAME
          )
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  // Always check the network first for page navigation so the latest app shell is served.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (!response.ok || response.type !== 'basic') return response;
          return caches.open(CACHE_NAME)
            .then((cache) => cache.put('./index.html', response.clone()))
            .then(() => response);
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith('/api/')) return;
  // Network-first for application assets: deploys must not be hidden by an old app.js/styles.css.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || Response.error()))
  );
});
