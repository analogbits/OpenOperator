/* Minimal COOP/COEP service worker so mGBA WebAssembly (SharedArrayBuffer)
 * works on static hosts like GitHub Pages and local static servers that do not
 * set Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy HTTP headers. */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

    // Always revalidate HTML navigation requests so new deployments take effect
    // immediately instead of getting stuck behind HTTP max-age caches.
    const fetchTarget =
      req.mode === 'navigate'
        ? new Request(req, { cache: 'no-cache' })
        : req;

    event.respondWith(
      fetch(fetchTarget)
        .then((res) => {
          if (
            !res ||
            res.status === 0 ||
            res.type === 'opaque' ||
            res.type === 'opaqueredirect'
          ) {
            return res;
          }
          const headers = new Headers(res.headers);
          headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
          headers.set('Cross-Origin-Opener-Policy', 'same-origin');
          const nullBody = res.status === 204 || res.status === 205 || res.status === 304;
          return new Response(nullBody ? null : res.body, {
            status: res.status,
            statusText: res.statusText,
            headers,
          });
        })
        .catch(() => fetch(req))
    );
  });
} else {
  (() => {
    if (!('serviceWorker' in navigator)) return;

    // If headers are already provided natively (e.g. Vite dev/preview or Electron),
    // skip registering the service worker; if an old one exists, check for updates.
    if (window.crossOriginIsolated && !navigator.serviceWorker.controller) {
      return;
    }

    navigator.serviceWorker.register('./coi-serviceworker.js?v=2').then(
      (reg) => {
        void reg.update().catch(() => {});
        if (reg.active && !navigator.serviceWorker.controller && !window.crossOriginIsolated) {
          location.reload();
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'activated' && !window.crossOriginIsolated) {
              location.reload();
            }
          });
        });
      },
      () => {
        // Ignore registration errors on unsupported environments
      }
    );
  })();
}
