/* Minimal COOP/COEP service worker so mGBA WebAssembly (SharedArrayBuffer)
 * works on static hosts like GitHub Pages that cannot set HTTP headers. */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (!res || res.status === 0) return res;
          const headers = new Headers(res.headers);
          headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
          headers.set('Cross-Origin-Opener-Policy', 'same-origin');
          return new Response(res.body, {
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
    const isLocal =
      location.hostname === '127.0.0.1' ||
      location.hostname === 'localhost';
    if (isLocal || window.crossOriginIsolated || !('serviceWorker' in navigator)) {
      return;
    }
    navigator.serviceWorker.register('./coi-serviceworker.js').then(
      (reg) => {
        if (reg.active && !navigator.serviceWorker.controller) {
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
        // ignore registration errors on unsupported environments
      }
    );
  })();
}
