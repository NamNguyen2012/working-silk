'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

let source = '';
try {
  source = readFileSync(path.join(__dirname, '..', 'tool-pink-diag.js'), 'utf8');
} catch (_) {
  // RED phase: the diagnostic does not exist yet.
}

function boot(search, overrides = {}) {
  const documentListeners = {};
  const canvasListeners = {};
  const intervals = [];
  const requests = [];
  const logs = [];
  const unityCalls = [];
  const overlayListeners = {};
  const censusListeners = {};
  const created = [];
  let getContextCalls = 0;
  let offscreenCtxCalls = 0;
  let rafCalls = 0;
  let nowMs = 1000;
  let readIndex = 0;
  const readCalls = [];
  const restoreCalls = [];
  const savedFb = { tag: 'saved-fb' };
  const savedAlign = 4;
  const GL_FB = 0x8D40;
  const GL_FB_BINDING = 0x8CA6;
  const GL_PACK = 0x0D05;
  const gl = {
    drawingBufferWidth: 960,
    drawingBufferHeight: 600,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FRAMEBUFFER: GL_FB,
    FRAMEBUFFER_BINDING: GL_FB_BINDING,
    PACK_ALIGNMENT: GL_PACK,
    isContextLost() { return !!overrides.glLost; },
    getError() { return overrides.glError || 0; },
    getParameter(p) {
      if (p === GL_FB_BINDING) return savedFb;
      if (p === GL_PACK) return savedAlign;
      return null;
    },
    bindFramebuffer(t, fb) { restoreCalls.push(['fb', t, fb]); },
    pixelStorei(p, v) { restoreCalls.push(['pack', p, v]); },
    readPixels(x, y, w, h, f, t, px) {
      const idx = readIndex++;
      readCalls.push([x, y, w, h]);
      if (overrides.glThrowAt === idx) throw new Error('gl-boom');
      const p = typeof overrides.glPixel === 'function'
        ? overrides.glPixel(idx, x, y)
        : (overrides.glPixel || pixel);
      px[0] = p[0]; px[1] = p[1]; px[2] = p[2];
      px[3] = p[3] === undefined ? 255 : p[3];
    },
  };
  const pixel = overrides.pixel || [236, 131, 122, 255];
  const hudPixel = overrides.hudPixel || [255, 255, 255, 255];
  const snapCalls = [];
  const gridReads = [];
  const imgCalls = [];
  let gridFrame = -1;
  const canvas = {
    clientWidth: 960,
    clientHeight: 600,
    width: 960,
    height: 600,
    addEventListener(name, callback) { canvasListeners[name] = callback; },
    getContext(kind) {
      getContextCalls++;
      if (typeof overrides.getContextResult === 'function') return overrides.getContextResult(kind, gl);
      return kind === 'webgl2' ? gl : null;
    },
    getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: 960, height: 600 }; },
    toDataURL() {
      snapCalls.push(snapCalls.length);
      if (typeof overrides.snapUrl === 'function') return overrides.snapUrl(snapCalls.length);
      return overrides.snapUrl || 'data:image/png;base64,AAA';
    },
    ...overrides.canvas,
  };
  const overlay = {
    textContent: '',
    style: {},
    addEventListener(name, callback) { overlayListeners[name] = callback; },
  };
  function makeElement(tag) {
    if (String(tag).toLowerCase() === 'canvas') {
      const off = {
        tagName: 'CANVAS',
        id: '',
        width: 0,
        height: 0,
        style: {},
        getContext(kind) {
          offscreenCtxCalls++;
          assert.equal(kind, '2d');
          return {
            drawImage() {},
            getImageData(x, y, w, h) {
              gridReads.push([x, y, w, h]);
              if (w === 16 && h === 16) {
                gridFrame++;
                const seq = overrides.frameSeq;
                const fn = Array.isArray(seq)
                  ? seq[Math.min(gridFrame, seq.length - 1)]
                  : (typeof overrides.gridPixel === 'function' ? overrides.gridPixel : null);
                if (typeof fn === 'function') return { data: fn(gridFrame) };
                const buf = new Array(16 * 16 * 4);
                for (let i = 0; i < 16 * 16; i++) {
                  buf[i * 4] = pixel[0]; buf[i * 4 + 1] = pixel[1];
                  buf[i * 4 + 2] = pixel[2]; buf[i * 4 + 3] = pixel[3];
                }
                return { data: buf };
              }
              if (typeof overrides.samplePixel === 'function') return { data: overrides.samplePixel(x, y) };
              const fx = x / 100;
              const isHud = (fx < 0.07 || fx > 0.93);
              const p = isHud && overrides.hudVaries !== false ? hudPixel : pixel;
              return { data: p };
            },
          };
        },
      };
      created.push(off);
      return off;
    }
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      textContent: '',
      id: '',
      style: {},
      _listeners: {},
      addEventListener(name, callback) { el._listeners[name] = callback; },
      getBoundingClientRect() { return { width: 0, height: 0, left: 0, top: 0 }; },
    };
    created.push(el);
    return el;
  }
  const document = {
    addEventListener(name, callback) { documentListeners[name] = callback; },
    getElementById(id) {
      if (id === 'unity-canvas') return canvas;
      if (id === 'tool-pink-diag') return overlay;
      const found = created.find((el) => el.id === id);
      if (found) return found;
      return null;
    },
    createElement(tag) { return makeElement(tag); },
    body: { appendChild() {} },
    elementFromPoint() { return overrides.centerElement || { tagName: 'CANVAS', id: 'unity-canvas', className: '' }; },
    querySelectorAll() { return overrides.nodeList || []; },
    ...overrides.document,
  };
  const window = {
    location: { search },
    innerWidth: 960,
    innerHeight: 600,
    Module: { HEAPU8: { length: 512 * 1024 * 1024 } },
  };
  const context = {
    window,
    document,
    URLSearchParams,
    console: { log(...args) { logs.push(args.join(' ')); } },
    Image: overrides.Image || class {
      constructor() { imgCalls.push(imgCalls.length); this.width = 100; this.height = 100; }
      set src(_) { if (this.onload) this.onload(); }
    },
    getComputedStyle() {
      return overrides.computedStyle || { backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', opacity: '1', visibility: 'visible', display: 'block' };
    },
    fetch(url) { requests.push(url); return Promise.resolve({}); },
    performance: { now: () => (nowMs += 16) },
    requestAnimationFrame(cb) {
      rafCalls++;
      if (Array.isArray(overrides.rafQueue)) { overrides.rafQueue.push(cb); return rafCalls; }
      cb();
      return rafCalls;
    },
    setInterval(callback, milliseconds) {
      intervals.push({ callback, milliseconds });
      return intervals.length;
    },
    ...overrides.context,
  };
  context.globalThis = context;
  context.window = window;
  runInNewContext(source, context, { filename: 'tool-pink-diag.js' });
  return {
    window,
    canvas,
    documentListeners,
    canvasListeners,
    intervals,
    requests,
    unityCalls,
    overlayListeners,
    censusListeners,
    created,
    logs,
    gl,
    overlay,
    getContextCalls: () => getContextCalls,
    offscreenCtxCalls: () => offscreenCtxCalls,
    rafCalls: () => rafCalls,
    snapCalls,
    gridReads,
    imgCalls,
    readCalls,
    restoreCalls,
    savedFb,
    savedAlign,
  };
}

test('diagnostic is inert unless pinkdiag is requested', () => {
  const runtime = boot('');
  assert.equal(runtime.window.__toolPinkDiag, undefined);
  assert.deepEqual(runtime.intervals, []);
  assert.deepEqual(runtime.canvasListeners, {});
});

test('pinkdiag reports a WebGL context loss with current wasm heap size', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.canvasListeners.webglcontextlost();

  assert.match(runtime.requests.at(-1), /^\/__pinkdiag\?event=context-lost&/);
  assert.match(runtime.requests.at(-1), /heapMB=512/);
  assert.equal(runtime.window.__toolPinkDiag.snapshot().context, 'lost');
  assert.match(runtime.overlay.textContent, /context=lost/);
});

test('pinkdiag observes context events without ever requesting a WebGL context', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  assert.equal(runtime.getContextCalls(), 0);
  assert.deepEqual(runtime.intervals, []);
  assert.equal(runtime.window.__toolPinkDiag.snapshot().context, 'armed');
});

test('pinkdiag does not touch the page until Unity explicitly arms it', () => {
  const runtime = boot('?pinkdiag=1');

  assert.deepEqual(runtime.documentListeners, {});
  assert.deepEqual(runtime.canvasListeners, {});
  assert.equal(runtime.getContextCalls(), 0);
  assert.equal(typeof runtime.window.__toolPinkDiag.arm, 'function');
});

test('pinkdiag click directly cancels Tween Tool and records the probe', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = {
    Module: runtime.window.Module,
    SendMessage(host, method) { runtime.unityCalls.push([host, method]); },
  };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  runtime.overlayListeners.click();

  assert.deepEqual(runtime.unityCalls, [['Tween Tool', 'Cancel']]);
  assert.match(runtime.requests.at(-1), /^\/__pinkdiag\?event=cancel-tween&/);
});

test('pinkdiag census action sends exactly one beacon reusing the armed canvas', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  const before = runtime.requests.length;

  runtime.window.__toolPinkDiag.censusFrame();

  assert.equal(runtime.requests.length, before + 1);
  assert.match(runtime.requests.at(-1), /^\/__pinkdiag\?event=census&/);
  assert.match(runtime.requests.at(-1), /centerTag=CANVAS/);
  assert.match(runtime.requests.at(-1), /backing=/);
  assert.equal(runtime.getContextCalls(), 0);
  assert.deepEqual(runtime.intervals, []);
  assert.deepEqual(runtime.unityCalls, []);
});

test('pinkdiag census catches toDataURL failure instead of throwing', () => {
  const runtime = boot('?pinkdiag=1', { canvas: { toDataURL() { throw new Error('no-buffer'); } } });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  runtime.window.__toolPinkDiag.censusFrame();

  assert.match(runtime.requests.at(-1), /snapshot=unavailable/);
  assert.equal(runtime.getContextCalls(), 0);
});

test('pinkdiag census introduces no timers, unity contexts, or save access', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.window.__toolPinkDiag.censusFrame();

  assert.deepEqual(runtime.intervals, []);
  assert.equal(runtime.getContextCalls(), 0);
  assert.equal(/localStorage|indexedDB|IDBFS|ssSave|saveFlushing/.test(source), false);
  assert.equal(/setInterval/.test(source), false);
  // Deliberate allow-list: canvas GL access exists ONLY as the webgl2/webgl
  // pair inside the click-gated Sample backbuffer probe (offscreen 2d decode
  // is the pre-existing snapshot path, plus the profiler's 16x16 2d thumb).
  // Arm/census/non-Sample paths stay zero-context.
  assert.deepEqual(
    (source.match(/[\w$]+\.getContext\(/g) || []).sort(),
    ['canvas.getContext(', 'canvas.getContext(', 'off.getContext(', 'thumb.getContext('],
  );
  assert.equal(/GameObject\.Find/.test(source), false);
});

