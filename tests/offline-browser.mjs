import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repository = fileURLToPath(new URL('../', import.meta.url));

function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

const browserPath = findBrowser();

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.callbacks = new Map();
    this.eventListeners = new Map();
    this.ws.onmessage = msg => {
      const data = JSON.parse(msg.data);
      if (data.id && this.callbacks.has(data.id)) {
        const { resolve, reject } = this.callbacks.get(data.id);
        this.callbacks.delete(data.id);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      } else if (data.method) {
        const listeners = this.eventListeners.get(data.method) || [];
        for (const fn of listeners) fn(data.params);
      }
    };
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.callbacks.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn) {
    if (!this.eventListeners.has(method)) this.eventListeners.set(method, []);
    this.eventListeners.get(method).push(fn);
  }
}

async function createBrowserSession(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  const { webSocketDebuggerUrl } = await res.json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const cdp = new CDPClient(ws);

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);

  return {
    cdp,
    sessionId,
    async navigate(url) {
      await cdp.send('Page.navigate', { url }, sessionId);
      await new Promise(r => setTimeout(r, 600));
    },
    async reload() {
      await cdp.send('Page.reload', {}, sessionId);
      await new Promise(r => setTimeout(r, 600));
    },
    async evaluate(expression) {
      const res = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId);
      if (res?.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res?.result?.value;
    },
    async setOffline(offline) {
      await cdp.send('Network.emulateNetworkConditions', {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      }, sessionId);
    },
    async close() {
      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
      ws.close();
    }
  };
}

