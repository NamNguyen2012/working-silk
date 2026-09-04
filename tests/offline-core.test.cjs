'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync, existsSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const corePath = require('node:path').join(__dirname, '..', 'offline-core.js');
// Missing exports produce behavioral assertion failures in the initial RED run.
const core = existsSync(corePath) ? require(corePath) : {};
const baseURL = 'https://game.example/play/';
const digest = 'a'.repeat(64);
const entry = (path = 'Build/a.bundle', bytes = 3, extra = {}) => ({
  path, url: path, bytes, sha256: digest, mime: 'application/octet-stream', ...extra,
});
const manifest = (entries = [entry()], extra = {}) => ({
  schema: 1, version: 'ab12cd34', totalBytes: entries.reduce((n, e) => n + e.bytes, 0), entries, ...extra,
});
function api(name) {
  assert.equal(typeof core[name], 'function', `${name} must be implemented`);
  return core[name];
}

// Node has no Cache Storage. This adapter consumes real Response streams before
// publishing an entry, matching Cache.put's atomic completion semantics.
class MemoryCache {
  records = new Map();
  key(request) { return new Request(request).url; }
  async match(request) {
    const record = this.records.get(this.key(request));
    return record && new Response(record.body.slice(), record.init);
  }
  async put(request, response) {
    const body = new Uint8Array(await response.arrayBuffer());
    this.records.set(this.key(request), {
      body, init: { status: response.status, headers: [...response.headers] },
    });
  }
  async delete(request) { return this.records.delete(this.key(request)); }
}
function body(chunks, options = {}) {
  let position = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (position < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[position++]));
      else if (options.error) controller.error(new Error(options.error));
      else controller.close();
    },
  }), { status: options.status || 200, headers: { 'Content-Type': 'application/octet-stream', ...options.headers } });
}

test('exports the same API for CommonJS and a browser/worker global', () => {
  api('validateManifest');
  assert.equal(globalThis.SSOfflineCore, core);
  const context = {};
  runInNewContext(readFileSync(corePath, 'utf8'), context);
  assert.deepEqual(Object.keys(context.SSOfflineCore).sort(),
    ['cacheAssets', 'rangeResponse', 'validateManifest', 'verifyCache']);
});

test('accepts subdirectory assets, explicit HTTPS assets, and localhost development', () => {
  const validate = api('validateManifest');
  const input = manifest([entry(), entry('movie.webm', 6, {
    url: 'https://assets.example/release/movie.webm', mime: 'video/webm',
  })]);
  assert.equal(validate(input, baseURL), input);
  for (const base of ['http://localhost:8080/play/', 'http://127.0.0.1:8080/', 'http://[::1]:8080/']) {
    assert.equal(validate(input, base), input);
  }
  assert.equal(validate(manifest([entry('empty.bin', 0)]), baseURL).totalBytes, 0);
});

test('rejects query secrets, fragments, traversal, credentials, and unsafe URL schemes', () => {
  const validate = api('validateManifest');
  const badURLs = [
    'a?token=secret', 'a?__auth=x', 'a?__gate=x', 'a?x=1', 'a?', 'a#', 'a#part',
    '../a', 'Build/../a', '%2e%2e/a', '%252e%252e/a', 'Build%2f..%2fa',
    'Build\\a', '/outside/a', '//evil.example/a', 'javascript:alert(1)', 'data:text/plain,a',
    'file:///a', 'ftp://example.com/a', 'http://example.com/a',
    'https://user:pass@assets.example/a', 'https://assets.example/../a',
    'https://assets.example/a?token=x', 'https://assets.example/a#x',
    'https://assets.example/%2e%2e/a', ' https://assets.example/a', 'a\nb',
    'a%3ftoken=x', 'a%23part', 'a%5cb', 'a%ZZ',
  ];
  for (const url of badURLs) assert.throws(() => validate(manifest([entry('a', 3, { url })]), baseURL), undefined, url);
  for (const path of ['../a', '/a', 'https://other.example/a', 'a?token=x', 'a#x', '%2e%2e/a', 'a\\b']) {
    assert.throws(() => validate(manifest([entry(path)]), baseURL), undefined, path);
  }
  for (const base of ['http://game.example/play/', 'file:///play/', 'https://game.example/play/?token=x']) {
    assert.throws(() => validate(manifest(), base));
  }
});

