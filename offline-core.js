(function () {
  'use strict';

  const BYTE_HEADER = 'X-SS-Offline-Bytes';
  // A manifest identity, NOT a computed integrity digest.
  const DIGEST_HEADER = 'X-SS-Offline-Manifest-SHA256';
  const MIME = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

  function cleanReference(value) {
    if (typeof value !== 'string' || !value || value.trim() !== value) {
      throw new TypeError('Expected a nonempty clean URL or path');
    }
    // Check before URL normalizes dot segments. Decode nested escapes as well,
    // rejecting encoded separators that could be interpreted differently upstream.
    let decoded = value;
    for (let depth = 0; decoded.includes('%'); depth++) {
      if (depth === 8 || /%(?:2f|5c)/i.test(decoded)) throw new TypeError('Unsafe encoded path');
      decoded = decodeURIComponent(decoded);
    }
    if (/[?#\\\u0000-\u0020\u007f]/.test(decoded) || decoded.split('/').includes('..')) {
      throw new TypeError('Queries, fragments, traversal, and unsafe characters are forbidden');
    }
    return decoded;
  }

  function checkOrigin(url) {
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
      throw new TypeError('Only HTTPS or localhost HTTP URLs without credentials are allowed');
    }
  }

  function directoryURL(baseURL) {
    cleanReference(baseURL);
    const url = new URL(baseURL);
    checkOrigin(url);
    return new URL('.', url);
  }

  function resolveAsset(reference, base, relativeOnly = false) {
    const decoded = cleanReference(reference);
    const absolute = /^https?:\/\//i.test(decoded);
    if (decoded.startsWith('/') || (relativeOnly && absolute) ||
        (!absolute && decoded.includes(':'))) {
      throw new TypeError('Expected a relative runtime path or explicit approved URL');
    }
    const url = new URL(decoded, base);
    checkOrigin(url);
    if (!absolute && (url.origin !== base.origin || !url.pathname.startsWith(base.pathname))) {
      throw new TypeError('Relative asset escapes the base directory');
    }
    return url.href;
  }

  function prepareEntries(entries, baseURL) {
    const base = directoryURL(baseURL);
    if (!Array.isArray(entries)) throw new TypeError('Manifest entries must be an array');
    const paths = new Set();
    const urls = new Set();
    let totalBytes = 0;
    const prepared = entries.map(entry => {
      if (!entry || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 ||
          typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256) ||
          typeof entry.mime !== 'string' || !MIME.test(entry.mime)) {
        throw new TypeError('Invalid asset size, SHA-256 field, or MIME type');
      }
      const path = resolveAsset(entry.path, base, true);
      const url = resolveAsset(entry.url, base);
      if (paths.has(path) || urls.has(url)) throw new TypeError('Duplicate asset path or URL');
      paths.add(path);
      urls.add(url);
      totalBytes += entry.bytes;
      if (!Number.isSafeInteger(totalBytes)) throw new TypeError('Asset total exceeds safe integer range');
      return { entry, url };
    });
    return { prepared, totalBytes };
  }

  function validateManifest(manifest, baseURL) {
    if (!manifest || manifest.schema !== 1 || typeof manifest.version !== 'string' ||
        !/^[a-f0-9]+$/i.test(manifest.version) ||
        !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0) {
      throw new TypeError('Invalid manifest schema, version, or totalBytes');
    }
    const { totalBytes } = prepareEntries(manifest.entries, baseURL);
    if (totalBytes !== manifest.totalBytes) throw new TypeError('Manifest totalBytes is inconsistent');
    return manifest;
  }

  function readable(response) {
    return response && response.status === 200 && !response.redirected &&
      !['opaque', 'opaqueredirect', 'error'].includes(response.type) &&
      response.body && !response.bodyUsed && !response.body.locked;
  }

  function matchesMIME(response, entry) {
    return (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() === entry.mime.toLowerCase();
  }

  async function discardBody(response) {
    if (response && response.body && !response.body.locked) {
      try { await response.body.cancel(); } catch { /* Preserve the original validation failure. */ }
    }
  }

  async function savedEntryComplete(response, entry) {
    // Trust only actual entries in the caller-owned cache with metadata that
    // our counted, atomic cache.put published. Do not scan gigabytes on retry.
    // This assumes exclusive trusted writers; it is not corruption detection.
    const complete = Boolean(readable(response) && matchesMIME(response, entry) &&
      response.headers.get(BYTE_HEADER) === String(entry.bytes) &&
      response.headers.get(DIGEST_HEADER) === entry.sha256.toLowerCase() &&
      response.headers.get('Content-Length') === String(entry.bytes));
    await discardBody(response);
    return complete;
  }

  async function inspectCache(cache, prepared) {
    const missing = [];
    let completedBytes = 0;
    for (const item of prepared) {
      if (await savedEntryComplete(await cache.match(new Request(item.url)), item.entry)) {
        completedBytes += item.entry.bytes;
      } else {
        missing.push(item.entry);
      }
    }
    return { missing, completedBytes };
  }

  async function verifyCache({ cache, entries, baseURL }) {
    const { prepared } = prepareEntries(entries, baseURL);
    return inspectCache(cache, prepared);
  }

  function representationHeaders(response) {
    const headers = new Headers();
    for (const name of [
      'Content-Type', 'Content-Language', 'ETag', 'Last-Modified', 'Cache-Control', 'Expires',
      'Content-Security-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy',
      'Cross-Origin-Resource-Policy', 'Referrer-Policy', 'X-Content-Type-Options',
    ]) {
      if (response.headers.has(name)) headers.set(name, response.headers.get(name));
    }
    // Fetch exposes the decoded body: never carry over its wire encoding/length,
    // Set-Cookie, or arbitrary authentication/diagnostic headers.
    return headers;
  }

  async function cacheAssets({ cache, entries, baseURL, fetcher = globalThis.fetch, onProgress }) {
    const { prepared, totalBytes } = prepareEntries(entries, baseURL);
    const existing = await inspectCache(cache, prepared);
    const missing = new Set(existing.missing);
    let completedBytes = existing.completedBytes;
    // Only completedBytes indicates durable storage. downloadedBytes adds the
    // current file's counted in-flight bytes and may roll back after failure.
    const progress = (path, downloadedBytes = completedBytes) => {
      if (onProgress) onProgress({ completedBytes, downloadedBytes, totalBytes, path });
    };
    progress(null);
    for (const { entry, url } of prepared) {
      if (!missing.has(entry)) continue;
      // Avoid a second asset copy in the HTTP cache; only cache.put stores it.
      // Service-worker bypass is coordinated by the caller's download phase.
      const request = new Request(url, { cache: 'no-store', redirect: 'error', mode: 'cors', credentials: 'same-origin' });
      const response = await fetcher(request);
      if (!readable(response) || !matchesMIME(response, entry)) {
        await discardBody(response);
        throw new Error(`Invalid asset response: ${entry.path}`);
      }
      let bytes = 0;
      let prefix = '';
      const isHTML = ['text/html', 'application/xhtml+xml'].includes(entry.mime.toLowerCase());
      const counter = new TransformStream({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > entry.bytes) throw new Error(`Asset exceeds expected size: ${entry.path}`);
          // A bounded ASCII prefix catches common login/error documents even
          // when a server labels them as binary. This is not content hashing.
          if (!isHTML && prefix.length < 256) {
            prefix += String.fromCharCode(...chunk.subarray(0, 256 - prefix.length));
            if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(prefix)) {
              throw new Error(`HTML received for a non-HTML asset: ${entry.path}`);
            }
          }
          progress(entry.path, completedBytes + bytes);
          controller.enqueue(chunk);
        },
        flush() {
          if (bytes !== entry.bytes) throw new Error(`Asset has incorrect byte length: ${entry.path}`);
        },
      });
      const headers = representationHeaders(response);
      headers.set('Content-Length', String(entry.bytes));
      headers.set(BYTE_HEADER, String(entry.bytes));
      headers.set(DIGEST_HEADER, entry.sha256.toLowerCase());
      const abort = new AbortController();
      const transfer = response.body.pipeTo(counter.writable, { signal: abort.signal });
      // Cache.put is atomic: these metadata headers are published only after the
      // counting stream's flush has accepted the length and the write succeeds.
      const write = Promise.resolve().then(() => cache.put(request, new Response(counter.readable, { headers })));
      try {
        await Promise.all([transfer, write]);
      } catch (error) {
        abort.abort(error);
        // A rejected put may never read. Cancel that unlocked end as well so
        // transform backpressure cannot leave pipeTo waiting on a pending write.
        if (!counter.readable.locked) await counter.readable.cancel(error).catch(() => {});
        await Promise.allSettled([transfer, write]);
        try { progress(entry.path); } catch { /* Keep the original download/write failure. */ }
        throw error;
      }
      completedBytes += entry.bytes;
      progress(entry.path);
    }
  }

  // Pure slicing helper. The caller MUST restrict invocation to complete cached
  // manifest videos. Response alone carries no trustworthy request/allowlist
  // identity (synthetic and Cache API responses can have an empty URL).
  async function rangeResponse(response, rangeHeader) {
    if (rangeHeader == null) return response;
    if (!readable(response)) throw new TypeError('Ranges require a complete readable 200 response');
    const blob = await response.blob();
    const size = blob.size;
    const headers = representationHeaders(response);
    headers.set('Accept-Ranges', 'bytes');
    const match = typeof rangeHeader === 'string' && /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    let start;
    let end;
    if (match && (match[1] || match[2])) {
      if (match[1]) {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : size - 1;
      } else {
        const suffix = Number(match[2]);
        if (Number.isSafeInteger(suffix) && suffix > 0) {
          start = Math.max(0, size - suffix);
          end = size - 1;
        }
      }
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || start >= size || end < start) {
      headers.set('Content-Range', `bytes */${size}`);
      headers.set('Content-Length', '0');
      return new Response(null, { status: 416, headers });
    }
    end = Math.min(end, size - 1);
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(blob.slice(start, end + 1, blob.type), { status: 206, headers });
  }

  const api = { cacheAssets, verifyCache, rangeResponse, validateManifest };
  globalThis.SSOfflineCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
