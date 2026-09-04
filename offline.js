/* Silksong Offline Lifecycle and UI Coordinator */
(function () {
  'use strict';

  function updateLoadingUI(text, percent) {
    const loadingText = document.querySelector('#loading-text');
    if (loadingText && text !== undefined) {
      loadingText.textContent = text;
    }
    const progressBarFull = document.querySelector('#unity-progress-bar-full');
    if (progressBarFull && percent !== undefined) {
      progressBarFull.style.width = Math.min(100, Math.max(0, percent)) + '%';
    }
    const loadingBar = document.querySelector('#unity-loading-bar');
    if (loadingBar) {
      loadingBar.style.display = 'block';
    }
  }

  function showOfflineBadge() {
    let badge = document.querySelector('#ss-offline-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'ss-offline-badge';
      badge.style.position = 'fixed';
      badge.style.bottom = '10px';
      badge.style.left = '10px';
      badge.style.zIndex = '99999';
      badge.style.background = 'rgba(0, 0, 0, 0.8)';
      badge.style.color = '#8fe3dc';
      badge.style.border = '1px solid rgba(143, 227, 220, 0.4)';
      badge.style.borderRadius = '4px';
      badge.style.padding = '4px 8px';
      badge.style.font = '12px/1.4 monospace';
      badge.style.pointerEvents = 'none';
      badge.textContent = 'Ready offline';
      document.body.appendChild(badge);
    }
  }

  async function ensureWorkerControl() {
    if (!('serviceWorker' in navigator) || !('caches' in window)) {
      throw new Error('This browser does not support Service Workers or CacheStorage required for offline play.');
    }

    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });

    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 2000);
        function onController() {
          navigator.serviceWorker.removeEventListener('controllerchange', onController);
          clearTimeout(timer);
          resolve();
        }
        navigator.serviceWorker.addEventListener('controllerchange', onController);
        if (reg.active) {
          reg.active.postMessage({ type: 'CLAIM_CLIENT' });
        }
      });
    }

    return reg;
  }

  async function loadManifest() {
    try {
      const res = await fetch('offline-manifest.json', { cache: 'reload' });
      if (res.ok) {
        const manifest = await res.json();
        return SSOfflineCore.validateManifest(manifest, window.location.href);
      }
    } catch {}

    // Fallback: check metadata cache or release caches
    try {
      const meta = await caches.open('ss-offline-meta');
      const actRes = await meta.match('/meta/active-version');
      if (actRes) {
        const { version } = await actRes.json();
        const manRes = await meta.match(`/meta/manifests/${version}`);
        if (manRes) {
          const manifest = await manRes.json();
          return SSOfflineCore.validateManifest(manifest, window.location.href);
        }
      }
    } catch {}

    const cacheKeys = await caches.keys();
    for (const key of cacheKeys) {
      if (key.startsWith('ss-offline-') && key !== 'ss-offline-meta') {
        const c = await caches.open(key);
        const match = await c.match('offline-manifest.json');
        if (match) {
          const manifest = await match.json();
          return SSOfflineCore.validateManifest(manifest, window.location.href);
        }
      }
    }

    throw new Error('Unable to load offline manifest from network or offline cache.');
  }

  async function pinReleaseWithWorker(version, manifest) {
    if (!navigator.serviceWorker.controller) return;

    return new Promise(resolve => {
      const timer = setTimeout(resolve, 3000);
      function onMessage(event) {
        if (event.data && event.data.type === 'PIN_ACK' && event.data.version === version) {
          navigator.serviceWorker.removeEventListener('message', onMessage);
          clearTimeout(timer);
          resolve();
        }
      }
      navigator.serviceWorker.addEventListener('message', onMessage);
      navigator.serviceWorker.controller.postMessage({
        type: 'PIN_RELEASE',
        version,
        manifest,
      });
    });
  }

  function renderRetryUI(onRetry) {
    let container = document.querySelector('#ss-retry-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'ss-retry-container';
      container.style.marginTop = '12px';
      container.style.textAlign = 'center';
      const loadingBar = document.querySelector('#unity-loading-bar') || document.body;
      loadingBar.appendChild(container);
    }
    container.innerHTML = '';

    const btn = document.createElement('button');
    btn.id = 'ss-retry-btn';
    btn.textContent = 'Retry Offline Download';
    btn.style.padding = '8px 16px';
    btn.style.font = '14px monospace';
    btn.style.background = '#8fe3dc';
    btn.style.color = '#000';
    btn.style.border = 'none';
    btn.style.borderRadius = '4px';
    btn.style.cursor = 'pointer';
    btn.onclick = () => {
      container.innerHTML = '';
      onRetry();
    };
    container.appendChild(btn);
  }

  window.ssOfflineReady = (async function init() {
    updateLoadingUI('CHECKING OFFLINE READINESS…', 0);

    await ensureWorkerControl();

    if (navigator.storage && navigator.storage.persist) {
      await navigator.storage.persist().catch(() => {});
    }

    const manifest = await loadManifest();

    if (navigator.storage && navigator.storage.estimate) {
      try {
        const { quota, usage } = await navigator.storage.estimate();
        if (quota && Number.isFinite(quota)) {
          const available = quota - usage;
          if (available < manifest.totalBytes) {
            console.warn('[offline] Available storage quota may be lower than game assets size');
          }
        }
      } catch {}
    }

    const cacheName = `ss-offline-${manifest.version}`;
    const cache = await caches.open(cacheName);

    async function downloadMissing() {
      while (true) {
        const check = await SSOfflineCore.verifyCache({
          cache,
          entries: manifest.entries,
          baseURL: window.location.href,
        });

        if (check.missing.length === 0) {
          break;
        }

        try {
          await SSOfflineCore.cacheAssets({
            cache,
            entries: manifest.entries,
            baseURL: window.location.href,
            onProgress: ({ completedBytes, downloadedBytes, totalBytes, path: currentPath }) => {
              const pct = totalBytes > 0 ? (downloadedBytes / totalBytes) * 100 : 0;
              const mbDone = (downloadedBytes / (1024 * 1024)).toFixed(1);
              const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
              updateLoadingUI(`PREPARING OFFLINE GAME… ${pct.toFixed(0)}% (${mbDone} / ${mbTotal} MB)`, pct);
            },
          });
        } catch (err) {
          updateLoadingUI('OFFLINE DOWNLOAD PAUSED / FAILED', undefined);
          await new Promise(resolve => renderRetryUI(resolve));
          continue;
        }
      }

      // Store copy of manifest in release cache for offline restarts
      try {
        await cache.put(
          new Request('offline-manifest.json'),
          new Response(JSON.stringify(manifest), {
            headers: { 'Content-Type': 'application/json' }
          })
        );
      } catch {}
    }

    await downloadMissing();

    await pinReleaseWithWorker(manifest.version, manifest);

    showOfflineBadge();
    updateLoadingUI('READY OFFLINE - LAUNCHING GAME…', 100);

    return manifest;
  })();

})();