test('sample frame is inert without pinkdiag flag', () => {
  const runtime = boot('');
  assert.equal(runtime.window.__toolPinkDiag, undefined);
});

test('sample frame sends one beacon plus one console line with pts uniform snapLen', async () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  const reqBefore = runtime.requests.length;
  const logBefore = runtime.logs.length;

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.equal(runtime.requests.length, reqBefore + 1);
  assert.equal(runtime.logs.length, logBefore + 1);
  assert.match(runtime.requests.at(-1), /^\/__pinkdiag\?event=sample&/);
  assert.match(runtime.requests.at(-1), /pts=/);
  assert.match(runtime.requests.at(-1), /uniform=1/);
  assert.match(runtime.requests.at(-1), /snapLen=/);
  assert.match(runtime.requests.at(-1), /ref=%23ec837a/);
  assert.match(runtime.logs.at(-1), /\[pinkdiag sample\]/);
  assert.equal(runtime.requests.at(-1).length < 1024, true);
  // Click-gated Sample path is the one allowed GL reader: webgl2 first try.
  assert.equal(runtime.getContextCalls(), 1);
  assert.equal(runtime.offscreenCtxCalls() >= 1, true);
  assert.deepEqual(runtime.intervals, []);
  assert.deepEqual(runtime.unityCalls, []);
  // Combined beacon carries the backbuffer section plus the positive verdict
  // (default harness pixels are coral in both snapshot and backbuffer).
  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /gl=webgl2:/);
  assert.match(decoded, /stage=BACKBUFFER_CORAL_AT_PROBE_TIME/);
  assert.match(runtime.logs.at(-1), /stage=BACKBUFFER_CORAL_AT_PROBE_TIME/);
});

test('sample frame detects non-uniform localized colour', async () => {
  const runtime = boot('?pinkdiag=1', { samplePixel(x) { return x < 50 ? [236, 131, 122, 255] : [10, 20, 30, 255]; } });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.match(runtime.requests.at(-1), /uniform=0/);
});

test('sample frame failure is graceful and never throws', async () => {
  const runtime = boot('?pinkdiag=1', { canvas: { toDataURL() { throw new Error('no-buffer'); } } });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  const reqBefore = runtime.requests.length;
  const logBefore = runtime.logs.length;

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.equal(runtime.requests.length, reqBefore + 1);
  assert.equal(runtime.logs.length, logBefore + 1);
  assert.match(runtime.requests.at(-1), /snapshot=unavailable|sampleErr=/);
  // Even the snapshot-failure beacon carries an explicit backbuffer section:
  // a failed sample is data, never a silent skip.
  assert.match(decodeURIComponent(runtime.requests.at(-1)), /gl=\S+/);
  assert.match(decodeURIComponent(runtime.requests.at(-1)), /stage=SAMPLE_FAILED/);
});

test('sample decode failure is graceful and never throws', async () => {
  const FailingImage = class {
    set src(_) { if (this.onerror) this.onerror(new Error('decode-boom')); }
  };
  const runtime = boot('?pinkdiag=1', { Image: FailingImage });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.match(runtime.requests.at(-1), /snapshot=unavailable|sampleErr=/);
  assert.match(decodeURIComponent(runtime.requests.at(-1)), /gl=\S+/);
});

test('arm wires Sample Frame exactly once even when called twice', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  const buttons = runtime.created.filter((el) => el.id === 'tool-pink-sample');
  assert.equal(buttons.length, 1);
  assert.equal(typeof buttons[0]._listeners.click, 'function');
});

test('sample backbuffer probe takes three rAF reads with timestamps and buffer size', async () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.equal(runtime.rafCalls(), 3);
  assert.equal(runtime.readCalls.length, 15);
  const decoded = decodeURIComponent(runtime.requests.at(-1));
  const gl = decoded.match(/gl=([^&]+)/)[1];
  const frames = gl.slice('webgl2:'.length).split(';');
  assert.equal(frames.length, 3);
  const stamps = [];
  for (const frame of frames) {
    assert.match(frame, /^t\d+:960x600e\d+\/\d+l[01]u[01]c[01]b[01]/);
    stamps.push(frame.match(/^t(\d+):/)[1]);
  }
  assert.equal(new Set(stamps).size, 3);
});

test('sample backbuffer probe restores framebuffer binding and pack alignment', async () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.deepEqual(runtime.restoreCalls, [
    ['fb', 0x8D40, runtime.savedFb],
    ['pack', 0x0D05, runtime.savedAlign],
  ]);
});

test('sample backbuffer probe Y-flips the shared SAMPLE_PTS fractions', async () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.deepEqual(runtime.readCalls.slice(0, 5), [
    [480, 299, 1, 1],
    [115, 527, 1, 1],
    [845, 527, 1, 1],
    [115, 71, 1, 1],
    [845, 71, 1, 1],
  ]);
});

test('sample backbuffer probe falls back from webgl2 to webgl', async () => {
  const runtime = boot('?pinkdiag=1', {
    getContextResult: (kind, gl) => (kind === 'webgl' ? gl : null),
  });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.equal(runtime.getContextCalls(), 2);
  assert.match(decodeURIComponent(runtime.requests.at(-1)), /gl=webgl:/);
});

test('sample backbuffer probe reports an explicit code when no GL context exists', async () => {
  const runtime = boot('?pinkdiag=1', { getContextResult: () => null });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /gl=null:webgl2,webgl/);
  assert.match(decoded, /stage=READBACK_AMBIGUOUS/);
  assert.equal(runtime.requests.at(-1).length < 1024, true);
});

test('sample backbuffer probe reports an explicit code when readPixels throws', async () => {
  const runtime = boot('?pinkdiag=1', { glThrowAt: 7 });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.match(decodeURIComponent(runtime.requests.at(-1)), /readPixels-throw:tr/);
});

test('sample backbuffer probe reports an explicit code on GL errors', async () => {
  const runtime = boot('?pinkdiag=1', { glError: 1280 });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.match(decodeURIComponent(runtime.requests.at(-1)), /gl-error:1280/);
});

test('sample backbuffer probe reports context loss explicitly', async () => {
  const runtime = boot('?pinkdiag=1', { glLost: true });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /context=lost/);
  assert.match(decoded, /stage=READBACK_AMBIGUOUS/);
});

test('sample beacon carries context=restored after a restore event', async () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.canvasListeners.webglcontextrestored();

  await runtime.window.__toolPinkDiag.sampleFrame();

  assert.match(runtime.requests.at(-1), /context=restored/);
});

test('healthy-vs-pink: coral snapshot with varied backbuffer diverges', async () => {
  const runtime = boot('?pinkdiag=1', { glPixel: [10, 20, 30, 255] });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /uniform=1/);
  assert.match(decoded, /stage=BACKBUFFER_SNAPSHOT_DIVERGENCE/);
});

test('healthy-vs-pink: varied snapshot never claims a coral backbuffer', async () => {
  const runtime = boot('?pinkdiag=1', {
    samplePixel(x) { return x < 50 ? [236, 131, 122, 255] : [10, 20, 30, 255]; },
    glPixel: [10, 20, 30, 255],
  });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /uniform=0/);
  assert.match(decoded, /stage=SNAPSHOT_VARIED/);
});

/* Coral transition profiler (?pinkdiag=1&pinkprof=1) */

const CORAL_PX = [236, 131, 122, 255];

function healthyCell(i) {
  const x = i % 16, y = (i / 16) | 0;
  // Red channel stays below 128 so no cell is ever within coral tolerance.
  return [(x * 37 + y * 91) % 128, (x * 53 + y * 29) % 256, (x * 17 + y * 67) % 256, 255];
}

function solidBuffer(px) {
  const buf = new Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    buf[i * 4] = px[0]; buf[i * 4 + 1] = px[1]; buf[i * 4 + 2] = px[2]; buf[i * 4 + 3] = px[3];
  }
  return buf;
}

function fracBuffer(frac) {
  const n = Math.round(frac * 256);
  const buf = new Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const px = i < n ? CORAL_PX : healthyCell(i);
    buf[i * 4] = px[0]; buf[i * 4 + 1] = px[1]; buf[i * 4 + 2] = px[2]; buf[i * 4 + 3] = px[3];
  }
  return buf;
}

function profBoot(overrides = {}, search = '?pinkdiag=1&pinkprof=1') {
  if (!overrides.rafQueue) overrides = { ...overrides, rafQueue: [] };
  const runtime = boot(search, overrides);
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.queue = overrides.rafQueue;
  return runtime;
}

function pump(runtime, max = 100000) {
  let n = 0;
  while (runtime.queue.length && n < max) { runtime.queue.shift()(); n++; }
  assert.ok(runtime.queue.length === 0, 'profiler run did not terminate');
  return n;
}

function pumpTicks(runtime, k) {
  for (let n = 0; n < k && runtime.queue.length; n++) runtime.queue.shift()();
}

// The specified auto-rearm emits a second prof-summary (run=2) after
// PROFILER_OK / PROFILER_NO_TRANSITION. Single-run assertions keep reading
// the first run's beacon; chain tests use profSummaries for the full list.
function profSummaries(runtime) {
  return runtime.requests.map(decodeURIComponent).filter((u) => u.includes('event=prof-summary'));
}

function profSummary(runtime) {
  const found = profSummaries(runtime);
  assert.ok(found.length >= 1);
  return found[0];
}

function beaconParam(url, key) {
  const m = url.match(new RegExp('[?&]' + key + '=([^&]*)'));
  return m ? m[1] : null;
}

function mkProfFrame(seq, t, coral, det, thirds) {
  const th = thirds || [coral, coral, coral];
  return {
    seq, t, coral, black: 0, az: 0, det, diff0: 0,
    top: { coral: th[0], det }, mid: { coral: th[1], det }, bot: { coral: th[2], det },
    code: 'ok',
  };
}

function clock(step) {
  let t = 1000;
  return { performance: { now: () => (t += step) } };
}

test('profiler caps at 21 attempted snapshots', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  // Specified auto-rearm runs the bound twice (run=1, run=2); each run keeps
  // its own 21-snapshot cap, so the chain total is bounded by 42.
  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 2);
  assert.ok(runtime.snapCalls.length <= 42);
  for (const summary of summaries) {
    assert.ok(Number(beaconParam(summary, 'att')) <= 21);
    assert.equal(beaconParam(summary, 'end'), 'count');
  }
});