test('rejects duplicate runtime paths and equivalent resolved URLs', () => {
  const validate = api('validateManifest');
  for (const entries of [
    [entry(), entry('Build/a.bundle', 3, { url: 'different.bundle' })],
    [entry(), entry('other.bundle', 3, { url: './Build/a.bundle' })],
    [entry(), entry('other.bundle', 3, { url: `${baseURL}Build/a.bundle` })],
    [entry(), entry('other.bundle', 3, { url: 'Build/%61.bundle' })],
  ]) assert.throws(() => validate(manifest(entries), baseURL));
});

test('rejects malformed manifest sizes, digests, MIME, version, schema, and totals', () => {
  const validate = api('validateManifest');
  for (const bytes of [-1, 1.5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validate(manifest([entry('a', bytes)]), baseURL));
  }
  for (const sha256 of ['', 'a'.repeat(63), 'g'.repeat(64), null]) {
    assert.throws(() => validate(manifest([entry('a', 3, { sha256 })]), baseURL));
  }
  for (const mime of ['', 'binary', 'video/webm\nX: y', null]) {
    assert.throws(() => validate(manifest([entry('a', 3, { mime })]), baseURL));
  }
  for (const extra of [{ schema: 2 }, { version: 'release-now' }, { version: '' },
    { totalBytes: 4 }, { totalBytes: '3' }, { entries: null }]) {
    assert.throws(() => validate(manifest(undefined, extra), baseURL));
  }
  assert.throws(() => validate(manifest([entry('a', Number.MAX_SAFE_INTEGER), entry('b', 1)]), baseURL));
});

test('rejects trailing newlines in digest, version, and MIME fields', () => {
  const validate = api('validateManifest');
  assert.throws(() => validate(manifest([entry('a', 3, { sha256: `${digest}\n` })]), baseURL));
  assert.throws(() => validate(manifest(undefined, { version: 'abc123\n' }), baseURL));
  assert.throws(() => validate(manifest([entry('a', 3, { mime: 'video/webm\n' })]), baseURL));
});

test('interruption retains completed files; retry fetches only the incomplete asset', async () => {
  const download = api('cacheAssets');
  const verify = api('verifyCache');
  const cache = new MemoryCache();
  const entries = [entry(), entry('Build/b.bundle', 4)];
  const requests = [];
  const progress = [];
  let fail = true;
  const fetcher = async request => {
    assert.ok(request instanceof Request);
    assert.equal(request.redirect, 'error');
    assert.equal(request.cache, 'no-store');
    requests.push(request.url);
    return request.url.endsWith('a.bundle') ? body(['a', 'bc']) :
      fail ? body(['d'], { error: 'connection interrupted' }) : body(['de', 'fg']);
  };
  await assert.rejects(download({ cache, entries, baseURL, fetcher, onProgress: p => progress.push(p) }), /interrupted/);
  assert.equal(await (await cache.match(`${baseURL}Build/a.bundle`)).text(), 'abc');
  assert.equal(await cache.match(`${baseURL}Build/b.bundle`), undefined);
  assert.deepEqual(await verify({ cache, entries, baseURL }), { missing: [entries[1]], completedBytes: 3 });
  assert.ok(progress.some(p => p.completedBytes === 3 && p.downloadedBytes === 4));
  assert.deepEqual(progress.at(-1), { completedBytes: 3, downloadedBytes: 3, totalBytes: 7, path: entries[1].path });
  fail = false;
  await download({ cache, entries, baseURL, fetcher, onProgress: p => progress.push(p) });
  assert.deepEqual(requests, [`${baseURL}Build/a.bundle`, `${baseURL}Build/b.bundle`, `${baseURL}Build/b.bundle`]);
  assert.deepEqual(progress.at(-1), { completedBytes: 7, downloadedBytes: 7, totalBytes: 7, path: entries[1].path });
  assert.deepEqual(await verify({ cache, entries, baseURL }), { missing: [], completedBytes: 7 });
});

