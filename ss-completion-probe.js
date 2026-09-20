// ss-completion-probe.js — bounded L3-vs-L6 runtime diagnostic (completion cluster only).
// No timers, no auto-send. See ssCompletionProbe / ssCompletionProbeAgain /
// ssCompletionFinish / ssCompletionEvents below.
(function () {
  "use strict";
  var TARGET = "Silk Spool UI";
  var METHOD = "SendEvent";
  var EVENT = "FINISHED";
  var RING_MAX = 20;
  var HASH_N = 32;
  var origLog = console.log.bind(console);
  function log() {
    try { origLog.apply(console, ["[ss-probe]"].concat(Array.prototype.slice.call(arguments))); }
    catch (e) {}
  }
  function now() { try { return Math.round(performance.now()); } catch (e) { return 0; } }
  var ring = [];
  function push(entry) {
    entry.t = now();
    ring.push(entry);
    if (ring.length > RING_MAX) ring.shift();
  }
  var tapped = false;
  function tapConsole() {
    if (tapped) return;
    tapped = true;
    try {
      var under = console.error.bind(console);
      console.error = function () {
        try {
          var text = Array.prototype.map.call(arguments, function (a) {
            return (typeof a === "string") ? a : String(a);
          }).join(" ");
          if (text.length <= 400 && (/SendMessage/i.test(text)) &&
              (text.indexOf(TARGET) >= 0 || /not found/i.test(text))) {
            push({ kind: "engine-note", text: text });
          }
        } catch (e) {}
        return under.apply(console, arguments);
      };
    } catch (e) {}
  }
  function bridge() {
    try {
      if (window.unityInstance && window.unityInstance.SendMessage) return window.unityInstance;
    } catch (e) {}
    return null;
  }
  function saveFlushing() {
    try {
      var M = (window.unityInstance && window.unityInstance.Module) || window.Module;
      return !!(M && M.__unityIdbfsMount && M.__unityIdbfsMount.mount &&
                M.__unityIdbfsMount.mount.idbPersistState);
    } catch (e) { return false; }
  }
  function fnvHex(bytes, n) {
    var h = 0x811c9dc5;
    for (var i = 0; i < n; i++) { h ^= (bytes[i] & 0xff); h = (h * 0x01000193) >>> 0; }
    return ("0000000" + h.toString(16)).slice(-8);
  }
  function shot() {
    return new Promise(function (resolve) {
      try {
        if (typeof document === "undefined" || !document.querySelector) {
          return resolve({ ok: false, reason: "no-document" });
        }
        var cv = document.querySelector("#unity-canvas");
        if (!cv || !cv.toDataURL) return resolve({ ok: false, reason: "no-canvas" });
        var url;
        try { url = cv.toDataURL("image/png"); }
        catch (e) { return resolve({ ok: false, reason: "toDataURL-throw" }); }
        if (!url || url.length < 100) return resolve({ ok: false, reason: "empty-shot" });
        var img = new Image();
        img.onload = function () {
          try {
            var tmp = document.createElement("canvas");
            tmp.width = HASH_N; tmp.height = HASH_N;
            var g = tmp.getContext("2d");
            g.drawImage(img, 0, 0, HASH_N, HASH_N);
            var d = g.getImageData(0, 0, HASH_N, HASH_N).data;
            var full = fnvHex(d, d.length);
            var cx = [], sum = 0, cnt = 0, x, y, o;
            for (y = 12; y < 20; y++) for (x = 12; x < 20; x++) {
              o = (y * HASH_N + x) * 4;
              cx.push(d[o], d[o + 1], d[o + 2]);
              sum += (d[o] + d[o + 1] + d[o + 2]) / 3; cnt++;
            }
            resolve({ ok: true, full: full, center: fnvHex(cx, cx.length),
              centerMean: Math.round((sum / Math.max(1, cnt)) * 10) / 10, bytes: url.length });
          } catch (e) { resolve({ ok: false, reason: "decode-throw" }); }
        };
        img.onerror = function () { resolve({ ok: false, reason: "img-error" }); };
        img.src = url;
      } catch (e) { resolve({ ok: false, reason: "throw" }); }
    });
  }
  var samples = [];
  var nextId = 1;
  var sentForPair = null;
  function pairKey() {
    if (samples.length < 2) return null;
    return samples[samples.length - 2].id + ":" + samples[samples.length - 1].id;
  }
  function classify(a, b) {
    if (!a || !b) return { cls: "UNKNOWN", why: "need-two-samples" };
    if (!a.shot.ok || !b.shot.ok) {
      return { cls: "UNKNOWN", why: "shot-failed", a: a.shot.reason, b: b.shot.reason };
    }
    if (a.shot.full === b.shot.full && a.shot.center === b.shot.center) {
      return { cls: "SAME", why: "presentation-hash-identical", dtMs: b.t - a.t,
               centerMeanA: a.shot.centerMean, centerMeanB: b.shot.centerMean };
    }
    return { cls: "CHANGED", why: "presentation-pixels-moved", dtMs: b.t - a.t,
             centerMeanA: a.shot.centerMean, centerMeanB: b.shot.centerMean };
  }
  function sampleJson(s) {
    return { id: s.id, t: s.t, host: s.host, shot: s.shot,
             delegateInspectable: false,
             delegateNote: "tk2d AnimationCompleted lives in wasm; no JS bridge exposes it" };
  }
  window.ssCompletionProbe = function (host) {
    tapConsole();
    var h = (typeof host === "string" && host) ? host : TARGET;
    return shot().then(function (s) {
      var rec = { id: nextId++, t: now(), host: h, shot: s };
      samples.push(rec);
      push({ kind: "sample", id: rec.id, host: h, shotOk: s.ok,
             hash: s.ok ? s.full + "/" + s.center : s.reason });
      var out = sampleJson(rec);
      log("P1 sample #" + rec.id + " host=" + h + " shot=" +
          (s.ok ? ("full=" + s.full + " center=" + s.center + " mean=" + s.centerMean)
                : ("FAILED:" + s.reason)));
      return out;
    });
  };
  window.ssCompletionProbeAgain = function () {
    if (samples.length < 1) {
      log("P1-again refused: no prior sample");
      return Promise.resolve({ error: "no-prior-sample", hint: "run ssCompletionProbe() first" });
    }
    var h = samples[samples.length - 1].host;
    return window.ssCompletionProbe(h).then(function (cur) {
      var prev = samples[samples.length - 2];
      var c = classify(prev, samples[samples.length - 1]);
      log("P1 pair #" + prev.id + "->#" + cur.id + " cls=" + c.cls + " (" + c.why + ")" +
          (c.dtMs != null ? " dtMs=" + c.dtMs : ""));
      return { sample: cur, vs: prev.id, classification: c };
    });
  };
  window.ssCompletionFinish = function () {
    tapConsole();
    function refused(reason, detail) {
      push({ kind: "finish-refused", reason: reason, detail: detail || null });
      log("P2 FINISHED REFUSED: " + reason + (detail ? (" (" + detail + ")") : ""));
      return { status: "refused", reason: reason, detail: detail || null };
    }
    var inst = bridge();
    if (!inst) return refused("no-bridge", "unityInstance.SendMessage unavailable");
    if (samples.length < 2) return refused("no-sample-pair", "need ssCompletionProbe() x2 first");
    var a = samples[samples.length - 2], b = samples[samples.length - 1];
    if (a.host !== b.host) return refused("host-changed", a.host + " -> " + b.host);
    if (b.host !== TARGET) {
      return refused("control-host-readonly",
        "P1 observation allowed; FINISHED send allowed only on " + TARGET);
    }
    var c = classify(a, b);
    if (c.cls !== "SAME") {
      return refused("not-stuck", "last pair classification=" + c.cls + " (" + c.why + ")");
    }
    if (saveFlushing()) return refused("save-flushing", "IDBFS persist in flight; retry after save");
    var key = pairKey();
    if (sentForPair === key) {
      return refused("already-sent-await-reprobe",
        "FINISHED already sent for pair " + key + "; run a fresh P1 pair first");
    }
    var before = c;
    try { inst.SendMessage(TARGET, METHOD, EVENT); }
    catch (e) { return refused("send-threw", String(e && e.message || e)); }
    sentForPair = key;
    push({ kind: "finish-sent", pair: key, host: TARGET, method: METHOD, event: EVENT });
    log("P2 FINISHED sent to " + TARGET + " for pair " + key +
        ". Run ssCompletionProbeAgain() to observe state-after.");
    return { status: "sent", pair: key, target: TARGET, method: METHOD, event: EVENT,
             before: before,
             after: "run ssCompletionProbeAgain() and compare presentation hash" };
  };
  window.ssCompletionEvents = function () {
    try { return ring.slice(); } catch (e) { return []; }
  };
  try {
    origLog("[ss-probe] loaded. Commands: ssCompletionProbe([host]) / " +
      "ssCompletionProbeAgain() / ssCompletionFinish() / ssCompletionEvents(). " +
      "No timers, no auto-send. Stop the HUD spool watchdog first via ssSpoolWatchdog(false).");
  } catch (e) {}
})();