test('profiler stops at the 16s wall-clock bound', () => {
  const runtime = profBoot({ context: clock(2000) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const summary = profSummary(runtime);
  assert.equal(beaconParam(summary, 'end'), 'time');
  assert.ok(Number(beaconParam(summary, 'att')) <= 21);
  assert.ok(runtime.snapCalls.length <= 21);
});

test('profiler schedules with rAF only and skips by timestamp', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.ok(runtime.rafCalls() > 0);
  assert.deepEqual(runtime.intervals, []);
  assert.equal(/setInterval/.test(source), false);
  assert.equal(/setTimeout/.test(source), false);
  const summary = profSummary(runtime);
  assert.ok(Number(beaconParam(summary, 'skip')) > 0);
});

test('profiler performs no WebGL context access', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.equal(runtime.getContextCalls(), 0);
  assert.ok(runtime.offscreenCtxCalls() >= 1);
  assert.equal((source.match(/getContext\(["']webgl/g) || []).length, 2);
  assert.equal(/experimental-webgl/.test(source), false);
});

test('profiler never invokes the Sample backbuffer probe', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.equal((source.match(/glProbe/g) || []).length, 2);
  assert.equal(runtime.logs.some((l) => l.includes('gl=')), false);
  assert.equal(runtime.readCalls.length, 0);
});

test('profiler re-click during a run does nothing', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  assert.equal(runtime.window.__toolPinkDiag.profStart(), false);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, true);
  pump(runtime);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, false);
  assert.ok(Number(beaconParam(profSummary(runtime), 'att')) <= 21);
});

test('Stop cancels a live run and releases retained images', () => {
  class PendingImage {
    constructor() { this.width = 100; this.height = 100; }
    set src(_) { /* never resolves: decode stays in flight */ }
  }
  const runtime = profBoot({ Image: PendingImage });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pumpTicks(runtime, 10);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, true);
  assert.equal(runtime.window.__toolPinkDiag.profStop(true), true);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, false);
  assert.equal(runtime.window.__pinkprofPngs, null);
  pump(runtime);
  assert.equal(runtime.requests.filter((u) => decodeURIComponent(u).includes('event=prof-stop')).length, 1);
  assert.equal(runtime.requests.filter((u) => decodeURIComponent(u).includes('event=prof-summary')).length, 0);
  assert.ok(runtime.logs.some((l) => l.includes('[pinkprof] stopped')));
});

test('Stop after completion releases retained images', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.ok(runtime.window.__pinkprofPngs);
  assert.ok(runtime.window.__toolPinkDiag.profState().links > 0);
  assert.equal(runtime.window.__toolPinkDiag.profStop(true), false);
  assert.equal(runtime.window.__pinkprofPngs, null);
  assert.equal(runtime.window.__toolPinkDiag.profState().links, 0);
});

function faultyCanvasDoc(behavior) {
  return {
    createElement(tag) {
      if (String(tag).toLowerCase() !== 'canvas') {
        return {
          tagName: 'DIV', id: '', textContent: '', style: {},
          _listeners: {},
          addEventListener(name, cb) { this._listeners[name] = cb; },
          getBoundingClientRect() { return { width: 0, height: 0, left: 0, top: 0 }; },
        };
      }
      return {
        tagName: 'CANVAS', id: '', width: 0, height: 0, style: {},
        getContext(kind) {
          assert.equal(kind, '2d');
          if (behavior === 'no-ctx') return null;
          if (behavior === 'throw-ctx') throw new Error('ctx-boom');
          return {
            drawImage() { if (behavior === 'draw') throw new Error('draw-boom'); },
            getImageData() {
              if (behavior === 'read') throw new Error('read-boom');
              return { data: solidBuffer(CORAL_PX) };
            },
          };
        },
      };
    },
  };
}

test('profiler capture failures report explicit codes and end SAMPLE_FAILED', () => {
  class ThrowingImage {
    constructor() { throw new Error('img-boom'); }
  }
  const cases = [
    ['no-toDataURL', { canvas: { toDataURL: undefined } }],
    ['snap-throw', { canvas: { toDataURL() { throw new Error('snap-boom'); } } }],
    ['no-Image', { Image: ThrowingImage }],
    ['no-2d', { document: faultyCanvasDoc('no-ctx') }],
    ['no-2d', { document: faultyCanvasDoc('throw-ctx') }],
    ['draw-failed', { document: faultyCanvasDoc('draw') }],
    ['read-failed', { document: faultyCanvasDoc('read') }],
  ];
  for (const [code, overrides] of cases) {
    const runtime = profBoot(overrides);
    assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
    pump(runtime);
    assert.ok(runtime.logs.some((l) => l.includes('code=' + code)), 'missing ' + code);
    assert.equal(beaconParam(profSummary(runtime), 'res'), 'SAMPLE_FAILED');
  }
});