test('browser integration: first-launch, caching, range requests, secret bypass, repair, and offline reload', { skip: !browserPath }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'silksong-browser-test-'));
  const userDataDir = path.join(root, 'user-data');
  await mkdir(userDataDir);

  const fixtureDir = path.join(root, 'site');
  await mkdir(path.join(fixtureDir, 'Build'), { recursive: true });
  await mkdir(path.join(fixtureDir, 'StreamingAssets'), { recursive: true });
  await mkdir(path.join(fixtureDir, 'TemplateData'), { recursive: true });

  const offlineCoreCode = await readFile(path.join(repository, 'offline-core.js'), 'utf8');
  const offlineCode = await readFile(path.join(repository, 'offline.js'), 'utf8');
  const swCode = await readFile(path.join(repository, 'sw.js'), 'utf8');

  await writeFile(path.join(fixtureDir, 'offline-core.js'), offlineCoreCode, 'utf8');
  await writeFile(path.join(fixtureDir, 'offline.js'), offlineCode, 'utf8');
  await writeFile(path.join(fixtureDir, 'sw.js'), swCode, 'utf8');

  const bData = Buffer.from('unity-data-bin-1234');
  const bWasm = Buffer.from('wasm-bytes-5678');
  const bLoader = Buffer.from('window.createUnityInstance = function(cv, cfg, prog) { window.__unityStarted = true; return Promise.resolve({}); };');
  const bBundle = Buffer.from('bundle-content-9012');
  const bVideo = Buffer.from('video-bytes-0123456789abcdef');

  await writeFile(path.join(fixtureDir, 'Build/w-pt.data.unityweb'), bData);
  await writeFile(path.join(fixtureDir, 'Build/w-pt.wasm.unityweb'), bWasm);
  await writeFile(path.join(fixtureDir, 'Build/w-pt.loader.js'), bLoader);
  await writeFile(path.join(fixtureDir, 'StreamingAssets/level.bundle'), bBundle);
  await writeFile(path.join(fixtureDir, 'StreamingAssets/clip.webm'), bVideo);
  await writeFile(path.join(fixtureDir, 'TemplateData/style.css'), 'body{margin:0}', 'utf8');
  await writeFile(path.join(fixtureDir, 'TemplateData/favicon.ico'), Buffer.from([0,0,1,0]));

  const indexHtml = `<!DOCTYPE html>
<html>
<head>
  <base href="./">
  <link rel="stylesheet" href="TemplateData/style.css">
  <script src="offline-core.js"></script>
  <script src="offline.js"></script>
</head>
<body>
  <div id="loading-text">INITIALIZING...</div>
  <div id="unity-progress-bar-full" style="width:0%"></div>
  <canvas id="unity-canvas"></canvas>
  <script>
    window.__unityStarted = false;
    window.__offlineError = null;
    window.ssOfflineReady.then(() => {
      const script = document.createElement("script");
      script.src = "Build/w-pt.loader.js";
      script.onload = () => {
        createUnityInstance(document.querySelector("#unity-canvas"), {}, () => {});
      };
      document.body.appendChild(script);
    }).catch(err => {
      window.__offlineError = String(err);
    });
  </script>
</body>
</html>`;
  await writeFile(path.join(fixtureDir, 'index.html'), indexHtml, 'utf8');

  const indexBuf = Buffer.from(indexHtml, 'utf8');
  const entries = [
    { path: 'Build/w-pt.loader.js', url: 'Build/w-pt.loader.js', bytes: bLoader.length, sha256: createHash('sha256').update(bLoader).digest('hex'), mime: 'application/javascript' },
    { path: 'Build/w-pt.data.unityweb', url: 'Build/w-pt.data.unityweb', bytes: bData.length, sha256: createHash('sha256').update(bData).digest('hex'), mime: 'application/octet-stream' },
    { path: 'Build/w-pt.wasm.unityweb', url: 'Build/w-pt.wasm.unityweb', bytes: bWasm.length, sha256: createHash('sha256').update(bWasm).digest('hex'), mime: 'application/octet-stream' },
    { path: 'StreamingAssets/level.bundle', url: 'StreamingAssets/level.bundle', bytes: bBundle.length, sha256: createHash('sha256').update(bBundle).digest('hex'), mime: 'application/octet-stream' },
    { path: 'StreamingAssets/clip.webm', url: 'StreamingAssets/clip.webm', bytes: bVideo.length, sha256: createHash('sha256').update(bVideo).digest('hex'), mime: 'video/webm' },
    { path: 'TemplateData/style.css', url: 'TemplateData/style.css', bytes: 14, sha256: createHash('sha256').update(Buffer.from('body{margin:0}')).digest('hex'), mime: 'text/css' },
    { path: 'TemplateData/favicon.ico', url: 'TemplateData/favicon.ico', bytes: 4, sha256: createHash('sha256').update(Buffer.from([0,0,1,0])).digest('hex'), mime: 'image/x-icon' },
    { path: 'index.html', url: 'index.html', bytes: indexBuf.length, sha256: createHash('sha256').update(indexBuf).digest('hex'), mime: 'text/html' },
    { path: 'offline-core.js', url: 'offline-core.js', bytes: Buffer.byteLength(offlineCoreCode), sha256: createHash('sha256').update(Buffer.from(offlineCoreCode)).digest('hex'), mime: 'application/javascript' },
    { path: 'offline.js', url: 'offline.js', bytes: Buffer.byteLength(offlineCode), sha256: createHash('sha256').update(Buffer.from(offlineCode)).digest('hex'), mime: 'application/javascript' },
    { path: 'sw.js', url: 'sw.js', bytes: Buffer.byteLength(swCode), sha256: createHash('sha256').update(Buffer.from(swCode)).digest('hex'), mime: 'application/javascript' },
  ];

  entries.sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0);
  const version = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  const manifest = { schema: 1, version, totalBytes, entries };
  await writeFile(path.join(fixtureDir, 'offline-manifest.json'), JSON.stringify(manifest), 'utf8');

  let failBundleRequest = false;
  const requestsLog = [];

  const server = http.createServer(async (req, res) => {
    requestsLog.push(req.url);
    const parsed = new URL(req.url, 'http://127.0.0.1');
    const pathname = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
    const filePath = path.join(fixtureDir, pathname);

    if (failBundleRequest && pathname.includes('level.bundle')) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Injected failure');
      return;
    }

    if (existsSync(filePath)) {
      const data = await readFile(filePath);
      const ext = path.extname(filePath);
      let mime = 'application/octet-stream';
      if (ext === '.html') mime = 'text/html';
      else if (ext === '.js') mime = 'application/javascript';
      else if (ext === '.json') mime = 'application/json';
      else if (ext === '.css') mime = 'text/css';
      else if (ext === '.webm') mime = 'video/webm';
      else if (ext === '.ico') mime = 'image/x-icon';

      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': data.length,
        'Service-Worker-Allowed': '/',
      });
      res.end(data);
    } else {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const siteUrl = `http://127.0.0.1:${port}/`;

  const cdpPort = port + 1000;
  const browserProc = spawn(browserPath, [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let session = null;
  try {
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 100));
      try {
        const check = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
        if (check.ok) break;
      } catch {}
    }

    session = await createBrowserSession(cdpPort);

    // 1. First visit and delayed launch until cache readiness
    await session.navigate(siteUrl);

    let ready = false;
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      ready = await session.evaluate(`Boolean(window.__unityStarted)`);
      if (ready) break;
      const err = await session.evaluate(`window.__offlineError`);
      if (err) throw new Error('Page offline error: ' + err);
    }
    assert.equal(ready, true, 'Unity started after offline ready');

    const badge = await session.evaluate(`document.getElementById('ss-offline-badge')?.textContent`);
    assert.match(badge, /ready offline/i);

    // 2. No-store fetch from cache via ServiceWorker
    const noStoreRes = await session.evaluate(`
      fetch('Build/w-pt.data.unityweb', { cache: 'no-store' })
        .then(r => r.status)
    `);
    assert.equal(noStoreRes, 200);

    // 3. Video Range request (206)
    const rangeRes = await session.evaluate(`
      fetch('StreamingAssets/clip.webm', { headers: { 'Range': 'bytes=2-6' } })
        .then(async r => ({
          status: r.status,
          range: r.headers.get('Content-Range'),
          text: await r.text()
        }))
    `);
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.range, 'bytes 2-6/28');
    assert.equal(rangeRes.text, 'deo-b');

    // 4. Secret-query bypass
    requestsLog.length = 0;
    await session.evaluate(`fetch('Build/w-pt.data.unityweb?token=secret123').catch(() => {})`);
    assert.ok(requestsLog.some(u => u.includes('token=secret123')), 'Secret query bypassed worker cache');

    // 5. Incomplete cache repair
    await session.evaluate(`
      (async () => {
        const cache = await caches.open('ss-offline-${version}');
        await cache.delete('StreamingAssets/level.bundle');
      })()
    `);
    await session.reload();

    let repaired = false;
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      repaired = await session.evaluate(`Boolean(window.__unityStarted)`);
      if (repaired) break;
    }
    assert.equal(repaired, true, 'Repaired missing cache entry on reload');

    // 6. Offline navigation and reload
    await session.setOffline(true);
    await session.reload();

    let offlineReady = false;
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      offlineReady = await session.evaluate(`Boolean(window.__unityStarted)`);
      if (offlineReady) break;
    }
    assert.equal(offlineReady, true, 'Page reloaded and Unity started completely offline');
    await session.setOffline(false);

  } finally {
    if (session) await session.close();
    browserProc.kill('SIGKILL');
    server.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('browser integration: retry on download failure', { skip: !browserPath }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'silksong-browser-retry-'));
  const userDataDir = path.join(root, 'user-data');
  await mkdir(userDataDir);

  const fixtureDir = path.join(root, 'site');
  await mkdir(path.join(fixtureDir, 'Build'), { recursive: true });
  await mkdir(path.join(fixtureDir, 'StreamingAssets'), { recursive: true });
  await mkdir(path.join(fixtureDir, 'TemplateData'), { recursive: true });

  const offlineCoreCode = await readFile(path.join(repository, 'offline-core.js'), 'utf8');
  const offlineCode = await readFile(path.join(repository, 'offline.js'), 'utf8');
  const swCode = await readFile(path.join(repository, 'sw.js'), 'utf8');

  await writeFile(path.join(fixtureDir, 'offline-core.js'), offlineCoreCode, 'utf8');
  await writeFile(path.join(fixtureDir, 'offline.js'), offlineCode, 'utf8');
  await writeFile(path.join(fixtureDir, 'sw.js'), swCode, 'utf8');

  const bData = Buffer.from('retry-data-bin');
  const bLoader = Buffer.from('window.createUnityInstance = function() { window.__unityStarted = true; return Promise.resolve({}); };');

  await writeFile(path.join(fixtureDir, 'Build/w-pt.data.unityweb'), bData);
  await writeFile(path.join(fixtureDir, 'Build/w-pt.loader.js'), bLoader);
  await writeFile(path.join(fixtureDir, 'TemplateData/style.css'), 'body{margin:0}', 'utf8');

  const indexHtml = `<!DOCTYPE html>
<html>
<head>
  <base href="./">
  <link rel="stylesheet" href="TemplateData/style.css">
  <script src="offline-core.js"></script>
  <script src="offline.js"></script>
</head>
<body>
  <div id="unity-loading-bar">
    <div id="loading-text">INITIALIZING...</div>
    <div id="unity-progress-bar-full" style="width:0%"></div>
  </div>
  <canvas id="unity-canvas"></canvas>
  <script>
    window.__unityStarted = false;
    window.ssOfflineReady.then(() => {
      const script = document.createElement("script");
      script.src = "Build/w-pt.loader.js";
      script.onload = () => {
        createUnityInstance(document.querySelector("#unity-canvas"), {}, () => {});
      };
      document.body.appendChild(script);
    });
  </script>
</body>
</html>`;
  await writeFile(path.join(fixtureDir, 'index.html'), indexHtml, 'utf8');

  const indexBuf = Buffer.from(indexHtml, 'utf8');
  const entries = [
    { path: 'Build/w-pt.loader.js', url: 'Build/w-pt.loader.js', bytes: bLoader.length, sha256: createHash('sha256').update(bLoader).digest('hex'), mime: 'application/javascript' },
    { path: 'Build/w-pt.data.unityweb', url: 'Build/w-pt.data.unityweb', bytes: bData.length, sha256: createHash('sha256').update(bData).digest('hex'), mime: 'application/octet-stream' },
    { path: 'TemplateData/style.css', url: 'TemplateData/style.css', bytes: 14, sha256: createHash('sha256').update(Buffer.from('body{margin:0}')).digest('hex'), mime: 'text/css' },
    { path: 'index.html', url: 'index.html', bytes: indexBuf.length, sha256: createHash('sha256').update(indexBuf).digest('hex'), mime: 'text/html' },
    { path: 'offline-core.js', url: 'offline-core.js', bytes: Buffer.byteLength(offlineCoreCode), sha256: createHash('sha256').update(Buffer.from(offlineCoreCode)).digest('hex'), mime: 'application/javascript' },
    { path: 'offline.js', url: 'offline.js', bytes: Buffer.byteLength(offlineCode), sha256: createHash('sha256').update(Buffer.from(offlineCode)).digest('hex'), mime: 'application/javascript' },
    { path: 'sw.js', url: 'sw.js', bytes: Buffer.byteLength(swCode), sha256: createHash('sha256').update(Buffer.from(swCode)).digest('hex'), mime: 'application/javascript' },
  ];

  entries.sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0);
  const version = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  const manifest = { schema: 1, version, totalBytes, entries };
  await writeFile(path.join(fixtureDir, 'offline-manifest.json'), JSON.stringify(manifest), 'utf8');

  let shouldFailData = true;

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    const pathname = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
    const filePath = path.join(fixtureDir, pathname);

    if (shouldFailData && pathname.includes('w-pt.data.unityweb')) {
      res.writeHead(500);
      res.end('Server error');
      return;
    }

    if (existsSync(filePath)) {
      const data = await readFile(filePath);
      const ext = path.extname(filePath);
      let mime = 'application/octet-stream';
      if (ext === '.html') mime = 'text/html';
      else if (ext === '.js') mime = 'application/javascript';
      else if (ext === '.json') mime = 'application/json';
      else if (ext === '.css') mime = 'text/css';

      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': data.length,
        'Service-Worker-Allowed': '/',
      });
      res.end(data);
    } else {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const siteUrl = `http://127.0.0.1:${port}/`;

  const cdpPort = port + 1000;
  const browserProc = spawn(browserPath, [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let session = null;
  try {
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 100));
      try {
        const check = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
        if (check.ok) break;
      } catch {}
    }

    session = await createBrowserSession(cdpPort);
    await session.navigate(siteUrl);

    // Wait for failure & retry button to appear
    let retryBtnFound = false;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 200));
      retryBtnFound = await session.evaluate(`Boolean(document.getElementById('ss-retry-btn'))`);
      if (retryBtnFound) break;
    }
    assert.equal(retryBtnFound, true, 'Retry button rendered on download failure');

    // Unity should NOT be started yet
    const startedBefore = await session.evaluate(`Boolean(window.__unityStarted)`);
    assert.equal(startedBefore, false, 'Unity did not start while download failed');

    // Recover server and click retry button
    shouldFailData = false;
    await session.evaluate(`document.getElementById('ss-retry-btn')?.click()`);

    // Wait for recovery and game start
    let recovered = false;
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 200));
      recovered = await session.evaluate(`Boolean(window.__unityStarted)`);
      if (recovered) break;
    }
    assert.equal(recovered, true, 'Unity started after retry succeeded');

  } finally {
    if (session) await session.close();
    browserProc.kill('SIGKILL');
    server.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});
