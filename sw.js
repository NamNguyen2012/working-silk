/* Service Worker for Silksong Offline-First */
self.importScripts('offline-core.js');

const META_CACHE = 'ss-offline-meta';
const clientPins = new Map();

self.addEventListener('install', () => {
  // Never call skipWaiting(): active sessions must stay on their release
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of allClients) {
      if (!client.controller) {
        await self.clients.claim();
        break;
      }
    }
  })());
});

self.addEventListener('message', event => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'CLAIM_CLIENT') {
    event.waitUntil(self.clients.claim());
    return;
  }

  if (data.type === 'PIN_RELEASE') {
    event.waitUntil((async () => {
      const { version, manifest } = data;
      const clientId = event.source ? event.source.id : null;
      if (clientId && version) {
        clientPins.set(clientId, version);
      }
      try {
        const meta = await caches.open(META_CACHE);
        if (clientId && version) {
          await meta.put(
            new Request(`/meta/pins/${clientId}`),
            new Response(JSON.stringify({ version, time: Date.now() }), {
              headers: { 'Content-Type': 'application/json' }
            })
          );
        }
        if (version && manifest) {
          await meta.put(
            new Request(`/meta/manifests/${version}`),
            new Response(JSON.stringify(manifest), {
              headers: { 'Content-Type': 'application/json' }
            })
          );
          await meta.put(
            new Request('/meta/active-version'),
            new Response(JSON.stringify({ version }), {
              headers: { 'Content-Type': 'application/json' }
            })
          );
        }
      } catch (err) {
        console.warn('[sw] Failed to persist pin metadata:', err);
      }

      if (event.source) {
        event.source.postMessage({ type: 'PIN_ACK', version });
      }
    })());
  }
});

async function getPinnedVersion(clientId) {
  if (clientId && clientPins.has(clientId)) {
    return clientPins.get(clientId);
  }
  try {
    const meta = await caches.open(META_CACHE);
    if (clientId) {
      const pinRes = await meta.match(`/meta/pins/${clientId}`);
      if (pinRes) {
        try {
          const pin = await pinRes.json();
          if (pin && pin.version) {
            clientPins.set(clientId, pin.version);
            return pin.version;
          }
        } catch {}
      }
    }
    const actRes = await meta.match('/meta/active-version');
    if (actRes) {
      try {
        const act = await actRes.json();
        if (act && act.version) return act.version;
      } catch {}
    }
  } catch {}
  return null;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. Only intercept GET / HEAD
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return;
  }

  // 2. Secret query bypass: token=, __auth=, sig=
  if (/[?&](?:token|__auth|sig)=/i.test(request.url)) {
    return;
  }

  // 3. Bypass local.html
  if (url.pathname.endsWith('local.html')) {
    return;
  }

  // 4. Navigation requests (network-first, fallback to cached index.html on network failure)
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const networkResponse = await fetch(request);
        return networkResponse;
      } catch (networkErr) {
        // Offline: try serving cached canonical page
        const version = await getPinnedVersion(event.clientId);
        if (version) {
          const cache = await caches.open(`ss-offline-${version}`);
          const cachedIndex = await cache.match('index.html') ||
                              await cache.match(new URL('index.html', self.registration.scope).href);
          if (cachedIndex) return cachedIndex;
        }
        throw networkErr;
      }
    })());
    return;
  }

  // 5. Assets and sub-resources
  event.respondWith((async () => {
    const version = await getPinnedVersion(event.clientId);
    if (!version) {
      return fetch(request);
    }

    const cache = await caches.open(`ss-offline-${version}`);
    let cached = await cache.match(request);
    if (!cached) {
      cached = await cache.match(request.url);
    }
    if (!cached && request.url.startsWith(self.registration.scope)) {
      const relPath = request.url.slice(self.registration.scope.length);
      cached = await cache.match(relPath);
    }

    if (cached) {
      const range = request.headers.get('Range');
      if (range) {
        return SSOfflineCore.rangeResponse(cached, range);
      }
      return cached;
    }

    return fetch(request);
  })());
});