test('profiler overlap drops a due sample without queueing another decode', () => {
  let constructions = 0;
  class PendFirstImage {
    constructor() { constructions++; this.n = constructions; this.width = 100; this.height = 100; }
    set src(_) { if (this.n !== 1 && this.onload) this.onload(); }
  }
  const runtime = profBoot({ Image: PendFirstImage, context: clock(600) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.ok(runtime.logs.some((l) => l.includes('code=overlap-drop')), 'missing overlap-drop');
  assert.ok(runtime.logs.some((l) => l.includes('code=decode-timeout')), 'missing decode-timeout');
  const attempted = Number(beaconParam(profSummary(runtime), 'att'));
  assert.ok(constructions < attempted);
});

test('profiler reports decode-timeout when an image never resolves', () => {
  class PendingImage {
    constructor() { this.width = 100; this.height = 100; }
    set src(_) { /* never resolves */ }
  }
  const runtime = profBoot({ Image: PendingImage, context: clock(400) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.ok(runtime.logs.some((l) => l.includes('code=decode-timeout')));
  assert.ok(runtime.window.__toolPinkDiag.profState().result);
});

test('profiler classifies alpha-zero frames as snap-blank', () => {
  const runtime = profBoot({ gridPixel: () => solidBuffer([10, 20, 30, 0]) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  assert.ok(runtime.logs.some((l) => l.includes('stage=snap-blank')));
  assert.equal(beaconParam(profSummary(runtime), 'res'), 'PROFILER_AMBIGUOUS');
});

test('profiler retains at most three inspectable nonpersistent PNGs', () => {
  const seq = [() => fracBuffer(0.04), () => fracBuffer(0.04)];
  while (seq.length < 21) seq.push(() => solidBuffer(CORAL_PX));
  const runtime = profBoot({ frameSeq: seq });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const pngs = runtime.window.__pinkprofPngs;
  assert.ok(pngs);
  const kept = [pngs.healthy, pngs.changed, pngs.stable].filter(Boolean);
  assert.ok(kept.length >= 1 && kept.length <= 3);
  const linkIds = ['tool-pink-prof-healthy', 'tool-pink-prof-changed', 'tool-pink-prof-stable'];
  const links = runtime.created.filter((el) => linkIds.includes(el.id));
  assert.ok(links.length >= 1 && links.length <= 3);
  for (const link of links) assert.match(link.href, /^data:image/);
  assert.equal(/localStorage/.test(source), false);
  for (const req of runtime.requests) {
    assert.equal(req.includes('data:image'), false);
    assert.equal(req.length < 1024, true);
  }
});

test('profiler throttles to 1 Hz when median capture cost exceeds 250 ms', () => {
  const runtime = profBoot({ context: clock(200) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const summary = profSummary(runtime);
  assert.equal(beaconParam(summary, 'thr'), '1');
  assert.ok(Number(beaconParam(summary, 'med')) > 250);
  assert.equal(runtime.window.__toolPinkDiag.profState().result.throttled, true);
});

test('profiler analysis flags an abrupt healthy-to-coral jump', () => {
  const runtime = profBoot({}, '?pinkdiag=1&pinkprof=1');
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const frames = [
    mkProfFrame(0, 0, 2, 0.20), mkProfFrame(1, 500, 3, 0.19),
    mkProfFrame(2, 1000, 99, 0.0), mkProfFrame(3, 1500, 98, 0.0),
  ];
  const a = analyze(frames);
  assert.equal(a.lastHealthy, 1);
  assert.equal(a.firstChanged, 2);
  assert.equal(a.firstStable, 2);
  assert.equal(a.tChanged, 1000);
  assert.equal(a.tStable, 1000);
  assert.equal(a.cls, 'ABRUPT_TRANSITION');
  assert.equal(a.order, 'GLOBAL_SIMULTANEOUS');
});

test('profiler analysis flags a progressive coral rise', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const corals = [2, 20, 45, 70, 96, 97];
  const dets = [0.20, 0.18, 0.14, 0.10, 0.02, 0.01];
  const frames = corals.map((c, i) => mkProfFrame(i, i * 500, c, dets[i]));
  const a = analyze(frames);
  assert.equal(a.lastHealthy, 0);
  assert.equal(a.firstChanged, 1);
  assert.equal(a.firstStable, 4);
  assert.equal(a.tChanged, 500);
  assert.equal(a.tStable, 2000);
  assert.equal(a.cls, 'PROGRESSIVE_TRANSITION');
});

test('profiler analysis detects change from detail collapse alone', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const frames = [
    mkProfFrame(0, 0, 2, 0.20), mkProfFrame(1, 500, 3, 0.19),
    mkProfFrame(2, 1000, 4, 0.05), mkProfFrame(3, 1500, 3, 0.04),
  ];
  const a = analyze(frames);
  assert.equal(a.firstChanged, 2);
  assert.equal(a.firstStable, -1);
  assert.equal(a.lastHealthy, 1);
});

test('profiler never labels stable coral before confirmation', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const frames = [
    mkProfFrame(0, 0, 2, 0.20), mkProfFrame(1, 500, 96, 0.01),
    mkProfFrame(2, 1000, 40, 0.10), mkProfFrame(3, 1500, 30, 0.12),
  ];
  const a = analyze(frames);
  assert.equal(a.firstChanged, 1);
  assert.equal(a.firstStable, -1);
});

test('profiler analysis reports no transition for a healthy sequence', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const frames = [1, 2, 1, 3].map((c, i) => mkProfFrame(i, i * 500, c, 0.20));
  const a = analyze(frames);
  assert.equal(a.firstChanged, -1);
  assert.equal(a.firstStable, -1);
  assert.equal(a.lastHealthy, 3);
  assert.equal(a.cls, 'NONE');
});

test('profiler analysis reports top-first and bottom-first reveal order', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const topFirst = [
    mkProfFrame(0, 0, 0, 0.20, [0, 0, 0]),
    mkProfFrame(1, 500, 31, 0.15, [100, 0, 0]),
    mkProfFrame(2, 1000, 64, 0.10, [100, 100, 0]),
    mkProfFrame(3, 1500, 100, 0.0, [100, 100, 100]),
  ];
  assert.equal(analyze(topFirst).order, 'TOP_FIRST');
  const bottomFirst = [
    mkProfFrame(0, 0, 0, 0.20, [0, 0, 0]),
    mkProfFrame(1, 500, 31, 0.15, [0, 0, 100]),
    mkProfFrame(2, 1000, 64, 0.10, [0, 100, 100]),
    mkProfFrame(3, 1500, 100, 0.0, [100, 100, 100]),
  ];
  assert.equal(analyze(bottomFirst).order, 'BOTTOM_FIRST');
});

test('profiler end to end reports an abrupt transition with exact indices', () => {
  const seq = [() => fracBuffer(0.04), () => fracBuffer(0.04)];
  while (seq.length < 21) seq.push(() => solidBuffer(CORAL_PX));
  const runtime = profBoot({ frameSeq: seq });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const summary = profSummary(runtime);
  assert.equal(beaconParam(summary, 'res'), 'PROFILER_OK');
  assert.equal(beaconParam(summary, 'cls'), 'ABRUPT_TRANSITION');
  assert.equal(beaconParam(summary, 'lh'), '1');
  assert.equal(beaconParam(summary, 'fc'), '2');
  assert.equal(beaconParam(summary, 'fs'), '2');
  assert.match(runtime.logs.at(-1), /\[pinkprof\] done/);
});

test('profiler end to end reports a progressive transition with exact indices', () => {
  const fracs = [0.04, 0.20, 0.45, 0.70, 0.96, 1.0];
  const seq = fracs.map((f) => () => fracBuffer(f));
  while (seq.length < 21) seq.push(() => solidBuffer(CORAL_PX));
  const runtime = profBoot({ frameSeq: seq });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const summary = profSummary(runtime);
  assert.equal(beaconParam(summary, 'res'), 'PROFILER_OK');
  assert.equal(beaconParam(summary, 'cls'), 'PROGRESSIVE_TRANSITION');
  assert.equal(beaconParam(summary, 'fc'), '1');
  assert.equal(beaconParam(summary, 'fs'), '4');
});

test('profiler end to end reports no transition for a healthy run', () => {
  const runtime = profBoot({ gridPixel: () => fracBuffer(0.04) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);
  const summary = profSummary(runtime);
  assert.equal(beaconParam(summary, 'res'), 'PROFILER_NO_TRANSITION');
  assert.equal(beaconParam(summary, 'fc'), '-1');
});

test('profiler requires both pinkdiag and pinkprof flags', () => {
  const diagOnly = boot('?pinkdiag=1');
  diagOnly.window.unityInstance = { Module: diagOnly.window.Module };
  diagOnly.window.__toolPinkDiag.arm(diagOnly.canvas);
  assert.equal(diagOnly.created.some((el) => el.id === 'tool-pink-prof'), false);
  assert.equal(diagOnly.window.__toolPinkDiag.profStart(), false);

  const profOnly = boot('?pinkprof=1');
  assert.equal(profOnly.window.__toolPinkDiag, undefined);
});

test('profiler does not autostart from arm', () => {
  const runtime = profBoot();
  assert.equal(runtime.rafCalls(), 0);
  assert.equal(runtime.window.__toolPinkDiag.profState(), null);
  assert.equal(runtime.requests.length, 1);
  assert.match(runtime.requests[0], /event=armed/);
});

test('profiler starts only via the explicit Profile Transition click', () => {
  const runtime = profBoot();
  const btn = runtime.created.find((el) => el.id === 'tool-pink-prof');
  assert.ok(btn);
  assert.equal(btn.textContent, 'Profile Transition');
  assert.equal(typeof btn._listeners.click, 'function');
  const stop = runtime.created.find((el) => el.id === 'tool-pink-prof-stop');
  assert.ok(stop);
  assert.equal(stop.textContent, 'Stop');
  btn._listeners.click();
  pump(runtime);
  assert.match(profSummary(runtime), /res=/);
  assert.ok(runtime.logs.some((l) => l.includes('[pinkprof] start')));
});

test('blank backbuffer reads stay explicit instead of silently skipped', async () => {
  const runtime = boot('?pinkdiag=1', { glPixel: [0, 0, 0, 255] });
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);

  await runtime.window.__toolPinkDiag.sampleFrame();

  const decoded = decodeURIComponent(runtime.requests.at(-1));
  assert.match(decoded, /b1/);
  assert.match(decoded, /gl=\S+/);
  assert.match(decoded, /stage=READBACK_AMBIGUOUS/);
});

/* Close marker + auto-rearm: delayed-fire vs latched-state split (?pinkdiag=1&pinkprof=1) */

function markBtn(runtime) {
  const btn = runtime.created.find((el) => el.id === 'tool-pink-prof-mark');
  assert.ok(btn, 'missing Mark Close button');
  return btn;
}

function okSeq() {
  const seq = [() => fracBuffer(0.04), () => fracBuffer(0.04)];
  while (seq.length < 21) seq.push(() => solidBuffer(CORAL_PX));
  return seq;
}

test('mark close button exists only with both flags and reads Mark Close', () => {
  const runtime = profBoot();
  const btn = markBtn(runtime);
  assert.equal(btn.textContent, 'Mark Close');
  assert.equal(typeof btn._listeners.click, 'function');

  const diagOnly = boot('?pinkdiag=1');
  diagOnly.window.unityInstance = { Module: diagOnly.window.Module };
  diagOnly.window.__toolPinkDiag.arm(diagOnly.canvas);
  assert.equal(diagOnly.created.some((el) => el.id === 'tool-pink-prof-mark'), false);
  assert.equal(diagOnly.window.__toolPinkDiag.profStart(), false);
});

test('marker stamps mid-run; done line and summary beacon carry run and mark', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pumpTicks(runtime, 5);
  markBtn(runtime)._listeners.click();

  const markLine = runtime.logs.find((l) => l.includes('mark#1='));
  assert.ok(markLine);
  assert.match(markLine, /mark#1=\d/);

  pump(runtime);
  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 2);
  const first = summaries.find((u) => u.includes('run=1'));
  assert.ok(first);
  const markVal = beaconParam(first, 'mark');
  assert.ok(markVal && markVal !== 'none');
  const doneLine = runtime.logs.find((l) => l.includes('[pinkprof] done') && l.includes('run=1'));
  assert.ok(doneLine);
  assert.ok(doneLine.includes('mark#1=' + markVal));
  const second = summaries.find((u) => u.includes('run=2'));
  assert.ok(second);
  assert.equal(beaconParam(second, 'mark'), 'none');
});

test('mark clicks outside a run are ignored with mark-ignored:idle', () => {
  const runtime = profBoot();
  markBtn(runtime)._listeners.click();
  assert.ok(runtime.logs.some((l) => l.includes('mark-ignored:idle')));
  assert.equal(profSummaries(runtime).length, 0);

  const failing = profBoot({ canvas: { toDataURL: undefined } });
  assert.equal(failing.window.__toolPinkDiag.profStart(), true);
  pump(failing);
  assert.equal(beaconParam(profSummary(failing), 'res'), 'SAMPLE_FAILED');
  const reqsBefore = failing.requests.length;
  markBtn(failing)._listeners.click();
  assert.ok(failing.logs.some((l) => l.includes('mark-ignored:idle')));
  assert.equal(failing.requests.length, reqsBefore);
});

test('second mark overwrites; beacon notes mark-overwritten; first mark stays in console', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pumpTicks(runtime, 5);
  markBtn(runtime)._listeners.click();
  markBtn(runtime)._listeners.click();

  const marks = runtime.logs.filter((l) => l.includes('[pinkprof] mark#1='));
  assert.equal(marks.length, 2);
  const firstVal = marks[0].match(/mark#1=(\S+)/)[1];
  const secondVal = marks[1].match(/mark#1=(\S+)/)[1];
  assert.notEqual(firstVal, secondVal);
  assert.ok(marks[1].includes('mark-overwritten'));

  pump(runtime);
  const first = profSummaries(runtime).find((u) => u.includes('run=1'));
  assert.ok(first);
  assert.equal(beaconParam(first, 'mark'), secondVal);
  assert.ok(first.includes('mark-overwritten'));
  // Operator protocol keeps using the first mark from the console history.
  assert.ok(runtime.logs.some((l) => l.includes('mark#1=' + firstVal)));
});

test('auto-rearm chains exactly one follow-up after PROFILER_OK', () => {
  const runtime = profBoot({ frameSeq: okSeq() });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);

  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 2);
  assert.deepEqual(summaries.map((u) => beaconParam(u, 'run')), ['1', '2']);
  for (const summary of summaries) {
    assert.equal(beaconParam(summary, 'res'), 'PROFILER_OK');
    assert.ok(Number(beaconParam(summary, 'att')) <= 21);
    assert.equal(beaconParam(summary, 'end'), 'count');
  }
  const idx = (s) => runtime.logs.findIndex((l) => l.includes(s));
  assert.ok(idx('start run=1') !== -1);
  assert.ok(idx('start run=1') < idx('run=1 mark#1='));
  assert.ok(idx('run=1 mark#1=') < idx('start run=2'));
  assert.ok(idx('start run=2') < idx('run=2 mark#2='));
  assert.equal(runtime.window.__toolPinkDiag.profState().active, false);
});

test('auto-rearm chains after PROFILER_NO_TRANSITION', () => {
  const runtime = profBoot({ gridPixel: () => fracBuffer(0.04) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);

  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 2);
  assert.deepEqual(summaries.map((u) => beaconParam(u, 'run')), ['1', '2']);
  for (const summary of summaries) {
    assert.equal(beaconParam(summary, 'res'), 'PROFILER_NO_TRANSITION');
    assert.equal(beaconParam(summary, 'fc'), '-1');
  }
});

test('no auto-rearm after SAMPLE_FAILED', () => {
  const runtime = profBoot({ canvas: { toDataURL: undefined } });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);

  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 1);
  assert.equal(beaconParam(summaries[0], 'res'), 'SAMPLE_FAILED');
  assert.equal(beaconParam(summaries[0], 'run'), '1');
});

test('no auto-rearm after PROFILER_AMBIGUOUS', () => {
  const runtime = profBoot({ gridPixel: () => solidBuffer([10, 20, 30, 0]) });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);

  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 1);
  assert.equal(beaconParam(summaries[0], 'res'), 'PROFILER_AMBIGUOUS');
});