test('explicit retrieval bypasses the HTTP cache but still writes the supplied asset cache', async () => {
  const cache = new MemoryCache();
  await api('cacheAssets')({ cache, entries: [entry()], baseURL, fetcher: async request => {
    assert.equal(request.cache, 'no-store');
    assert.equal(request.redirect, 'error');
    return body(['abc']);
  } });
  assert.equal(await (await cache.match(`${baseURL}Build/a.bundle`)).text(), 'abc');
});

test('downloads flow into cache.put without aggregating the network body', async () => {
  const download = api('cacheAssets');
  let closed;
  const finished = new Promise(resolve => { closed = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const response = new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(new Uint8Array([97]));
      await gate;
      controller.enqueue(new Uint8Array([98, 99]));
      controller.close();
      closed();
    },
  }), { headers: { 'Content-Type': 'application/octet-stream' } });
  for (const method of ['arrayBuffer', 'blob', 'text', 'clone']) {
    response[method] = () => assert.fail(`network ${method} must not buffer or tee an asset`);
  }
  const cache = new MemoryCache();
  const put = cache.put.bind(cache);
  cache.put = async (request, saved) => { release(); await put(request, saved); };
  await download({ cache, entries: [entry()], baseURL, fetcher: async () => response });
  await finished;
  assert.equal(await (await cache.match(`${baseURL}Build/a.bundle`)).text(), 'abc');
});

test('readiness stays incomplete until cache.put has durably completed', async () => {
  const download = api('cacheAssets');
  const verify = api('verifyCache');
  const cache = new MemoryCache();
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const put = cache.put.bind(cache);
  cache.put = async (request, response) => { entered(); await gate; await put(request, response); };
  const progress = [];
  const entries = [entry(), entry('Build/b.bundle')];
  let fetchCount = 0;
  const pending = download({ cache, entries, baseURL,
    fetcher: async () => { fetchCount++; return body(['abc']); }, onProgress: p => progress.push(p) });
  await started;
  assert.deepEqual(await verify({ cache, entries: [entry()], baseURL }), { missing: [entry()], completedBytes: 0 });
  assert.ok(progress.every(p => p.completedBytes === 0));
  assert.equal(fetchCount, 1, 'the next download must wait for the preceding cache write');
  release();
  await pending;
  assert.equal(progress.at(-1).completedBytes, 6);
  assert.equal(fetchCount, 2);
});

test('rejects wrong real byte lengths even when Content-Length claims the expected size', async () => {
  const download = api('cacheAssets');
  for (const chunks of [['ab'], ['abcd']]) {
    const cache = new MemoryCache();
    await assert.rejects(download({ cache, entries: [entry()], baseURL,
      fetcher: async () => body(chunks, { headers: { 'Content-Length': '3' } }) }));
    assert.equal(cache.records.size, 0);
  }
});

