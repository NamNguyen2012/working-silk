// crashtrack.js — persistent OOM/crash telemetry for the Silksong WebGL port.
//
// WHY: the on-screen mem overlay disappears the instant the tab OOM-crashes, so on
// a remote device you learn nothing. This records a rolling timeline to localStorage
// (which survives a tab crash/reload), tags the LAST known state before death, and on
// the NEXT page load detects "we came back from a crash" and shows a downloadable
// report. Zero server needed — works on any device, offline.
//
// It reads the SAME Module.HEAPU8 the overlay uses, plus performance.memory, captures
// Unity error banners / wasm aborts / unhandled rejections, and timestamps everything.
//
// v2: the crash we are chasing happens AT SAVE TIME. A save flush is sub-second, so the
// old 1Hz sampler could miss the spike entirely. v2 adds (a) a ~60Hz requestAnimationFrame
// heap sampler so a one-frame spike is still caught, and (b) a non-invasive save detector
// that watches Unity's IDBFS persist state (Module.__unityIdbfsMount.mount.idbPersistState,
// which goes truthy while a save is flushing) and records heapBefore -> peakDuringSave ->
// delta -> didItCross4080. That delta is THE number that decides how much heap we must free.
(function () {
  "use strict";
  const HEAP_MAX = 4278190080;            // getHeapMax() baked into this build = 4080MB
  const GL_2GB_LIMIT = 2147483648;        // inner 2GB GL-addressing gate in the framework
  const KEY = "ss_crashtrack_v2";         // localStorage slot (v2: high-res ring + saveEvents)
  const RING = 600;                       // keep last 600 1Hz samples (~10 min)
  const HIRES_RING = 240;                 // last ~240 frames (~4s @60Hz) of frame-rate heap
  const SAVE_EVERY_MS = 1000;             // localStorage cadence for the slow path
  const SAVE_WINDOW_MS = 1500;            // how long to track peak heap after a save begins

  function mb(b) { return Math.round((b / 1048576) * 10) / 10; }
  function now() { return Math.round(performance.now()); }

  // ---- state restored across reloads --------------------------------------
  let store;
  try { store = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { store = null; }
  const fresh = {
    startedAtIso: new Date().toISOString(),
    ua: navigator.userAgent,
    deviceMemoryGB: navigator.deviceMemory || null,
    cores: navigator.hardwareConcurrency || null,
    heapMaxMB: mb(HEAP_MAX),
    samples: [],        // 1Hz: [{t, heap, peak, jsUsed, jsLimit, fps, pctMax, over2gb}]
    hires: [],          // ~60Hz ring: [{t, heap}] — last few seconds, for spike shape
    saveEvents: [],     // [{t, heapBefore, heapPeak, delta, over4080}] — the money data
    events: [],         // [{t, kind, msg}]
    peakMB: 0,
    endedReason: null,  // set on clean unload; if still null next load => hard crash
    sessionId: Math.random().toString(36).slice(2) + "-" + Date.now(),
  };

  // If the PREVIOUS session never set endedReason, it died hard (OOM/crash).
  let priorCrash = null;
  if (store && store.endedReason == null && (store.samples || []).length > 0) {
    priorCrash = store; // hand to the report banner below
  }

  let S = fresh;
  let peakHeap = 0;
  let lastSave = 0;

  function moduleHeap() {
    try {
      const M = (window.unityInstance && window.unityInstance.Module) || window.Module;
      if (M && M.HEAPU8) return M.HEAPU8.length;
    } catch (e) {}
    return 0;
  }

  // Unity's IDBFS mount exposes a persist-state flag that is truthy (a setTimeout id, "idb",
  // or "again") while a save is flushing to IndexedDB, and 0/undefined when idle. Reading it
  // is a non-invasive way to know "a save is happening right now". Returns truthy/falsy.
  function savePersisting() {
    try {
      const M = (window.unityInstance && window.unityInstance.Module) || window.Module;
      const st = M && M.__unityIdbfsMount && M.__unityIdbfsMount.mount &&
                 M.__unityIdbfsMount.mount.idbPersistState;
      return !!st;
    } catch (e) { return false; }
  }

  function persist() {
    try {
      S.peakMB = mb(peakHeap);
      if (S.samples.length > RING) S.samples = S.samples.slice(-RING);
      if (S.hires.length > HIRES_RING) S.hires = S.hires.slice(-HIRES_RING);
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) { /* quota/full: drop silently, never throw into the game */ }
  }

  function logEvent(kind, msg) {
    S.events.push({ t: now(), kind: kind, msg: String(msg).slice(0, 500) });
    persist();
  }

  // ---- high-frequency sampler (rAF, ~60Hz) --------------------------------
  // Catches sub-second save spikes the old 1Hz loop would miss, drives FPS, updates peak,
  // and runs the save detector. We DO NOT write localStorage every frame (I/O storm) — the
  // slow 1Hz interval persists routinely; here we persist only on a new all-time peak or a
  // completed save event.
  let curFps = 0, _f = 0, _lt = performance.now();
  let prevPersisting = false;             // edge-detect the save flush
  let saveActive = null;                  // {heapBefore, heapPeak, startT} during a save window
  let lastPeakPersistMB = 0;              // throttle "new peak" persists to whole-MB steps

  (function frameTick() {
    _f++; const t = performance.now();
    if (t - _lt >= 500) { curFps = Math.round((_f * 1000) / (t - _lt)); _f = 0; _lt = t; }

    const heap = moduleHeap();
    if (heap) {
      if (heap > peakHeap) {
        peakHeap = heap;
        // persist on a meaningfully higher peak (>=1MB step) so a crash keeps the true max
        if (mb(peakHeap) >= lastPeakPersistMB + 1) { lastPeakPersistMB = mb(peakHeap); persist(); }
      }
      S.hires.push({ t: now(), heap: mb(heap) });
      if (S.hires.length > HIRES_RING) S.hires.shift();

      // --- save detector ----------------------------------------------------
      const persisting = savePersisting();
      if (persisting && !prevPersisting) {
        // save flush just began: snapshot the heap right before the spike
        saveActive = { heapBefore: heap, heapPeak: heap, startT: now() };
        logEvent("save", "flush begin heapBefore=" + mb(heap) + "MB");
      }
      if (saveActive) {
        if (heap > saveActive.heapPeak) saveActive.heapPeak = heap;
        // close the window after SAVE_WINDOW_MS even if the flag bounces
        if (now() - saveActive.startT >= SAVE_WINDOW_MS || (!persisting && prevPersisting)) {
          const rec = {
            t: saveActive.startT,
            heapBefore: mb(saveActive.heapBefore),
            heapPeak: mb(saveActive.heapPeak),
            delta: mb(saveActive.heapPeak - saveActive.heapBefore),
            over4080: saveActive.heapPeak >= HEAP_MAX ? 1 : 0,
          };
          S.saveEvents.push(rec);
          logEvent("save", "flush end before=" + rec.heapBefore + " peak=" + rec.heapPeak +
                           " delta=" + rec.delta + "MB over4080=" + rec.over4080);
          saveActive = null;
          persist();
        }
      }
      prevPersisting = persisting;
    }
    requestAnimationFrame(frameTick);
  })();

  // ---- slow sampler (1Hz timeline + routine persist) ----------------------
  setInterval(function () {
    const heap = moduleHeap();
    if (heap > peakHeap) peakHeap = heap;
    const pm = performance.memory || {};
    S.samples.push({
      t: now(),
      heap: mb(heap),
      peak: mb(peakHeap),
      jsUsed: pm.usedJSHeapSize ? mb(pm.usedJSHeapSize) : null,
      jsLimit: pm.jsHeapSizeLimit ? mb(pm.jsHeapSizeLimit) : null,
      fps: curFps,
      // how close to the wall, and whether we crossed the inner 2GB GL gate
      pctMax: heap ? Math.round((heap / HEAP_MAX) * 1000) / 10 : 0,
      over2gb: heap > GL_2GB_LIMIT ? 1 : 0,
    });
    const t = performance.now();
    if (t - lastSave >= SAVE_EVERY_MS) { lastSave = t; persist(); }
  }, 1000);

  // ---- crash/error capture -----------------------------------------------
  window.addEventListener("error", function (e) {
    const m = (e && (e.message || (e.error && e.error.message))) || "error";
    logEvent("error", m + (e.filename ? " @" + e.filename + ":" + e.lineno : ""));
    if (/out of memory|allocation failed|memory access out of bounds|Cannot enlarge|abort/i.test(m))
      logEvent("OOM_SUSPECT", m);
  });
  window.addEventListener("unhandledrejection", function (e) {
    logEvent("promise", (e && e.reason && (e.reason.message || e.reason)) || "rejection");
  });
  // Unity calls Module.printErr / abort on wasm failure; wrap if present later.
  window.ssTrackBanner = function (msg, type) { logEvent("banner:" + type, msg); };

  // clean exits => mark so next load knows it WASN'T a crash
  window.addEventListener("pagehide", function () { S.endedReason = "pagehide"; persist(); });
  window.addEventListener("beforeunload", function () { S.endedReason = "beforeunload"; persist(); });

  // start clean
  persist();

  // ---- report UI ----------------------------------------------------------
  function buildReport(data) {
    const last = (data.samples || []).slice(-1)[0] || {};
    const saves = data.saveEvents || [];
    const lines = [];
    lines.push("=== SILKSONG CRASH REPORT ===");
    lines.push("session : " + data.sessionId);
    lines.push("started : " + data.startedAtIso);
    lines.push("ended   : " + (data.endedReason || "HARD CRASH (no clean unload)"));
    lines.push("device  : " + data.ua);
    lines.push("devMemGB: " + data.deviceMemoryGB + "   cores: " + data.cores);
    lines.push("heapMax : " + data.heapMaxMB + "MB (hard wasm ceiling)");
    lines.push("PEAK    : " + data.peakMB + "MB  (" +
      (data.peakMB && data.heapMaxMB ? Math.round((data.peakMB / data.heapMaxMB) * 1000) / 10 : "?") + "% of max)");
    lines.push("last    : heap=" + last.heap + "MB peak=" + last.peak + "MB jsUsed=" +
      last.jsUsed + "MB fps=" + last.fps + " over2gb=" + last.over2gb);
    lines.push("");
    // --- the money table: save-time spikes -----------------------------------
    lines.push("SAVE EVENTS (" + saves.length + ")  [before -> peak  (delta)  crossed4080?]:");
    if (!saves.length) {
      lines.push("  (none detected — no save flush observed this session)");
    } else {
      saves.forEach(function (s) {
        lines.push("  +" + s.t + "ms  " + s.heapBefore + " -> " + s.heapPeak +
                   "MB  (+" + s.delta + "MB)  " + (s.over4080 ? "*** HIT 4080 ***" : "ok"));
      });
      const worst = saves.reduce(function (a, b) { return b.delta > a.delta ? b : a; }, saves[0]);
      lines.push("  worst spike: +" + worst.delta + "MB (before " + worst.heapBefore +
                 " -> peak " + worst.heapPeak + "MB)");
    }
    lines.push("");
    lines.push("EVENTS (" + (data.events || []).length + "):");
    (data.events || []).forEach(function (e) { lines.push("  +" + e.t + "ms [" + e.kind + "] " + e.msg); });
    lines.push("");
    lines.push("TAIL (last 20 of 1Hz samples, ms / heapMB / peakMB / jsMB / fps / %max):");
    (data.samples || []).slice(-20).forEach(function (s) {
      lines.push("  " + s.t + "  " + s.heap + "  " + s.peak + "  " + s.jsUsed + "  " + s.fps + "  " + s.pctMax + "%");
    });
    lines.push("");
    lines.push("HI-RES TAIL (last 60 frames, ms / heapMB — spike shape):");
    (data.hires || []).slice(-60).forEach(function (s) {
      lines.push("  " + s.t + "  " + s.heap);
    });
    return lines.join("\n");
  }

  function showCrashBanner(data) {
    const txt = buildReport(data);
    const wrap = document.createElement("div");
    wrap.style = "position:fixed;inset:0;z-index:100000;background:#000d;color:#fdd;" +
      "font:12px/1.45 monospace;padding:16px;overflow:auto;";
    const pre = document.createElement("pre");
    pre.textContent = txt;
    pre.style = "white-space:pre-wrap;";
    const bar = document.createElement("div");
    bar.style = "position:sticky;top:0;background:#300;padding:8px;margin:-16px -16px 12px;";
    bar.innerHTML = "<b style='color:#f55;font-size:15px'>⚠ PREVIOUS SESSION CRASHED</b> " +
      "— peak " + data.peakMB + "MB / " + data.heapMaxMB + "MB. ";
    const dl = document.createElement("button");
    dl.textContent = "Download report (.txt)";
    dl.style = "margin-left:8px;padding:4px 10px;";
    dl.onclick = function () {
      const blob = new Blob([txt], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "silksong-crash-" + data.sessionId + ".txt";
      a.click();
    };
    const js = document.createElement("button");
    js.textContent = "Download raw JSON";
    js.style = "margin-left:8px;padding:4px 10px;";
    js.onclick = function () {
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "silksong-crash-" + data.sessionId + ".json";
      a.click();
    };
    const close = document.createElement("button");
    close.textContent = "Dismiss & continue";
    close.style = "margin-left:8px;padding:4px 10px;";
    close.onclick = function () { wrap.remove(); };
    bar.appendChild(dl); bar.appendChild(js); bar.appendChild(close);
    wrap.appendChild(bar); wrap.appendChild(pre);
    (document.body || document.documentElement).appendChild(wrap);
  }

  if (priorCrash) {
    // defer until DOM is ready
    if (document.body) showCrashBanner(priorCrash);
    else window.addEventListener("DOMContentLoaded", function () { showCrashBanner(priorCrash); });
    console.warn("[crashtrack] previous session crashed; peak " + priorCrash.peakMB + "MB");
  }

  // expose for manual download any time (devtools: ssDownloadReport())
  window.ssDownloadReport = function () { showCrashBanner(S); };
  window.ssClearCrashLog = function () { localStorage.removeItem(KEY); console.log("[crashtrack] cleared"); };
  console.log("[crashtrack] v2 armed. heapMax=" + mb(HEAP_MAX) + "MB. ssDownloadReport() / ssClearCrashLog().");
})();