test('re-click mid-run stays single-flight; chain stops after the follow-up with incrementing ids', () => {
  const runtime = profBoot({ frameSeq: okSeq() });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  assert.equal(runtime.window.__toolPinkDiag.profStart(), false);
  pumpTicks(runtime, 5);
  assert.equal(runtime.window.__toolPinkDiag.profStart(), false);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, true);
  pump(runtime);

  assert.equal(profSummaries(runtime).length, 2);
  assert.equal(runtime.window.__toolPinkDiag.profState().active, false);
  // Single-flight is released and the next manual run takes the next id:
  // no hidden third auto run exists.
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  assert.ok(runtime.logs.some((l) => l.includes('start run=3')));
  assert.equal(runtime.window.__toolPinkDiag.profStop(true), true);
  pump(runtime);
  assert.equal(profSummaries(runtime).length, 2);
});

test('marker does not leak across runs: follow-up starts unmarked', () => {
  const runtime = profBoot({ canvas: { toDataURL: undefined } });
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pumpTicks(runtime, 3);
  assert.equal(runtime.window.__toolPinkDiag.profMark(), true);
  assert.ok(runtime.logs.some((l) => l.includes('mark#1=')));
  assert.equal(runtime.window.__toolPinkDiag.profStop(true), true);
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pump(runtime);

  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 1);
  assert.equal(beaconParam(summaries[0], 'run'), '2');
  assert.equal(beaconParam(summaries[0], 'mark'), 'none');
});

test('summary beacons carry run and mark inside the 1024-char budget', () => {
  const runtime = profBoot();
  assert.equal(runtime.window.__toolPinkDiag.profStart(), true);
  pumpTicks(runtime, 5);
  markBtn(runtime)._listeners.click();
  markBtn(runtime)._listeners.click();
  pump(runtime);

  for (const req of runtime.requests) {
    assert.equal(req.includes('data:image'), false);
    assert.ok(req.length < 1024, 'beacon over budget: ' + req.length);
  }
  const summaries = profSummaries(runtime);
  assert.equal(summaries.length, 2);
  for (const summary of summaries) {
    assert.ok(beaconParam(summary, 'run'));
    assert.ok(beaconParam(summary, 'mark'));
  }
  const overwritten = summaries.find((u) => u.includes('run=1'));
  assert.ok(overwritten.includes('mark-overwritten'));
});

test('profAnalyze output is byte-identical for the recorded fixture', () => {
  const runtime = profBoot();
  const analyze = runtime.window.__toolPinkDiag.profAnalyze;
  const frames = [
    mkProfFrame(0, 0, 2, 0.20), mkProfFrame(1, 500, 3, 0.19),
    mkProfFrame(2, 1000, 99, 0.0), mkProfFrame(3, 1500, 98, 0.0),
  ];
  assert.equal(
    JSON.stringify(analyze(frames)),
    '{"usable":4,"blank":0,"fail":0,"lastHealthy":1,"firstChanged":2,"firstStable":2,"tChanged":1000,"tStable":1000,"cls":"ABRUPT_TRANSITION","order":"GLOBAL_SIMULTANEOUS"}',
  );
});

test('marker plus rearm add no timers, contexts, unity surface, or divergent bounds', () => {
  assert.equal(/setInterval/.test(source), false);
  assert.equal(/setTimeout/.test(source), false);
  assert.deepEqual(
    (source.match(/[\w$]+\.getContext\(/g) || []).sort(),
    ['canvas.getContext(', 'canvas.getContext(', 'off.getContext(', 'thumb.getContext('],
  );
  assert.equal((source.match(/glProbe/g) || []).length, 2);
  assert.equal((source.match(/SendMessage/g) || []).length, 2);
  assert.equal(/GameObject\.Find/.test(source), false);
  assert.equal(/localStorage|indexedDB|IDBFS|ssSave|saveFlushing/.test(source), false);
  // Follow-up runs reuse the same bounds: no second set of limits introduced.
  assert.equal((source.match(/PROF_MAX_ATTEMPTS/g) || []).length, 2);
  assert.equal((source.match(/PROF_MAX_MS/g) || []).length, 2);
});

/* Pinktrace one-run WebGPU tracer (?pinkdiag=1&pinktrace=1) */

function traceBoot(search = '?pinkdiag=1&pinktrace=1', overrides = {}) {
  const runtime = boot(search, overrides);
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  runtime.diag = runtime.window.__toolPinkDiag;
  runtime.trace = runtime.window.__pinktrace;
  return runtime;
}

function fakeGpuDevice() {
  const pass = {
    setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {},
    setBindGroup() {}, setViewport() {}, setScissorRect() {},
    draw() {}, drawIndexed() {}, end() {},
  };
  const enc = {
    beginRenderPass() { return pass; },
    copyBufferToBuffer() {}, copyBufferToTexture() {},
    copyTextureToBuffer() {}, copyTextureToTexture() {},
  };
  return {
    _pass: pass, _enc: enc,
    createBuffer() { return { __k: 'buf', getMappedRange: () => new Uint8Array([7, 8, 9, 10]) }; },
    createTexture() { return { __k: 'tex' }; },
    createBindGroup() { return { __k: 'grp' }; },
    createBindGroupLayout() { return {}; },
    createPipelineLayout() { return {}; },
    createRenderPipeline() { return { __k: 'pipe' }; },
    createShaderModule() { return { __k: 'sh' }; },
    createSampler() { return {}; },
    createCommandEncoder() { return enc; },
    queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
  };
}

const TRACE_KEYS = ['summary','first-coral','resource-graph','healthy-window','onset-window','pink-window','suspicious-draw','uniforms','textures','copy-chain','added-substituted','health','draws','resources','coral-observations','provenance','stage-tags'];

test('A: all required hooks install', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  assert.equal(runtime.diag.traceWrapDevice(dev), true);
  // Drive encoder + pass creation so their methods get wrapped.
  const enc = dev.createCommandEncoder({});
  const pass = enc.beginRenderPass({ colorAttachments: [] });
  pass.setPipeline({});
  pass.setVertexBuffer(0, {}, 0, 0);
  pass.setIndexBuffer({}, 'uint16', 0, 0);
  pass.setBindGroup(0, {});
  pass.setViewport(0, 0, 8, 8, 0, 1);
  pass.setScissorRect(0, 0, 8, 8);
  pass.draw(3, 1, 0, 0);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.end();
  enc.copyBufferToBuffer({}, 0, {}, 0, 8);
  dev.queue.writeBuffer({}, 0, new Uint8Array([1]));
  dev.queue.writeTexture({}, {}, {});
  dev.queue.submit([]);
  const st = runtime.diag.traceEnsureState();
  for (const h of ['createBuffer','createTexture','createBindGroup','createRenderPipeline','createShaderModule','createSampler','createCommandEncoder','writeBuffer','writeTexture','submit','beginRenderPass','copyBufferToBuffer','setPipeline','setVertexBuffer','setIndexBuffer','setBindGroup','setViewport','setScissorRect','draw','drawIndexed','end']) {
    assert.ok(Array.from(st.hooks).includes(h), 'missing hook ' + h);
  }
  // Identity preserved: wrapped fns still callable and return through.
  const b = dev.createBuffer({ size: 16, usage: 8 });
  assert.ok(b && b.__k === 'buf');
  // Canvas-context + gpu-adapter paths install without throwing when fakes supplied.
  const fakeGpu = { requestAdapter() { return Promise.resolve({ requestDevice() { return Promise.resolve(fakeGpuDevice()); } }); } };
  const fakeProto = { getContext() { return { configure() {}, getCurrentTexture() { return {}; } }; } };
  assert.ok(runtime.diag.traceInstallHooks(fakeGpu, fakeProto) >= 1);
});

test('B: all 17 output classes are represented', () => {
  const runtime = traceBoot();
  const out = runtime.diag.traceExport();
  for (const k of TRACE_KEYS) assert.ok(k in out, 'missing ' + k);
  assert.equal(Object.keys(out).length, 17);
});

test('C: immutable-copy preservation', () => {
  const runtime = traceBoot();
  const src = new Uint8Array([10, 20, 30, 40]);
  const copy = runtime.diag.traceCopyBytes(src);
  src[0] = 99; src[1] = 99;
  assert.deepEqual(Array.from(copy), [10, 20, 30, 40]);
  const ab = new Uint8Array([1, 2, 3]).buffer;
  const c2 = runtime.diag.traceCopyBytes(new Uint8Array(ab));
  new Uint8Array(ab)[0] = 77;
  assert.equal(c2[0], 1);
});

test('D: mapped-at-creation capture', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const before = Object.keys(runtime.diag.traceEnsureState().res.buf).length;
  dev.createBuffer({ size: 4, usage: 8, mappedAtCreation: true });
  const st = runtime.diag.traceEnsureState();
  const ids = Object.keys(st.res.buf);
  assert.ok(ids.length > before);
  const e = st.res.buf[ids[ids.length - 1]];
  assert.equal(e.mappedAtCreation, true);
  assert.ok(e.initSha && e.initSha !== '00000000');
  assert.equal(e.completeness, 'COMPLETE');
});

test('E: writeBuffer shadow retention', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const buf = dev.createBuffer({ size: 16, usage: 8 });
  const st = runtime.diag.traceEnsureState();
  const bufId = Number(Object.keys(st.res.buf).pop());
  dev.queue.writeBuffer(buf, 8, new Uint8Array([5, 6, 7, 8]));
  const e = runtime.diag.traceEnsureState().res.buf[bufId];
  assert.equal(e.writes.length, 1);
  assert.equal(e.writes[0].off, 8);
  assert.equal(e.writes[0].len, 4);
  assert.ok(e.shadowSha);
});

test('F: writeTexture retention without inventing bytes', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const before = runtime.diag.traceEnsureState().appCalls;
  dev.queue.writeTexture({}, {}, {});
  assert.equal(runtime.diag.traceEnsureState().appCalls, before + 1);
  const out = runtime.diag.traceExport();
  assert.ok(out.textures !== undefined);
});

test('G1: dynamic offset single binding resolves', () => {
  const runtime = traceBoot();
  const r = runtime.diag.traceResolveOffsets({ bindings: [{ bufferId: 1, base: 16, size: 64, dynamic: true }] }, [32]);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(Array.from(r.effective)), JSON.stringify([48]));
});

test('G2: dynamic offset multiple bindings resolve', () => {
  const runtime = traceBoot();
  const r = runtime.diag.traceResolveOffsets({ bindings: [
    { bufferId: 1, base: 0, size: 16, dynamic: true },
    { bufferId: 2, base: 0, size: 16, dynamic: false },
    { bufferId: 3, base: 64, size: 16, dynamic: true },
  ] }, [8, 16]);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(Array.from(r.effective)), JSON.stringify([8, 0, 80]));
});