test('downloadedBytes advances mid-file while completedBytes waits for atomic completion', async () => {
  const download = api('cacheAssets');
  const cache = new MemoryCache();
  const entries = [entry(), entry('Build/b.bundle', 4)];
  await download({ cache, entries: [entries[0]], baseURL, fetcher: async () => body(['abc']) });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let firstChunkRead;
  const firstRead = new Promise(resolve => { firstChunkRead = resolve; });
  const response = new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode('d'));
      await gate;
      controller.enqueue(new TextEncoder().encode('efg'));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'application/octet-stream' } });
  const put = cache.put.bind(cache);
  cache.put = (request, saved) => put(request, new Response(saved.body.pipeThrough(new TransformStream({
    transform(chunk, controller) { firstChunkRead(); controller.enqueue(chunk); },
  })), { headers: saved.headers }));
  const progress = [];
  const pending = download({ cache, entries, baseURL, fetcher: async request => {
    assert.equal(request.url, `${baseURL}Build/b.bundle`, 'retry must skip the committed file');
    return response;
  }, onProgress: p => progress.push(p) });
  try {
    await firstRead;
    assert.deepEqual(progress[0], { completedBytes: 3, downloadedBytes: 3, totalBytes: 7, path: null });
    assert.deepEqual(progress.at(-1), { completedBytes: 3, downloadedBytes: 4, totalBytes: 7, path: entries[1].path });
    assert.deepEqual(await api('verifyCache')({ cache, entries, baseURL }), { missing: [entries[1]], completedBytes: 3 });
  } finally {
    release();
    await pending;
  }
  assert.deepEqual(progress.at(-1), { completedBytes: 7, downloadedBytes: 7, totalBytes: 7, path: entries[1].path });
});

test('fully downloaded but failed cache writes never increase completedBytes and reset in-flight progress', async () => {
  const cache = new MemoryCache();
  const progress = [];
  cache.put = async (request, response) => {
    await response.arrayBuffer();
    assert.equal(progress.at(-1).completedBytes, 0, 'stream completion alone is not durable completion');
    throw new DOMException('Disk full after stream consumption', 'QuotaExceededError');
  };
  await assert.rejects(api('cacheAssets')({ cache, entries: [entry()], baseURL,
    fetcher: async () => body(['a', 'bc']), onProgress: p => progress.push(p) }), { name: 'QuotaExceededError' });
  assert.deepEqual(progress.map(p => [p.completedBytes, p.downloadedBytes]), [[0, 0], [0, 1], [0, 3], [0, 0]]);
  assert.deepEqual(await api('verifyCache')({ cache, entries: [entry()], baseURL }), { missing: [entry()], completedBytes: 0 });
});

test('rejects HTTP failures, HTML or wrong MIME, redirects, and unreadable responses', async () => {
  const download = api('cacheAssets');
  const consumed = body(['abc']);
  await consumed.text();
  const locked = body(['abc']);
  locked.body.getReader();
  const redirected = body(['abc']);
  Object.defineProperty(redirected, 'redirected', { value: true });
  const opaque = Response.error();
  const factories = [
    () => body(['abc'], { status: 404 }), () => body(['abc'], { status: 206 }),
    () => body(['abc'], { status: 500 }), () => body(['abc'], { status: 201 }),
    () => body(['abc'], { headers: { 'Content-Type': 'text/html' } }),
    () => body(['abc'], { headers: { 'Content-Type': 'video/webm' } }),
    () => new Response('abc', { headers: {} }),
    () => new Response(null), () => consumed, () => locked, () => redirected, () => opaque,
  ];
  for (const make of factories) {
    const cache = new MemoryCache();
    await assert.rejects(download({ cache, entries: [entry()], baseURL, fetcher: async () => make() }));
    assert.equal(cache.records.size, 0);
  }
});

test('rejects recognizable HTML error bodies mislabeled as binary across stream chunks', async () => {
  const download = api('cacheAssets');
  for (const chunks of [['<!DOC', 'TYPE html><html>error</html>'], [' \n<ht', 'ml>denied</html>']]) {
    const cache = new MemoryCache();
    const bytes = Buffer.byteLength(chunks.join(''));
    await assert.rejects(download({ cache, entries: [entry('Build/a.bundle', bytes)], baseURL,
      fetcher: async () => body(chunks) }), /HTML/);
    assert.equal(cache.records.size, 0);
  }
});