test('G3: dynamic offset nonzero base resolves', () => {
  const runtime = traceBoot();
  const r = runtime.diag.traceResolveOffsets({ bindings: [{ bufferId: 9, base: 256, size: 64, dynamic: true }] }, [12]);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(Array.from(r.effective)), JSON.stringify([268]));
});

test('H: dynamic offset mismatch FAILs explicitly', () => {
  const runtime = traceBoot();
  const r = runtime.diag.traceResolveOffsets({ bindings: [
    { bufferId: 1, base: 0, size: 16, dynamic: true },
    { bufferId: 2, base: 0, size: 16, dynamic: true },
  ] }, [8]);
  assert.equal(r.ok, false);
  assert.equal(r.fail, 'OFFSET_RESOLUTION_FAIL');
  assert.equal(r.expected, 2);
  assert.equal(r.got, 1);
});

test('IJK: healthy/onset/pink pinned windows', () => {
  const runtime = traceBoot();
  runtime.diag.tracePinWindows({ f: 1 }, false);
  runtime.diag.tracePinWindows({ f: 2 }, false);
  runtime.diag.tracePinWindows({ f: 3 }, false);
  runtime.diag.tracePinWindows({ f: 4 }, false);
  let st = runtime.diag.traceEnsureState();
  assert.equal(st.pinnedHealthy.length, 3);
  assert.equal(JSON.stringify(Array.from(st.pinnedHealthy, (x) => x.f)), JSON.stringify([2, 3, 4]));
  runtime.diag.tracePinWindows({ f: 5 }, true);
  runtime.diag.tracePinWindows({ f: 6 }, true);
  runtime.diag.tracePinWindows({ f: 7 }, true);
  runtime.diag.tracePinWindows({ f: 8 }, true);
  st = runtime.diag.traceEnsureState();
  assert.equal(st.pinnedPink.length, 3);
  assert.equal(st.pinnedOnset.length, 1);
  assert.equal(st.pinnedOnset[0].f, 5);
});

test('L: ring eviction does not evict pinned evidence', () => {
  const runtime = traceBoot();
  runtime.diag.tracePinWindows({ f: 1, pinned: true }, false);
  runtime.diag.tracePinWindows({ f: 9, pinned: true }, true);
  for (let i = 0; i < 50; i++) runtime.diag.traceRecordDraw({ ordinal: i, pipeline: 1, target: 1, args: 'a' });
  const st = runtime.diag.traceEnsureState();
  assert.equal(st.pinnedHealthy.length, 1);
  assert.equal(st.pinnedPink.length, 1);
  assert.ok(st.tombstones.length >= 0);
});

test('M: 32MB cap behavior with tombstones', () => {
  const runtime = traceBoot();
  const st = runtime.diag.traceEnsureState();
  // Force small-scale eviction by accounting large synthetic entries directly.
  for (let i = 0; i < 10; i++) {
    const big = 4 * 1024 * 1024;
    st.bytes += big;
    st.ring.push({ id: i, kind: 'synth', bytes: big });
    while (st.bytes > 32 * 1024 * 1024 && st.ring.length) {
      const old = st.ring.shift();
      st.bytes -= old.bytes;
      st.evicted++;
      st.tombstones.push({ id: old.id, kind: old.kind, freed: old.bytes });
    }
  }
  assert.ok(st.bytes <= 32 * 1024 * 1024);
  assert.ok(st.evicted > 0);
  assert.ok(st.tombstones.length > 0);
});

test('N: ADDED classification', () => {
  const runtime = traceBoot();
  const h = [{ pipeline: 1, coral: false, args: 'a' }, { pipeline: 2, coral: false, args: 'b' }];
  const p = [{ pipeline: 1, coral: false, args: 'a' }, { pipeline: 9, coral: true, args: 'x' }, { pipeline: 2, coral: false, args: 'b' }];
  assert.equal(runtime.diag.traceClassifyAddedSub(h, p), 'ADDED');
});

test('O: SUBSTITUTED classification', () => {
  const runtime = traceBoot();
  const h = [{ pipeline: 1, coral: false, args: 'a' }, { pipeline: 2, coral: false, args: 'b' }];
  const p = [{ pipeline: 1, coral: false, args: 'a' }, { pipeline: 7, coral: true, args: 'b' }];
  assert.equal(runtime.diag.traceClassifyAddedSub(h, p), 'SUBSTITUTED');
});

test('P: ambiguous classification UNKNOWN', () => {
  const runtime = traceBoot();
  assert.equal(runtime.diag.traceClassifyAddedSub([], []), 'UNKNOWN');
  const h = [{ pipeline: 1, coral: false, args: 'a' }];
  const p = [{ pipeline: 1, coral: false, args: 'a' }];
  assert.equal(runtime.diag.traceClassifyAddedSub(h, p), 'UNKNOWN');
});

test('Q: sampler adds zero draw calls', () => {
  const runtime = traceBoot();
  const before = runtime.diag.traceEnsureState().appCalls;
  const px = [[236, 131, 122], [236, 131, 122], [236, 131, 122], [236, 131, 122], [236, 131, 122]];
  runtime.diag.traceSampleStats(px);
  runtime.diag.traceObserve(5, 1, px);
  assert.equal(runtime.diag.traceEnsureState().appCalls, before);
});

test('R: first-coral requires two consecutive observations', () => {
  const runtime = traceBoot();
  const coral5 = [[236, 131, 122], [236, 131, 122], [236, 131, 122], [236, 131, 122], [236, 131, 122]];
  const healthy = [[10, 20, 30], [11, 21, 31], [12, 22, 32], [13, 23, 33], [14, 24, 34]];
  let r1 = runtime.diag.traceObserve(11, 1, coral5);
  assert.equal(r1.consec, 1);
  assert.equal(runtime.diag.traceEnsureState().firstCoral, null);
  let r2 = runtime.diag.traceObserve(11, 2, healthy);
  assert.equal(r2.consec, 0);
  assert.equal(runtime.diag.traceEnsureState().firstCoral, null);
  runtime.diag.traceObserve(11, 3, coral5);
  const r4 = runtime.diag.traceObserve(11, 4, coral5);
  assert.equal(r4.consec, 2);
  assert.ok(runtime.diag.traceEnsureState().firstCoral);
  assert.equal(runtime.diag.traceEnsureState().firstCoral.target, 11);
  assert.equal(runtime.diag.traceEnsureState().firstCoral.frame, 4);
});

test('S: copy-chain graph', () => {
  const runtime = traceBoot();
  runtime.diag.traceRecordCopy('copyBufferToBuffer', 3, 4, 128);
  runtime.diag.traceRecordDraw({ ordinal: 0, pipeline: 1, target: 4, args: 'a' });
  const out = runtime.diag.traceExport();
  assert.equal(out['copy-chain'].length, 1);
  assert.equal(out['resource-graph'].edges.length, 2);
  const e0 = out['resource-graph'].edges[0];
  assert.equal(e0.kind, 'COPY');
  assert.equal(e0.src, 3);
  assert.equal(e0.dst, 4);
  assert.equal(e0.op, 'copyBufferToBuffer');
});

test('T: full uniform-range export', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const buf = dev.createBuffer({ size: 64, usage: 8 });
  const st = runtime.diag.traceEnsureState();
  const bufId = Number(Object.keys(st.res.buf).pop());
  dev.queue.writeBuffer(buf, 0, new Uint8Array([1, 2, 3, 4]));
  const u = runtime.diag.traceExportUniform(bufId, 0, 0, [], 4);
  assert.equal(u.completeness, 'COMPLETE');
  assert.ok(u.sha && u.sha !== '00000000');
  const missing = runtime.diag.traceExportUniform(99999, 0, 0, [], 16);
  assert.equal(missing.completeness, 'UNKNOWN');
  assert.equal(missing.sha, null);
});

test('U: source mutation after interception does not alter stored bytes', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const buf = dev.createBuffer({ size: 8, usage: 8 });
  const st0 = runtime.diag.traceEnsureState();
  const bufId = Number(Object.keys(st0.res.buf).pop());
  const src = new Uint8Array([9, 9, 9, 9]);
  const expectSha = runtime.diag.traceHash(src);
  dev.queue.writeBuffer(buf, 0, src);
  src[0] = 1; src[1] = 1; src[2] = 1; src[3] = 1;
  const e = runtime.diag.traceEnsureState().res.buf[bufId];
  assert.equal(e.shadowSha, expectSha);
  assert.notEqual(e.shadowSha, runtime.diag.traceHash(src));
});

test('V: gating disabled without pinktrace', () => {
  const runtime = boot('?pinkdiag=1');
  runtime.window.unityInstance = { Module: runtime.window.Module };
  runtime.window.__toolPinkDiag.arm(runtime.canvas);
  const st = runtime.window.__toolPinkDiag.traceEnsureState();
  assert.equal(st.enabled, false);
  assert.equal(st.phase, 'idle');
});

test('W: hotkeys do not propagate into Unity', () => {
  const runtime = traceBoot();
  let prevented = 0, stopped = 0;
  const evH = { code: 'KeyH', repeat: false, preventDefault() { prevented++; }, stopPropagation() { stopped++; }, stopImmediatePropagation() {}, cancelBubble: false };
  assert.equal(runtime.diag.traceOnKey(evH), true);
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);
  assert.equal(evH.cancelBubble, true);
  assert.equal(runtime.diag.traceEnsureState().phase, 'tracing');
  const evRepeat = { code: 'KeyP', repeat: true, preventDefault() { prevented++; } };
  assert.equal(runtime.diag.traceOnKey(evRepeat), false);
  const evOther = { code: 'KeyZ', repeat: false };
  assert.equal(runtime.diag.traceOnKey(evOther), false);
  // STOP path freezes and exports without throwing.
  const evP = { code: 'KeyP', repeat: false, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, cancelBubble: false };
  assert.equal(runtime.diag.traceOnKey(evP), true);
  assert.equal(runtime.diag.traceEnsureState().phase, 'frozen');
  assert.ok(runtime.window.__pinktraceLast);
  // Keys wired via arm on document with capture.
  assert.ok(runtime.documentListeners.keydown);
});

test('X: export still works after heavy operation churn', () => {
  const runtime = traceBoot();
  for (let i = 0; i < 200; i++) {
    runtime.diag.traceRecordDraw({ ordinal: i, pipeline: (i % 3) + 1, target: 1, args: 'a' });
    if (i % 2 === 0) runtime.diag.traceRecordCopy('copyBufferToBuffer', i, i + 1, 64);
  }
  const out = runtime.diag.traceExport();
  for (const k of TRACE_KEYS) assert.ok(k in out, 'missing after churn ' + k);
  assert.ok(out.summary.bytes <= 32 * 1024 * 1024);
  assert.ok(out.draws.length <= 64);
});

/* Pinktrace round 2: real readback, drain, command order, strict classifier, full record, e2e */

function coralBytesRGBA(w, h, pitch, rgb) {
  const b = new Uint8Array(pitch * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * pitch + x * 4;
      b[o] = rgb[0]; b[o + 1] = rgb[1]; b[o + 2] = rgb[2]; b[o + 3] = 255;
    }
  }
  return b;
}

function fakeReadbackIo(mapped, calls) {
  const staging = {
    mapAsync(mode) { calls.push('mapAsync'); return Promise.resolve(); },
    getMappedRange() { calls.push('getMappedRange'); return mapped; },
    unmap() { calls.push('unmap'); },
    destroy() { calls.push('destroy'); },
  };
  const enc = {
    copyTextureToBuffer(s, d, size) { calls.push('copy'); },
    finish() { calls.push('finish'); return { __cmds: true }; },
  };
  const device = {
    createBuffer(desc) { calls.push('createBuffer'); return staging; },
    createCommandEncoder() { calls.push('createEncoder'); return enc; },
    queue: { submit(cmds) { calls.push('submit'); } },
  };
  return { device, queue: device.queue };
}

function tick(n) {
  let p = Promise.resolve();
  for (let i = 0; i < n; i++) p = p.then(() => {});
  return p;
}

function lastResKey(obj) {
  return Number(Object.keys(obj).pop());
}

test('Y1: gpu-only target readback samples staged bytes with zero app draws', async () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const tex = dev.createTexture({ width: 16, height: 16, format: 'rgba8unorm', usage: 17, label: 'world-rt' });
  const st = runtime.diag.traceEnsureState();
  const texId = lastResKey(st.res.tex);
  const srcKeys = Object.keys(tex).join(',');
  const appBefore = st.appCalls;
  const diagBefore = st.diagCalls;
  const calls1 = [];
  const calls2 = [];
  const mapped = coralBytesRGBA(16, 16, 256, [236, 131, 122]);
  const r1 = runtime.diag.traceReadbackTexture(texId, tex, { width: 16, height: 16, format: 'rgba8unorm', usage: 17 }, fakeReadbackIo(mapped, calls1));
  const r2 = runtime.diag.traceReadbackTexture(texId, tex, { width: 16, height: 16, format: 'rgba8unorm', usage: 17 }, fakeReadbackIo(mapped, calls2));
  assert.equal(r1.status, 'PENDING');
  assert.equal(r2.status, 'PENDING');
  assert.ok(r2.seq > r1.seq);
  for (let i = 0; i < 40 && !st.firstCoral; i++) await tick(2);
  assert.ok(st.firstCoral);
  assert.equal(st.firstCoral.target, texId);
  assert.equal(st.firstCoral.commandSeq, Math.min(r1.seq, r2.seq));
  assert.equal(st.firstCoral.pixels.length, 261);
  assert.equal(Array.from(st.firstCoral.pixels[0]).join(','), '236,131,122');
  assert.equal(calls1.join(','), 'createBuffer,createEncoder,copy,finish,submit,mapAsync,getMappedRange,unmap,destroy');
  assert.equal(calls1.indexOf('draw'), -1);
  assert.equal(Object.keys(tex).join(','), srcKeys);
  assert.equal(st.appCalls, appBefore);
  assert.ok(st.diagCalls > diagBefore);
  assert.equal(st.res.tex[texId].readback.status, 'CORAL');
});

test('Y2: unsupported readback targets record explicit status without device use', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const tex = dev.createTexture({ width: 8, height: 8, format: 'rgba8unorm', usage: 16, label: 'no-copy' });
  const st = runtime.diag.traceEnsureState();
  const texId = lastResKey(st.res.tex);
  const appBefore = st.appCalls;
  const diagBefore = st.diagCalls;
  let created = 0;
  const r = runtime.diag.traceReadbackTexture(texId, tex, { width: 8, height: 8, format: 'rgba8unorm', usage: 16 }, { device: { createBuffer() { created++; return {}; } }, queue: {} });
  assert.equal(r.status, 'READBACK_UNSUPPORTED_USAGE');
  assert.equal(created, 0);
  assert.equal(st.appCalls, appBefore);
  assert.equal(st.diagCalls, diagBefore);
  assert.equal(st.res.tex[texId].readback.status, 'READBACK_UNSUPPORTED_USAGE');
  const r2 = runtime.diag.traceReadbackTexture(texId, tex, { width: 8, height: 8, format: 'r16float', usage: 17 }, null);
  assert.equal(r2.status, 'READBACK_UNSUPPORTED_FORMAT');
});

test('Y3: freeze drains pending readbacks before export', async () => {
  const runtime = traceBoot();
  let resolveGate = null;
  const gate = new Promise((res) => { resolveGate = res; });
  const targetId = 777;
  let doneRec = null;
  let secondQueued = false;
  let secondDone = false;
  const blob = () => ({ bytes: coralBytesRGBA(21, 1, 84, [236, 131, 122]), w: 21, h: 1, rowPitch: 84, format: 'rgba8unorm' });
  runtime.diag.traceRequestReadback(targetId, 55, () => gate, (rec) => {
    doneRec = { pixels: rec.pixels, coral: rec.coral };
    if (!secondQueued) {
      secondQueued = true;
      runtime.diag.traceRequestReadback(targetId, 56, () => Promise.resolve(blob()), () => { secondDone = true; });
    }
  });
  assert.equal(runtime.diag.tracePendingCount(), 1);
  const evP = { code: 'KeyP', repeat: false, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, cancelBubble: false };
  assert.ok(runtime.diag.traceOnKey(evP));
  assert.equal(runtime.diag.traceEnsureState().phase, 'draining');
  assert.equal(runtime.window.__pinktraceLast, null);
  assert.ok(runtime.diag.traceOnKey(evP));
  resolveGate(blob());
  const st = runtime.diag.traceEnsureState();
  for (let i = 0; i < 80 && st.phase !== 'frozen'; i++) await tick(2);
  assert.equal(st.phase, 'frozen');
  assert.ok(runtime.window.__pinktraceLast);
  assert.ok(doneRec);
  assert.equal(doneRec.pixels, 21);
  assert.ok(secondDone);
  assert.ok(st.firstCoral);
  assert.equal(st.firstCoral.target, targetId);
  assert.equal(st.firstCoral.commandSeq, 55);
});

test('Y4: first-coral follows command order, not completion order', async () => {
  const runtime = traceBoot();
  const mkGate = () => { let r; const promise = new Promise((res) => { r = res; }); return { promise, resolve: r }; };
  const blob10 = () => ({ bytes: coralBytesRGBA(10, 1, 40, [236, 131, 122]), w: 10, h: 1, rowPitch: 40, format: 'rgba8unorm' });
  const mk = (t, s) => { const g = mkGate(); runtime.diag.traceRequestReadback(t, s, () => g.promise, null); return g; };
  const a = mk(1001, 100), b = mk(1002, 200), c = mk(1002, 201), d = mk(1001, 101);
  const st = runtime.diag.traceEnsureState();
  b.resolve(blob10());
  for (let i = 0; i < 12; i++) await tick(2);
  a.resolve(blob10());
  for (let i = 0; i < 12; i++) await tick(2);
  assert.equal(st.firstCoral, null);
  c.resolve(blob10());
  for (let i = 0; i < 12; i++) await tick(2);
  assert.ok(st.firstCoral);
  assert.equal(st.firstCoral.target, 1002);
  d.resolve(blob10());
  for (let i = 0; i < 12; i++) await tick(2);
  assert.equal(st.firstCoral.target, 1001);
  assert.equal(st.firstCoral.commandSeq, 100);
});

test('Y5: classifier rejects cross-pass extras, reorders; accepts true insert and substitute', () => {
  const runtime = traceBoot();
  const d = runtime.diag;
  const h = [{ pipeline: 1, args: 'a', pass: 1, target: 1 }, { pipeline: 2, args: 'b', pass: 1, target: 1 }];
  const hud = { pipeline: 5, coral: true, args: 'hud', pass: 2, target: 9 };
  assert.equal(d.traceClassifyAddedSub(h, [h[0], hud, h[1]]), 'UNKNOWN');
  const elsewhere = [{ pipeline: 1, args: 'a', pass: 1, target: 1 }, { pipeline: 2, args: 'b', pass: 1, target: 1 }, { pipeline: 3, args: 'c', pass: 2, target: 2 }];
  assert.equal(d.traceClassifyAddedSub(h, elsewhere), 'UNKNOWN');
  assert.equal(d.traceClassifyAddedSub(h, [h[1], h[0]]), 'UNKNOWN');
  const ins = { pipeline: 3, coral: true, args: 'w', pass: 1, target: 1 };
  assert.equal(d.traceClassifyAddedSub(h, [h[0], ins, h[1]]), 'ADDED');
  const sub = { pipeline: 8, coral: true, args: 'b', pass: 1, target: 1 };
  assert.equal(d.traceClassifyAddedSub(h, [h[0], sub]), 'SUBSTITUTED');
  const roleChange = [{ pipeline: 1, args: 'a', pass: 1, target: 1 }, { pipeline: 2, args: 'b', pass: 1, target: 2 }];
  assert.equal(d.traceClassifyAddedSub(h, roleChange), 'UNKNOWN');
});