test('preserves MIME and representation headers without persisting cookies or stale encodings', async () => {
  const download = api('cacheAssets');
  const cache = new MemoryCache();
  const entries = [entry('index.html', 3, { mime: 'text/html' })];
  await download({ cache, entries, baseURL, fetcher: async () => body(['abc'], { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'ETag': '"release"',
    'Last-Modified': 'Wed, 02 Sep 2026 10:00:00 GMT', 'Set-Cookie': 'secret=value',
    'Content-Encoding': 'gzip', 'Content-Length': '22', 'X-Secret': 'private',
  } }) });
  const saved = await cache.match(`${baseURL}index.html`);
  assert.equal(saved.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(saved.headers.get('ETag'), '"release"');
  assert.equal(saved.headers.get('Last-Modified'), 'Wed, 02 Sep 2026 10:00:00 GMT');
  assert.equal(saved.headers.get('Content-Length'), '3');
  for (const header of ['Set-Cookie', 'Content-Encoding', 'X-Secret']) assert.equal(saved.headers.get(header), null);
});

test('cached shell responses retain CSP and cross-origin isolation policies', async () => {
  const download = api('cacheAssets');
  const cache = new MemoryCache();
  const policies = {
    'Content-Security-Policy': "default-src 'self'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
  await download({ cache, entries: [entry('index.html', 3, { mime: 'text/html' })], baseURL,
    fetcher: async () => body(['abc'], { headers: { ...policies, 'Content-Type': 'text/html' } }) });
  const saved = await cache.match(`${baseURL}index.html`);
  for (const [header, value] of Object.entries(policies)) assert.equal(saved.headers.get(header), value);
});

test('readiness and retries check atomic metadata without reading cached bodies', async () => {
  const download = api('cacheAssets');
  const cache = new MemoryCache();
  await download({ cache, entries: [entry()], baseURL, fetcher: async () => body(['abc']) });
  let bodyReads = 0;
  let cancellations = 0;
  cache.match = async request => {
    const record = cache.records.get(cache.key(request));
    if (!record) return undefined;
    return new Response(new ReadableStream({
      pull(controller) {
        bodyReads++;
        controller.enqueue(record.body);
        controller.close();
      },
      cancel() { cancellations++; },
    }, { highWaterMark: 0 }), record.init);
  };
  assert.deepEqual(await api('verifyCache')({ cache, entries: [entry()], baseURL }),
    { missing: [], completedBytes: 3 });
  await download({ cache, entries: [entry()], baseURL,
    fetcher: () => assert.fail('a completed atomic cache entry must not be fetched again') });
  assert.equal(bodyReads, 0, 'normal readiness/retry must not scan asset bytes');
  assert.equal(cancellations, 2, 'release both unused matched response streams');
});

test('missing, unmarked, invalid-metadata, or differently versioned entries block readiness and are repaired', async () => {
  const download = api('cacheAssets');
  const verify = api('verifyCache');
  for (const invalidate of [
    cache => cache.delete(`${baseURL}Build/a.bundle`),
    cache => cache.put(`${baseURL}Build/a.bundle`, body(['abc'])),
    ...['X-SS-Offline-Bytes', 'Content-Length', 'Content-Type'].map(header => async cache => {
      const response = await cache.match(`${baseURL}Build/a.bundle`);
      response.headers.set(header, 'invalid');
      await cache.put(`${baseURL}Build/a.bundle`, response);
    }),
  ]) {
    const cache = new MemoryCache();
    await download({ cache, entries: [entry()], baseURL, fetcher: async () => body(['abc']) });
    await invalidate(cache);
    assert.deepEqual(await verify({ cache, entries: [entry()], baseURL }), { missing: [entry()], completedBytes: 0 });
    await download({ cache, entries: [entry()], baseURL, fetcher: async () => body(['xyz']) });
    assert.equal(await (await cache.match(`${baseURL}Build/a.bundle`)).text(), 'xyz');
  }
  const cache = new MemoryCache();
  await download({ cache, entries: [entry()], baseURL, fetcher: async () => body(['abc']) });
  const changed = entry('Build/a.bundle', 3, { sha256: 'b'.repeat(64) });
  assert.deepEqual(await verify({ cache, entries: [changed], baseURL }), { missing: [changed], completedBytes: 0 });
});

test('quota failure preserves earlier assets and does not publish completion for failed writes', async () => {
  const download = api('cacheAssets');
  const verify = api('verifyCache');
  const cache = new MemoryCache();
  const put = cache.put.bind(cache);
  cache.put = async (request, response) => {
    if (new Request(request).url.endsWith('b.bundle')) throw new DOMException('Disk full', 'QuotaExceededError');
    await put(request, response);
  };
  const entries = [entry(), entry('Build/b.bundle')];
  await assert.rejects(download({ cache, entries, baseURL, fetcher: async () => body(['abc']) }), { name: 'QuotaExceededError' });
  assert.deepEqual(await verify({ cache, entries, baseURL }), { missing: [entries[1]], completedBytes: 3 });
});

test('cache APIs validate every entry before fetching or touching the adapter', async () => {
  const download = api('cacheAssets');
  const verify = api('verifyCache');
  const cache = { match: () => assert.fail('unsafe cache access'), put: () => assert.fail('unsafe cache write') };
  const entries = [entry(), entry('b', 3, { url: '../secret' })];
  await assert.rejects(download({ cache, entries, baseURL, fetcher: () => assert.fail('unsafe fetch') }));
  await assert.rejects(verify({ cache, entries, baseURL }));
});

test('video ranges support bounded, open-ended, clamped, and suffix forms', async () => {
  const range = api('rangeResponse');
  for (const [header, expected, contentRange] of [
    ['bytes=2-4', 'cde', 'bytes 2-4/6'], ['bytes=2-', 'cdef', 'bytes 2-5/6'],
    ['bytes=4-99', 'ef', 'bytes 4-5/6'], ['bytes=-2', 'ef', 'bytes 4-5/6'],
    ['bytes=-99', 'abcdef', 'bytes 0-5/6'], ['bytes=0-0', 'a', 'bytes 0-0/6'],
  ]) {
    const result = await range(new Response('abcdef', { headers: { 'Content-Type': 'video/webm', 'ETag': '"a"' } }), header);
    assert.equal(result.status, 206);
    assert.equal(result.headers.get('Content-Range'), contentRange);
    assert.equal(result.headers.get('Content-Length'), String(expected.length));
    assert.equal(result.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(result.headers.get('Content-Type'), 'video/webm');
    assert.equal(result.headers.get('ETag'), '"a"');
    assert.equal(await result.text(), expected);
  }
  const sample = await range(new Response('abcdef'), 'bytes=2-4');
  assert.equal(await sample.text(), 'cde');
});

test('malformed, multipart, empty, and unsatisfiable ranges return 416', async () => {
  const range = api('rangeResponse');
  for (const header of ['bytes=6-', 'bytes=4-2', 'bytes=-0', 'bytes=0-1,3-4',
    'items=0-1', 'bytes=-', 'bytes=1.5-2', 'bytes=+1-2', 'bytes=1-2garbage', '',
    'bytes=9007199254740992-', 'bytes=0-9007199254740992']) {
    const result = await range(new Response('abcdef'), header);
    assert.equal(result.status, 416, header);
    assert.equal(result.headers.get('Content-Range'), 'bytes */6');
    assert.equal(await result.text(), '');
  }
  const empty = await range(new Response(''), 'bytes=0-');
  assert.equal(empty.status, 416);
  assert.equal(empty.headers.get('Content-Range'), 'bytes */0');
});

test('no range preserves the full response; non-success responses cannot become partial successes', async () => {
  const range = api('rangeResponse');
  const full = new Response('abcdef');
  assert.equal(await range(full, null), full);
  assert.equal(await full.text(), 'abcdef');
  for (const response of [new Response('denied', { status: 403 }), Response.error(), new Response(null)]) {
    await assert.rejects(range(response, 'bytes=0-1'));
  }
});

test('range grammar rejects a trailing newline instead of accepting a partial regex match', async () => {
  const result = await api('rangeResponse')(new Response('abcdef'), 'bytes=1-2\n');
  assert.equal(result.status, 416);
  assert.equal(result.headers.get('Content-Range'), 'bytes */6');
});