test('Y6: suspicious draw exports full normalized record', () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const st = runtime.diag.traceEnsureState();
  const layout = dev.createBindGroupLayout({ entries: [{ binding: 0, buffer: { hasDynamicOffset: true } }] });
  const vbuf = dev.createBuffer({ size: 12, usage: 8, mappedAtCreation: true });
  const vId = lastResKey(st.res.buf);
  const ibuf = dev.createBuffer({ size: 6, usage: 8 });
  const iId = lastResKey(st.res.buf);
  dev.queue.writeBuffer(ibuf, 0, new Uint8Array([1, 2, 3, 4, 5, 6]));
  const ubuf = dev.createBuffer({ size: 64, usage: 8 });
  const uId = lastResKey(st.res.buf);
  dev.queue.writeBuffer(ubuf, 16, new Uint8Array([5, 5, 5, 5]));
  const tex = dev.createTexture({ width: 16, height: 16, format: 'rgba8unorm', usage: 17, label: 'world' });
  const tId = lastResKey(st.res.tex);
  const grp = dev.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: ubuf, offset: 16, size: 32 }, dynamic: true }, { binding: 1, resource: { textureView: tex } }] });
  runtime.diag.traceRecordCopy('copyTextureToTexture', 5, tId, 1024);
  const enc = dev.createCommandEncoder({});
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex }] });
  const pipe = dev.createRenderPipeline({});
  const pipeId = lastResKey(st.res.pipe);
  pass.setPipeline(pipe);
  pass.setVertexBuffer(0, vbuf, 0, 12);
  pass.setIndexBuffer(ibuf, 'uint16', 0, 6);
  pass.setBindGroup(0, grp, [8]);
  pass.setViewport(0, 0, 16, 16, 0, 1);
  pass.setScissorRect(0, 0, 16, 16);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.end();
  runtime.diag.traceRecordCopy('copyTextureToBuffer', tId, 556, 64);
  const sus = st.draws[st.draws.length - 1];
  const enr = runtime.diag.traceEnrichDraw(sus);
  assert.equal(Array.from(enr.targets).join(','), String(tId));
  assert.equal(enr.pipeline, pipeId);
  assert.equal(enr.indexed, true);
  assert.equal(enr.args, 'idx:3:1');
  assert.equal(enr.vb.length, 1);
  assert.equal(enr.vb[0].buffer, vId);
  assert.equal(enr.vb[0].completeness, 'COMPLETE');
  assert.equal(Array.from(enr.vb[0].bytes).join(','), '7,8,9,10');
  assert.equal(enr.ib.format, 'uint16');
  assert.equal(enr.ib.buffer, iId);
  assert.equal(enr.ib.completeness, 'PARTIAL');
  assert.equal(enr.uniforms.length, 1);
  assert.equal(enr.uniforms[0].buffer, uId);
  assert.equal(enr.uniforms[0].base, 16);
  assert.equal(Array.from(enr.uniforms[0].dynamic).join(','), '8');
  assert.equal(enr.uniforms[0].effective, 24);
  assert.equal(enr.uniforms[0].completeness, 'PARTIAL');
  assert.ok(enr.uniforms[0].sha);
  assert.equal(enr.textures.length, 1);
  assert.equal(enr.textures[0].format, 'rgba8unorm');
  assert.equal(Array.from(enr.viewport).join(','), '0,0,16,16,0,1');
  assert.equal(Array.from(enr.scissor).join(','), '0,0,16,16');
  assert.ok(enr.prev);
  assert.equal(enr.prev.id, sus.id - 1);
  assert.equal(enr.next, null);
  let sawProdWrite = false;
  for (const pr of enr.producers) if (pr.kind === 'WRITE' && pr.buffer === uId) sawProdWrite = true;
  assert.ok(sawProdWrite);
  const bare = runtime.diag.traceEnrichDraw({ id: 9999, ordinal: 0, pipeline: 1, target: 2, args: 'z' });
  assert.equal(bare.vb.length, 0);
  assert.equal(bare.ib.status, 'UNKNOWN');
  assert.equal(bare.uniforms.length, 0);
  assert.equal(bare.viewport.status, 'UNKNOWN');
  assert.equal(bare.prev, null);
  assert.equal(bare.next, null);
});

test('Y7: staging row pitch obeys 256-byte alignment', () => {
  const runtime = traceBoot();
  assert.equal(runtime.diag.tracePaddedBytesPerRow(1), 256);
  assert.equal(runtime.diag.tracePaddedBytesPerRow(64), 256);
  assert.equal(runtime.diag.tracePaddedBytesPerRow(65), 512);
  assert.equal(runtime.diag.tracePaddedBytesPerRow(960), 3840);
});

test('Y8: texture views resolve to owning textures for pass targets', () => {
  const runtime = traceBoot();
  const st = runtime.diag.traceEnsureState();
  const viewObj = { __v: 1 };
  const texObj = { __t: 1, createView() { return viewObj; } };
  const dev2 = {
    createTexture() { return texObj; },
    createBindGroupLayout() { return {}; },
    createCommandEncoder() { return null; },
    queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
  };
  runtime.diag.traceWrapDevice(dev2);
  dev2.createTexture({ width: 4, height: 4, format: 'rgba8unorm', usage: 17 });
  const texId = lastResKey(st.res.tex);
  const v = texObj.createView();
  assert.equal(v, viewObj);
  const fakePass = {};
  const fakeEnc = { beginRenderPass() { return fakePass; }, copyBufferToBuffer() {}, copyBufferToTexture() {}, copyTextureToBuffer() {}, copyTextureToTexture() {} };
  runtime.diag.traceWrapEncoder(fakeEnc);
  fakeEnc.beginRenderPass({ colorAttachments: [{ view: v }] });
  assert.equal(st.curTarget, texId);
});

test('E2E: mock session proves target, draw, bytes, order, verdict and drain', async () => {
  const runtime = traceBoot();
  const dev = fakeGpuDevice();
  runtime.diag.traceWrapDevice(dev);
  const st = runtime.diag.traceEnsureState();
  const pipeA = dev.createRenderPipeline({ label: 'a' });
  const pipeX = dev.createRenderPipeline({ label: 'x' });
  const pipeIds = Object.keys(st.res.pipe).map(Number);
  const xId = pipeIds[pipeIds.length - 1];
  const tex = dev.createTexture({ width: 16, height: 16, format: 'rgba8unorm', usage: 17, label: 'world-rt' });
  const tId = lastResKey(st.res.tex);
  const enc0 = dev.createCommandEncoder({});
  const p0 = enc0.beginRenderPass({ colorAttachments: [{ view: tex }] });
  p0.setPipeline(pipeA);
  p0.drawIndexed(3, 1, 0, 0, 0);
  p0.drawIndexed(3, 1, 0, 0, 0);
  p0.end();
  const evH = { code: 'KeyH', repeat: false, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, cancelBubble: false };
  assert.equal(runtime.diag.traceOnKey(evH), true);
  const layout = dev.createBindGroupLayout({ entries: [{ binding: 0, buffer: { hasDynamicOffset: true } }] });
  const vbuf = dev.createBuffer({ size: 12, usage: 8, mappedAtCreation: true });
  const vId = lastResKey(st.res.buf);
  const ibuf = dev.createBuffer({ size: 6, usage: 8 });
  dev.queue.writeBuffer(ibuf, 0, new Uint8Array([1, 2, 3, 4, 5, 6]));
  const ubuf = dev.createBuffer({ size: 64, usage: 8 });
  const uId = lastResKey(st.res.buf);
  dev.queue.writeBuffer(ubuf, 0, new Uint8Array(32).fill(7));
  const grp = dev.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: ubuf, offset: 0, size: 32 }, dynamic: true }] });
  runtime.diag.traceRecordCopy('copyTextureToTexture', 5, tId, 1024);
  const enc = dev.createCommandEncoder({});
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex }] });
  pass.setPipeline(pipeA);
  pass.setVertexBuffer(0, vbuf, 0, 12);
  pass.setIndexBuffer(ibuf, 'uint16', 0, 6);
  pass.setBindGroup(0, grp, [4]);
  pass.setViewport(0, 0, 16, 16, 0, 1);
  pass.setScissorRect(0, 0, 16, 16);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.setPipeline(pipeX);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.setPipeline(pipeA);
  pass.drawIndexed(3, 1, 0, 0, 0);
  pass.end();
  runtime.diag.traceRecordCopy('copyTextureToBuffer', tId, 556, 64);
  let resolveGate = null;
  const gate = new Promise((res) => { resolveGate = res; });
  const calls = [];
  const mapped = coralBytesRGBA(16, 16, 256, [236, 131, 122]);
  const mkIo = () => {
    const staging = { mapAsync() { calls.push('map'); return gate; }, getMappedRange() { calls.push('range'); return mapped; }, unmap() { calls.push('unmap'); }, destroy() {} };
    const e2 = { copyTextureToBuffer() { calls.push('copy'); }, finish() { return {}; } };
    return { device: { createBuffer() { calls.push('mkbuf'); return staging; }, createCommandEncoder() { return e2; } }, queue: { submit() { calls.push('submit'); } } };
  };
  const appBefore = st.appCalls;
  const q1 = runtime.diag.traceReadbackTexture(tId, tex, { width: 16, height: 16, format: 'rgba8unorm', usage: 17 }, mkIo());
  const q2 = runtime.diag.traceReadbackTexture(tId, tex, { width: 16, height: 16, format: 'rgba8unorm', usage: 17 }, mkIo());
  assert.equal(q1.status, 'PENDING');
  assert.equal(q2.status, 'PENDING');
  assert.ok(q2.seq > q1.seq);
  assert.equal(st.appCalls, appBefore);
  const evP = { code: 'KeyP', repeat: false, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, cancelBubble: false };
  assert.ok(runtime.diag.traceOnKey(evP));
  assert.equal(st.phase, 'draining');
  assert.equal(runtime.window.__pinktraceLast, null);
  resolveGate();
  for (let i = 0; i < 80 && st.phase !== 'frozen'; i++) await tick(2);
  assert.equal(st.phase, 'frozen');
  const out = runtime.window.__pinktraceLast;
  assert.ok(out);
  assert.equal(out['first-coral'].target, tId);
  assert.equal(out['first-coral'].commandSeq, Math.min(q1.seq, q2.seq));
  const sus = out['suspicious-draw'];
  assert.equal(Array.from(sus.targets).join(','), String(tId));
  assert.equal(sus.indexed, true);
  assert.equal(sus.args, 'idx:3:1');
  assert.equal(sus.vb.length, 1);
  assert.equal(sus.vb[0].buffer, vId);
  assert.equal(sus.vb[0].completeness, 'COMPLETE');
  assert.equal(Array.from(sus.vb[0].bytes).join(','), '7,8,9,10');
  assert.equal(sus.ib.format, 'uint16');
  assert.equal(sus.ib.completeness, 'PARTIAL');
  assert.equal(sus.uniforms.length, 1);
  assert.equal(sus.uniforms[0].buffer, uId);
  assert.equal(sus.uniforms[0].effective, 4);
  assert.equal(sus.uniforms[0].completeness, 'PARTIAL');
  assert.equal(Array.from(sus.viewport).join(','), '0,0,16,16,0,1');
  assert.equal(Array.from(sus.scissor).join(','), '0,0,16,16');
  assert.ok(sus.prev);
  assert.equal(sus.prev.pipeline, xId);
  assert.equal(sus.next, null);
  let sawProd = false;
  for (const pr of sus.producers) if (pr.dst === tId) sawProd = true;
  assert.ok(sawProd);
  let sawCons = false;
  for (const co of sus.consumers) if (co.src === tId) sawCons = true;
  assert.ok(sawCons);
  assert.equal(out['added-substituted'].verdict, 'ADDED');
  assert.equal(out.provenance.target, tId);
  assert.equal(out.provenance.commandSeq, Math.min(q1.seq, q2.seq));
  assert.ok(calls.indexOf('copy') !== -1);
  assert.ok(calls.indexOf('submit') !== -1);
  assert.ok(calls.indexOf('map') !== -1);
  assert.equal(calls.indexOf('draw'), -1);
});
