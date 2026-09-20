(function () {
  "use strict";

  if (new URLSearchParams(window.location.search).get("pinkdiag") !== "1") return;

  let canvas = null;
  let contextState = "waiting";
  let overlay = null;
  let censusBtn = null;
  let sampleBtn = null;
  let armed = false;
  let cancelWired = false;
  let censusWired = false;
  let sampleWired = false;
  let ctxBound = false;

  // Coral transition profiler (pinkprof): bounded, click-gated, rAF-only.
  // Requires BOTH ?pinkdiag=1&pinkprof=1. Capture uses only the working
  // canvas.toDataURL() -> Image -> 2D decode path; the profiler never invokes
  // the Sample-path backbuffer probe and requests no WebGL context.
  // No timers, no storage, no saves.
  var pinkprofOn = new URLSearchParams(window.location.search).get("pinkprof") === "1";
  var pinktraceOn = new URLSearchParams(window.location.search).get("pinktrace") === "1";
  var PROF_MAX_ATTEMPTS = 21;
  var PROF_MAX_MS = 16000;
  var PROF_FAST_MS = 500;
  var PROF_SLOW_MS = 1000;
  var PROF_FAST_WINDOW = 6000;
  var PROF_DECODE_TIMEOUT = 3000;
  var PROF_COST_GUARD = 250;
  var PROF_GRID = 16;

  var profBtn = null;
  var profStopBtn = null;
  var profMarkBtn = null;
  var profWired = false;
  var profNextRunId = 1;
  var profRun = null;
  var profLinks = [];
  window.__pinkprofPngs = null;

  function snapshot() {
    const module = (window.unityInstance && window.unityInstance.Module) || window.Module;
    const heapMB = module && module.HEAPU8
      ? Math.round(module.HEAPU8.length / 1048576)
      : 0;
    return { context: contextState, heapMB: heapMB };
  }

  function render() {
    const state = snapshot();
    if (overlay) {
      overlay.textContent = "pinkdiag: context=" + state.context + "  wasm=" + state.heapMB + "MB | click: Cancel Tween";
    }
    return state;
  }

  function report(eventName, extra) {
    const state = render();
    const params = {
      event: eventName,
      context: state.context,
      heapMB: String(state.heapMB),
      t: String(Math.round(performance.now())),
    };
    if (extra) {
      for (const key of Object.keys(extra)) {
        if (extra[key] !== undefined) params[key] = String(extra[key]);
      }
    }
    const query = new URLSearchParams(params);
    fetch("/__pinkdiag?" + query.toString(), { cache: "no-store" }).catch(function () {});
  }

  function cancelTween() {
    const instance = window.unityInstance;
    if (!instance || !instance.SendMessage) {
      report("cancel-unavailable");
      return false;
    }
    try {
      instance.SendMessage("Tween Tool", "Cancel");
      report("cancel-tween");
      return true;
    } catch (_) {
      report("cancel-failed");
      return false;
    }
  }

  function censusFrame() {
    const extra = {};
    try {
      const cx = (window.innerWidth || 0) / 2;
      const cy = (window.innerHeight || 0) / 2;
      let el = null;
      try {
        el = document.elementFromPoint(cx, cy);
      } catch (_) {
        extra.centerErr = "1";
      }
      if (el) {
        extra.centerTag = String(el.tagName || "?").slice(0, 20);
        extra.centerId = String(el.id || "").slice(0, 60);
        try {
          extra.centerClass = (typeof el.className === "string" ? el.className : "").slice(0, 60);
        } catch (_) { /* className unreadable: skip */ }
      } else {
        extra.centerTag = "none";
      }
    } catch (_) { /* viewport probe failed: beacon still sent */ }
    try {
      if (canvas) {
        let cs = null;
        try {
          cs = getComputedStyle(canvas);
        } catch (_) { /* style unreadable: skip */ }
        if (cs) {
          extra.cssBg = String(cs.backgroundColor || "").slice(0, 40);
          extra.cssBgImg = String(cs.backgroundImage || "").slice(0, 20);
          extra.cssOp = String(cs.opacity || "");
          extra.cssVis = String(cs.visibility || "").slice(0, 10);
          extra.cssDisp = String(cs.display || "").slice(0, 10);
        }
        try {
          const r = canvas.getBoundingClientRect();
          if (r) extra.rect = [Math.round(r.x || r.left || 0), Math.round(r.y || r.top || 0), Math.round(r.width || 0), Math.round(r.height || 0)].join("x");
        } catch (_) { /* rect unreadable: skip */ }
        extra.backing = [canvas.clientWidth | 0, canvas.clientHeight | 0, canvas.width | 0, canvas.height | 0].join("x");
      } else {
        extra.noCanvas = "1";
      }
    } catch (_) { /* canvas probe failed: beacon still sent */ }
    try {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      let list = [];
      try {
        list = document.querySelectorAll("div,canvas");
      } catch (_) {
        list = [];
      }
      const cover = [];
      for (let i = 0; i < list.length && cover.length < 3; i++) {
        const node = list[i];
        if (!node || node === overlay || node === censusBtn || node === sampleBtn) continue;
        let nr = null;
        try {
          nr = node.getBoundingClientRect();
        } catch (_) {
          continue;
        }
        if (!nr) continue;
        const w = nr.width || 0;
        const h = nr.height || 0;
        if (w * h >= vw * vh * 0.5) {
          let bg = "";
          try {
            bg = getComputedStyle(node).backgroundColor || "";
          } catch (_) { /* bg unreadable: skip */ }
          cover.push((String(node.tagName || "?") + "#" + String(node.id || "")).slice(0, 40) + ":" + Math.round(w) + "x" + Math.round(h) + ":" + String(bg).slice(0, 24));
        }
      }
      extra.cover = cover.join("|").slice(0, 300);
    } catch (_) { /* overlay scan failed: beacon still sent */ }
    try {
      if (canvas && canvas.toDataURL) {
        try {
          const url = canvas.toDataURL("image/png");
          extra.snapshot = "available";
          extra.snapLen = String(url.length);
          extra.snapPrefix = String(url).slice(0, 22);
        } catch (e) {
          extra.snapshot = "unavailable";
          extra.snapErr = String((e && e.message) || e).slice(0, 60);
        }
      } else {
        extra.snapshot = "unavailable";
        extra.snapErr = "no-toDataURL";
      }
    } catch (_) {
      extra.snapshot = "unavailable";
    }
    report("census", extra);
    return true;
  }

  // Sample points as fractions of decoded image size. HUD points are
  // reported but excluded from the fullscreen uniform flag.
  var SAMPLE_TOL = 12;
  var SAMPLE_PTS = [
    ["c", 0.5, 0.5, false],
    ["tl", 0.12, 0.12, false],
    ["tr", 0.88, 0.12, false],
    ["bl", 0.12, 0.88, false],
    ["br", 0.88, 0.88, false],
    ["h1", 0.05, 0.05, true],
    ["h2", 0.95, 0.05, true]
  ];

  // #ec837a under test; used only to label backbuffer frames as coral.
  // Reuses SAMPLE_TOL via closeTo — no second tolerance invented.
  var CORAL = [236, 131, 122];

  // Click-gated Sample-path probe (never arm/census): reads the live Unity
  // backbuffer at the non-HUD SAMPLE_PTS fractions over three rAFs, saving
  // and restoring FRAMEBUFFER_BINDING + PACK_ALIGNMENT. Failures and blank
  // reads are returned as explicit codes, never silently skipped.
  function glProbe(cb) {
    const pts = SAMPLE_PTS.filter(function (p) { return !p[3]; });
    const out = { mode: "none", frames: [], fail: null, gl: "" };
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame
      : function (fn) { fn(); return 0; };
    function finish() {
      out.gl = out.fail ? out.fail : out.mode + ":" + out.frames.map(function (f) { return f.s; }).join(";");
      cb(out);
    }
    if (!canvas || !canvas.getContext) { out.fail = "gl=no-canvas"; finish(); return; }
    let gl = null;
    try { gl = canvas.getContext("webgl2"); } catch (_) { gl = null; }
    if (gl) out.mode = "webgl2";
    else {
      try { gl = canvas.getContext("webgl"); } catch (_) { gl = null; }
      if (gl) out.mode = "webgl";
    }
    if (!gl) { out.fail = "gl=null:webgl2,webgl"; finish(); return; }
    let fb = null, align = 1;
    try { fb = gl.getParameter(gl.FRAMEBUFFER_BINDING); align = gl.getParameter(gl.PACK_ALIGNMENT); }
    catch (_) { /* keep defaults; restore below is still attempted */ }
    let n = 0;
    function frame() {
      const W = gl.drawingBufferWidth || 0, H = gl.drawingBufferHeight || 0;
      let s = "t" + Math.round(performance.now()) + ":" + W + "x" + H;
      let fail = null, lost = false, e0 = 0, e1 = 0;
      const rgbs = [];
      try { lost = !!gl.isContextLost(); } catch (_) { lost = false; }
      try { e0 = gl.getError() || 0; } catch (_) { e0 = -1; }
      if (lost) fail = "context=lost";
      else {
        for (let i = 0; i < pts.length; i++) {
          const px = new Uint8Array(4);
          const x = Math.max(0, Math.min(W - 1, Math.round(pts[i][1] * W)));
          const y = H - 1 - Math.max(0, Math.min(H - 1, Math.round(pts[i][2] * H)));
          try { gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
          catch (_) { fail = "readPixels-throw:" + pts[i][0]; break; }
          rgbs.push([px[0], px[1], px[2]]);
        }
        if (!fail) {
          try { e1 = gl.getError() || 0; } catch (_) { e1 = -1; }
          if (e1) fail = "gl-error:" + e1;
        }
      }
      s += "e" + e0 + "/" + e1 + "l" + (lost ? 1 : 0);
      if (!fail && rgbs.length === pts.length) {
        const u = rgbs.every(function (c) { return closeTo(c, rgbs[0]); }) ? 1 : 0;
        const coral = rgbs.every(function (c) { return closeTo(c, CORAL); }) ? 1 : 0;
        const blank = rgbs.every(function (c) { return closeTo(c, [0, 0, 0]); }) ? 1 : 0;
        s += "u" + u + "c" + coral + "b" + blank + rgbs.map(toHex).join("");
        out.frames.push({ s: s, usable: !blank, uniform: u === 1, coral: coral === 1 });
      } else {
        s += (fail || "incomplete");
        out.frames.push({ s: s, usable: false, uniform: false, coral: false });
      }
      if (++n < 3) raf(frame);
      else {
        try { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); } catch (_) { /* restore best-effort */ }
        try { gl.pixelStorei(gl.PACK_ALIGNMENT, align); } catch (_) { /* restore best-effort */ }
        finish();
      }
    }
    raf(frame);
  }

  // Per-click verdict from the interpretation contract. Healthy-vs-pink
  // comparison across two clicks stays an operator step (see completion report).
  function stageFor(snapUniform, snapCoral, glOut) {
    if (!(snapUniform && snapCoral)) return "SNAPSHOT_VARIED";
    const usable = glOut.frames.filter(function (f) { return f.usable; });
    if (!usable.length) return "READBACK_AMBIGUOUS";
    const coral = usable.filter(function (f) { return f.uniform && f.coral; });
    return coral.length === usable.length ? "BACKBUFFER_CORAL_AT_PROBE_TIME" : "BACKBUFFER_SNAPSHOT_DIVERGENCE";
  }

  function toHex(d) {
    function h(v) {
      var s = Math.max(0, Math.min(255, v | 0)).toString(16);
      return s.length < 2 ? "0" + s : s;
    }
    return "#" + h(d[0]) + h(d[1]) + h(d[2]);
  }

  function closeTo(a, b) {
    return Math.abs(a[0] - b[0]) <= SAMPLE_TOL &&
      Math.abs(a[1] - b[1]) <= SAMPLE_TOL &&
      Math.abs(a[2] - b[2]) <= SAMPLE_TOL;
  }

  function sampleFrame() {
    return new Promise(function (resolve) {
      function done(extra, text, label) {
        try {
          report("sample", extra);
        } catch (_) { /* beacon failed: console still carries result */ }
        try {
          console.log("[pinkdiag sample] " + text);
        } catch (_) { /* console unavailable: beacon already sent */ }
        try {
          if (sampleBtn && label) sampleBtn.textContent = label;
        } catch (_) { /* label update is best-effort only */ }
        resolve(true);
      }
      function fail(reason, snapLen) {
        const extra = { snapshot: "unavailable", sampleErr: String(reason).slice(0, 60) };
        if (snapLen !== undefined) extra.snapLen = String(snapLen);
        withGl(extra, "snapshot=unavailable sampleErr=" + reason, "Sample: failed", false, false, true);
      }
      // Single funnel: every Sample click emits ONE combined beacon plus the
      // ONE console line from done(), always carrying the backbuffer section.
      function withGl(extra, text, label, snapUniform, snapCoral, snapFailed) {
        glProbe(function (glOut) {
          const stage = snapFailed ? "SAMPLE_FAILED" : stageFor(snapUniform, snapCoral, glOut);
          extra.gl = glOut.gl;
          extra.stage = stage;
          done(extra, text + " gl=" + glOut.gl + " stage=" + stage, label);
        });
      }
      if (!canvas || !canvas.toDataURL) {
        fail("no-toDataURL");
        return;
      }
      let url = null;
      try {
        url = canvas.toDataURL("image/png");
      } catch (e) {
        fail((e && e.message) || e);
        return;
      }
      if (!url || url.indexOf("data:image") !== 0) {
        fail("bad-prefix", url ? url.length : 0);
        return;
      }
      const snapLen = url.length;
      let img = null;
      try {
        img = new Image();
      } catch (e) {
        fail("no-Image", snapLen);
        return;
      }
      img.onload = function () {
        try {
          const w = img.naturalWidth || img.width || 100;
          const h = img.naturalHeight || img.height || 100;
          const off = document.createElement("canvas");
          off.width = w;
          off.height = h;
          let g = null;
          try {
            g = off.getContext("2d");
          } catch (e) {
            fail("no-2d", snapLen);
            return;
          }
          if (!g) {
            fail("no-2d", snapLen);
            return;
          }
          try {
            g.drawImage(img, 0, 0, w, h);
          } catch (e) {
            fail("draw-failed", snapLen);
            return;
          }
          const hexes = {};
          const rgbs = {};
          for (const [name, fx, fy] of SAMPLE_PTS) {
            const px = Math.min(w - 1, Math.round(fx * w));
            const py = Math.min(h - 1, Math.round(fy * h));
            let d = null;
            try {
              d = g.getImageData(px, py, 1, 1).data;
            } catch (e) {
              fail("read-failed", snapLen);
              return;
            }
            rgbs[name] = [d[0], d[1], d[2]];
            hexes[name] = toHex(d);
          }
          const ref = hexes.c;
          let uniform = 1;
          for (const [name, , , isHud] of SAMPLE_PTS) {
            if (isHud || name === "c") continue;
            if (!closeTo(rgbs[name], rgbs.c)) {
              uniform = 0;
              break;
            }
          }
          const pts = SAMPLE_PTS.map(function ([name]) { return name + hexes[name]; }).join(",");
          const text = "uniform=" + uniform + " ref=" + ref + " pts=" + pts + " snapLen=" + snapLen;
          const snapCoral = closeTo(rgbs.c, CORAL) ? 1 : 0;
          withGl(
            { snapshot: "available", snapLen: String(snapLen), pts: pts, uniform: String(uniform), ref: ref },
            text,
            "Sample: " + (uniform ? "uniform " : "varied ") + ref,
            uniform === 1,
            snapCoral === 1,
            false
          );
        } catch (e) {
          fail((e && e.message) || e, snapLen);
        }
      };
      img.onerror = function () {
        fail("decode-failed", snapLen);
      };
      try {
        img.src = url;
      } catch (e) {
        fail((e && e.message) || e, snapLen);
      }
    });
  }

  function profLum(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function profCadence(elapsed, throttled) {
    if (throttled) return PROF_SLOW_MS;
    return elapsed < PROF_FAST_WINDOW ? PROF_FAST_MS : PROF_SLOW_MS;
  }

  function profMedian(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort(function (a, b) { return a - b; });
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function profChanged(f, det0) {
    if (f.coral >= 10) return true;
    return det0 > 0 && f.det < 0.7 * det0;
  }

  function profHealthy(f, det0) {
    if (f.coral >= 10) return false;
    if (det0 > 0 && f.det < 0.7 * det0) return false;
    return true;
  }

  function profThird(data, r0, r1) {
    let coral = 0, n = 0, sum = 0;
    const lums = [];
    for (let y = r0; y <= r1; y++) {
      for (let x = 0; x < PROF_GRID; x++) {
        const o = (y * PROF_GRID + x) * 4;
        if (data[o + 3] === 0) continue;
        n++;
        if (closeTo([data[o], data[o + 1], data[o + 2]], CORAL)) coral++;
        const L = profLum(data[o], data[o + 1], data[o + 2]);
        lums.push(L);
        sum += L;
      }
    }
    if (!n) return { coral: 0, det: 0 };
    const mean = sum / n;
    let mad = 0;
    for (let i = 0; i < lums.length; i++) mad += Math.abs(lums[i] - mean);
    return { coral: coral / n * 100, det: mad / n / 255 };
  }

  // Pure transition analysis over profiler frame records. Testable in
  // isolation with synthetic healthy->coral sequences.
  function profAnalyze(frames) {
    const usable = frames.filter(function (f) { return f.code === "ok"; });
    let blank = 0;
    for (const f of frames) if (f.code === "snap-blank") blank++;
    const out = {
      usable: usable.length, blank: blank, fail: frames.length - usable.length - blank,
      lastHealthy: -1, firstChanged: -1, firstStable: -1,
      tChanged: -1, tStable: -1, cls: "NONE", order: "",
    };
    if (out.fail < 0) out.fail = 0;
    if (!usable.length) return out;
    const firstMetric = frames.find(function (f) { return f.det !== undefined; });
    const det0 = firstMetric ? firstMetric.det : 0;
    let fc = -1;
    for (let i = 0; i < usable.length; i++) {
      if (profChanged(usable[i], det0)) { fc = i; break; }
    }
    out.firstChanged = fc === -1 ? -1 : usable[fc].seq;
    if (fc !== -1) out.tChanged = usable[fc].t;
    const end = fc === -1 ? usable.length : fc;
    let lh = -1;
    for (let i = 0; i < end; i++) {
      if (profHealthy(usable[i], det0)) lh = i;
    }
    out.lastHealthy = lh === -1 ? -1 : usable[lh].seq;
    let fs = -1;
    for (let i = 0; i + 1 < usable.length; i++) {
      if (usable[i].coral >= 95 && usable[i + 1].coral >= 95) { fs = i; break; }
    }
    out.firstStable = fs === -1 ? -1 : usable[fs].seq;
    if (fs !== -1) out.tStable = usable[fs].t;
    if (fc !== -1) {
      const seg = usable.slice(fc);
      const trend = seg.length >= 3 &&
        (seg[seg.length - 1].coral - seg[0].coral >= 15 ||
          (det0 > 0 && seg[0].det - seg[seg.length - 1].det >= 0.3 * det0));
      if (fs !== -1) {
        const prev = fs > 0 ? usable[fs - 1] : null;
        const jump = prev ? usable[fs].coral - prev.coral : 100;
        out.cls = jump >= 50 ? "ABRUPT_TRANSITION" : (trend ? "PROGRESSIVE_TRANSITION" : "UNDETERMINED");
      } else if (trend) {
        out.cls = "PROGRESSIVE_TRANSITION";
      } else {
        out.cls = "UNDETERMINED";
      }
    }
    function cross(key) {
      for (let i = 0; i < usable.length; i++) {
        if (usable[i][key].coral >= 50) return i;
      }
      return -1;
    }
    const ct = cross("top"), cm = cross("mid"), cb = cross("bot");
    if (ct !== -1 && cm !== -1 && cb !== -1) {
      if (ct === cm && cm === cb) out.order = "GLOBAL_SIMULTANEOUS";
      else if (ct < cm && cm < cb) out.order = "TOP_FIRST";
      else if (cb < cm && cm < ct) out.order = "BOTTOM_FIRST";
    }
    return out;
  }

  function profLine(f, det0) {
    const tag = "[pinkprof] #" + ("0" + f.seq).slice(-2) + " t=" + f.t;
    if (f.code !== "ok" && f.code !== "snap-blank") return tag + " code=" + f.code;
    const stage = f.code !== "ok" ? f.code
      : (f.coral >= 95 ? "coral" : (profChanged(f, det0) ? "transition" : "healthy"));
    return tag + " coral=" + f.coral.toFixed(1) + " black=" + f.black.toFixed(1) +
      " det=" + f.det.toFixed(2).replace(/^0\./, ".") +
      " png=" + Math.round(f.pngLen / 1024) + "k" +
      " T=" + Math.round(f.top.coral) + "/M=" + Math.round(f.mid.coral) + "/B=" + Math.round(f.bot.coral) +
      " stage=" + stage;
  }

  function profPushError(run, now, code) {
    const f = { seq: run.frames.length, t: Math.round(now - run.t0), code: code };
    run.frames.push(f);
    run.fail++;
    try { console.log(profLine(f, run.det0 || 0)); } catch (_) { /* console best-effort */ }
  }

  function profRetain(run, f, url) {
    if (f.code !== "ok") return;
    const a = profAnalyze(run.frames);
    if (a.lastHealthy === f.seq) run.keep.healthy = { seq: f.seq, url: url, len: f.pngLen };
    if (a.firstChanged === f.seq && !run.keep.changed) run.keep.changed = { seq: f.seq, url: url, len: f.pngLen };
    if (a.firstStable !== -1 && !run.keep.stable) {
      if (run.cand && run.cand.seq === a.firstStable) run.keep.stable = run.cand;
      else if (f.seq === a.firstStable) run.keep.stable = { seq: f.seq, url: url, len: f.pngLen };
      run.cand = null;
    } else if (f.coral >= 95 && !run.keep.stable) {
      run.cand = { seq: f.seq, url: url, len: f.pngLen };
    }
  }

  function profAttempt(run, now) {
    run.attempted++;
    run.lastAttempt = now;
    const t = Math.round(now - run.t0);
    const seq = run.frames.length;
    if (!canvas || !canvas.toDataURL) {
      profPushError(run, now, "no-toDataURL");
      return;
    }
    const c0 = performance.now();
    let url = null;
    try {
      url = canvas.toDataURL("image/png");
    } catch (_) {
      profPushError(run, now, "snap-throw");
      return;
    }
    const capMs = performance.now() - c0;
    if (!url || url.indexOf("data:image") !== 0) {
      profPushError(run, now, "snap-throw");
      return;
    }
    let img = null;
    try {
      img = new Image();
    } catch (_) {
      profPushError(run, now, "no-Image");
      return;
    }
    if (!img) {
      profPushError(run, now, "no-Image");
      return;
    }
    run.decoding = true;
    run.pending = { img: img, decodeStart: performance.now(), url: url, t: t, seq: seq, capMs: capMs };
    img.onload = function () { profOnLoad(run, img); };
    img.onerror = function () {
      if (!run.active || !run.pending || run.pending.img !== img) return;
      run.pending = null;
      run.decoding = false;
      profPushError(run, performance.now(), "decode-failed");
    };
    try {
      img.src = url;
    } catch (_) {
      if (run.pending && run.pending.img === img) {
        run.pending = null;
        run.decoding = false;
      }
      profPushError(run, performance.now(), "snap-throw");
    }
  }

  function profOnLoad(run, img) {
    if (!run.active || !run.pending || run.pending.img !== img) return;
    const pending = run.pending;
    run.pending = null;
    run.decoding = false;
    const now = performance.now();
    function err(code) { profPushError(run, now, code); }
    let thumb = null, g = null;
    try { thumb = document.createElement("canvas"); }
    catch (_) { err("no-2d"); return; }
    if (!thumb) { err("no-2d"); return; }
    thumb.width = PROF_GRID;
    thumb.height = PROF_GRID;
    try { g = thumb.getContext("2d"); }
    catch (_) { err("no-2d"); return; }
    if (!g) { err("no-2d"); return; }
    try { g.drawImage(img, 0, 0, PROF_GRID, PROF_GRID); }
    catch (_) { err("draw-failed"); return; }
    let data = null;
    try { data = g.getImageData(0, 0, PROF_GRID, PROF_GRID).data; }
    catch (_) { err("read-failed"); return; }
    if (!data || data.length < PROF_GRID * PROF_GRID * 4) { err("read-failed"); return; }
    const N = PROF_GRID * PROF_GRID;
    let coral = 0, black = 0, az = 0, sum = 0;
    const lums = new Array(N);
    const rgb = new Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = data[i * 4], gg = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
      rgb[i * 3] = r; rgb[i * 3 + 1] = gg; rgb[i * 3 + 2] = b;
      if (a === 0) { az++; }
      else {
        if (closeTo([r, gg, b], CORAL)) coral++;
        if (closeTo([r, gg, b], [0, 0, 0])) black++;
      }
      const L = profLum(r, gg, b);
      lums[i] = L;
      sum += L;
    }
    const mean = sum / N;
    let mad = 0;
    for (let i = 0; i < N; i++) mad += Math.abs(lums[i] - mean);
    const det = mad / N / 255;
    let diff0 = 0;
    if (!run.base) {
      run.base = rgb;
      run.det0 = det;
    } else {
      let d = 0;
      for (let i = 0; i < rgb.length; i++) d += Math.abs(rgb[i] - run.base[i]);
      diff0 = d / rgb.length / 255;
    }
    // Seven-point sample is free here: it is read off the same 16x16 buffer
    // with no additional getImageData calls.
    const pts = SAMPLE_PTS.map(function (p) {
      const x = Math.min(PROF_GRID - 1, Math.round(p[1] * (PROF_GRID - 1)));
      const y = Math.min(PROF_GRID - 1, Math.round(p[2] * (PROF_GRID - 1)));
      const o = (y * PROF_GRID + x) * 4;
      return p[0] + toHex([data[o], data[o + 1], data[o + 2]]);
    }).join(",");
    const decMs = performance.now() - now;
    const f = {
      seq: pending.seq, t: pending.t, pngLen: pending.url.length,
      w: img.naturalWidth || img.width || 0, h: img.naturalHeight || img.height || 0,
      coral: coral / N * 100, black: black / N * 100, az: az / N * 100,
      det: det, diff0: diff0,
      top: profThird(data, 0, 4), mid: profThird(data, 5, 10), bot: profThird(data, 11, 15),
      pts: pts, code: "ok",
    };
    if (f.az > 50) {
      f.code = "snap-blank";
      run.blank++;
    }
    run.frames.push(f);
    run.costs.push(pending.capMs + decMs);
    if (!run.throttled && run.costs.length >= 3 && profMedian(run.costs) > PROF_COST_GUARD) {
      run.throttled = true;
    }
    try { console.log(profLine(f, run.det0)); } catch (_) { /* console best-effort */ }
    profRetain(run, f, pending.url);
  }

  function profTick() {
    const run = profRun;
    if (!run || !run.active) return;
    const now = performance.now();
    const elapsed = now - run.t0;
    if (elapsed >= PROF_MAX_MS) { profFinish("time"); return; }
    if (run.attempted >= PROF_MAX_ATTEMPTS) { profFinish("count"); return; }
    const due = now - run.lastAttempt >= profCadence(elapsed, run.throttled);
    if (run.decoding) {
      if (now - run.pending.decodeStart > PROF_DECODE_TIMEOUT) {
        try {
          run.pending.img.onload = null;
          run.pending.img.onerror = null;
          run.pending.img.src = "";
        } catch (_) { /* release best-effort */ }
        run.pending = null;
        run.decoding = false;
        run.attempted++;
        run.lastAttempt = now;
        profPushError(run, now, "decode-timeout");
      } else if (due) {
        // Previous image still decoding: record the drop, queue nothing.
        run.attempted++;
        run.lastAttempt = now;
        profPushError(run, now, "overlap-drop");
      }
      requestAnimationFrame(profTick);
      return;
    }
    if (!due) {
      run.rateSkips++;
      requestAnimationFrame(profTick);
      return;
    }
    profAttempt(run, now);
    if (profRun && profRun.active) requestAnimationFrame(profTick);
  }

  function profStart(auto) {
    if (!pinkprofOn) return false;
    if (profRun && profRun.active) return false;
    if (typeof requestAnimationFrame !== "function") return false;
    profRelease();
    profRun = {
      active: true, t0: performance.now(), lastAttempt: -1e9, attempted: 0,
      decoding: false, pending: null,
      frames: [], costs: [], blank: 0, fail: 0, rateSkips: 0,
      base: null, det0: 0, throttled: false,
      keep: { healthy: null, changed: null, stable: null }, cand: null,
      result: null,
      id: profNextRunId++, auto: !!auto, markT: null, markSeq: -1, markOverwritten: false,
    };
    try { console.log("[pinkprof] start run=" + profRun.id + ": close inventory now"); } catch (_) { /* console best-effort */ }
    requestAnimationFrame(profTick);
    return true;
  }

  // Inventory-close marker for the delayed-fire vs latched-state split.
  // Memory-only: stamps the current clock reading plus the frame count into
  // the active run. Clicks outside a run are ignored. A second click in the
  // same run overwrites and is flagged, so the operator protocol can keep
  // using the first mark from the console history.
  function profMark() {
    var run = profRun;
    if (!pinkprofOn || !run || !run.active) {
      try { console.log("[pinkprof] mark-ignored:idle"); } catch (_) { /* console best-effort */ }
      return false;
    }
    var now = performance.now();
    if (run.markT !== null) run.markOverwritten = true;
    run.markT = now;
    run.markSeq = run.frames.length;
    try { console.log("[pinkprof] mark#" + run.id + "=" + now + (run.markOverwritten ? " mark-overwritten" : "")); } catch (_) { /* console best-effort */ }
    return true;
  }

  function profRelease() {
    if (profRun) {
      profRun.keep = { healthy: null, changed: null, stable: null };
      profRun.cand = null;
      profRun.pending = null;
    }
    profClearLinks();
    try { window.__pinkprofPngs = null; } catch (_) { /* release best-effort */ }
  }

  function profStop(manual) {
    const run = profRun;
    if (!run || !run.active) {
      if (manual) profRelease();
      return false;
    }
    run.active = false;
    try {
      if (run.pending && run.pending.img) {
        run.pending.img.onload = null;
        run.pending.img.onerror = null;
      }
    } catch (_) { /* release best-effort */ }
    run.pending = null;
    run.decoding = false;
    const n = run.frames.length;
    profRelease();
    try { console.log("[pinkprof] stopped n=" + n); } catch (_) { /* console best-effort */ }
    try { report("prof-stop", { n: String(n) }); } catch (_) { /* beacon best-effort */ }
    return true;
  }

  function profClearLinks() {
    for (const a of profLinks) {
      try {
        if (a && a.parentNode) a.parentNode.removeChild(a);
      } catch (_) { /* removal best-effort */ }
    }
    profLinks = [];
  }

  function profShowLinks(run) {
    profClearLinks();
    const items = [
      ["tool-pink-prof-healthy", "prof healthy", run.keep.healthy],
      ["tool-pink-prof-changed", "prof changed", run.keep.changed],
      ["tool-pink-prof-stable", "prof stable", run.keep.stable],
    ];
    let top = 8;
    for (const [id, label, entry] of items) {
      if (!entry) continue;
      let a = null;
      try {
        a = document.getElementById(id);
      } catch (_) { a = null; }
      if (!a) {
        try {
          a = document.createElement("a");
        } catch (_) { break; }
      }
      if (!a) break;
      a.id = id;
      a.textContent = label + " (#" + entry.seq + " " + Math.round(entry.len / 1024) + "k)";
      try { a.href = entry.url; } catch (_) { /* href best-effort */ }
      try {
        a.style.cssText = "position:fixed;left:8px;top:" + top + "px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      } catch (_) { /* style best-effort */ }
      try { document.body.appendChild(a); } catch (_) { /* attach best-effort */ }
      profLinks.push(a);
      top += 32;
    }
    try {
      console.log("[pinkprof] pngs: window.__pinkprofPngs {healthy,changed,stable} + " + profLinks.length + " link(s) at left");
    } catch (_) { /* console best-effort */ }
  }

  function profFinish(endReason) {
    const run = profRun;
    if (!run || !run.active) return;
    run.active = false;
    run.decoding = false;
    run.pending = null;
    run.cand = null;
    const a = profAnalyze(run.frames);
    let terminal;
    if (a.usable === 0 && a.blank === 0) terminal = "SAMPLE_FAILED";
    else if (a.blank + a.fail > run.attempted / 2) terminal = "PROFILER_AMBIGUOUS";
    else if (a.firstChanged === -1) terminal = "PROFILER_NO_TRANSITION";
    else terminal = "PROFILER_OK";
    const med = Math.round(profMedian(run.costs));
    run.result = {
      terminal: terminal, end: endReason, usable: a.usable, blank: a.blank, fail: a.fail,
      lastHealthy: a.lastHealthy, firstChanged: a.firstChanged, firstStable: a.firstStable,
      tChanged: a.tChanged, tStable: a.tStable, cls: a.cls, order: a.order,
      med: med, throttled: run.throttled, skips: run.rateSkips, attempted: run.attempted,
    };
    try {
      window.__pinkprofPngs = {
        healthy: run.keep.healthy ? run.keep.healthy.url : null,
        changed: run.keep.changed ? run.keep.changed.url : null,
        stable: run.keep.stable ? run.keep.stable.url : null,
      };
    } catch (_) { /* console-ref best-effort */ }
    profShowLinks(run);
    const pngs = [run.keep.healthy, run.keep.changed, run.keep.stable]
      .map(function (k) { return k ? String(k.len) : "-"; }).join("/");
    const markStr = (run.markT === null || run.markT === undefined) ? "none" : String(run.markT);
    const text = "done n=" + a.usable + " blank=" + a.blank + " fail=" + a.fail +
      " lh=#" + a.lastHealthy + " fc=#" + a.firstChanged + " fs=#" + a.firstStable +
      " t=" + a.tChanged + "/" + a.tStable +
      " cls=" + (a.firstChanged === -1 ? "n/a" : a.cls) +
      " ord=" + (a.order || "n/a") +
      " med=" + med + "ms" +
      " thr=" + (run.throttled ? 1 : 0) + " pngs=" + pngs + " res=" + terminal +
      " run=" + run.id + " mark#" + run.id + "=" + markStr +
      (run.markOverwritten ? " mark-overwritten" : "");
    try { console.log("[pinkprof] " + text); } catch (_) { /* console best-effort */ }
    try {
      const summary = {
        n: String(a.usable), blank: String(a.blank), fail: String(a.fail),
        att: String(run.attempted), skip: String(run.rateSkips),
        lh: String(a.lastHealthy), fc: String(a.firstChanged), fs: String(a.firstStable),
        tfc: String(a.tChanged), tfs: String(a.tStable),
        cls: a.firstChanged === -1 ? "n/a" : a.cls, ord: a.order || "n/a",
        med: String(med), thr: run.throttled ? "1" : "0",
        pngs: pngs, res: terminal, end: endReason,
        run: String(run.id), mark: markStr,
      };
      if (run.markOverwritten) summary.markNote = "mark-overwritten";
      report("prof-summary", summary);
    } catch (_) { /* beacon best-effort */ }
    // Auto-rearm: exactly one follow-up run after a terminal that observed a
    // usable transition or a clean healthy run. Failure terminals never chain,
    // chained runs never chain again, and the follow-up starts unmarked.
    if (!run.auto && (terminal === "PROFILER_OK" || terminal === "PROFILER_NO_TRANSITION")) {
      profStart(true);
    }
  }

  function profState() {
    if (!profRun) return null;
    return {
      active: profRun.active, attempted: profRun.attempted,
      frames: profRun.frames.length, throttled: profRun.throttled,
      links: profLinks.length, result: profRun.result,
    };
  }

  // Pinktrace one-run command-level tracer (behind pinktrace flag).
  // Early hook wraps WebGPU entry points; all retained bytes are copied at
  // intercept time so later WASM heap reuse cannot mutate stored evidence.
  var TRACE_BUDGET = 32 * 1024 * 1024;
  var TRACE_KEEP_HEALTHY = 3;
  var TRACE_KEEP_PINK = 3;

  var traceState = null;
  var traceKeysWired = false;
  var traceCtxWrapped = false;

  function traceNewState() {
    return {
      enabled: false, phase: "idle", t0: 0,
      seq: 1, frameId: 0, submitId: 0, passId: 0, drawId: 0,
      nextRes: 1, hooks: [], appCalls: 0, diagCalls: 0,
      bytes: 0, evicted: 0, tombstones: [],
      res: { buf: {}, tex: {}, view: {}, sampler: {}, group: {}, pipe: {}, shader: {}, enc: {}, pass: {} },
      idByObj: null,
      draws: [], copies: [], submits: [], edges: [],
      curPass: null, curPipe: null, curTarget: null,
      curVB: {}, curIB: null, curGroups: {}, curView: null, curScissor: null,
      coralObs: {}, firstCoral: null, commandSeq: 1, pending: {}, pendingNext: 1,
      freezing: false, freezeReason: null, diagDevice: null, diagQueue: null,
      ring: [], pinnedHealthy: [], pinnedOnset: [], pinnedPink: [],
      markHealthySeq: -1, frozen: null,
    };
  }

  function traceEnsureState() {
    if (!traceState) {
      traceState = traceNewState();
      try { traceState.idByObj = new WeakMap(); } catch (_) { traceState.idByObj = null; }
    }
    return traceState;
  }

  function traceCopyBytes(src) {
    if (src === null || src === undefined) return null;
    try {
      if (typeof src === "number") return null;
      if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0));
      if (typeof Uint8Array !== "undefined" && src instanceof Uint8Array) return src.slice();
      if (typeof DataView !== "undefined" && src instanceof DataView) {
        return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
      }
      if (src && src.buffer instanceof ArrayBuffer && typeof src.byteOffset === "number" && typeof src.length === "number") {
        try { return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.length * (src.BYTES_PER_ELEMENT || 1))); }
        catch (_) { /* fall through to array path */ }
      }
      if (Array.isArray(src)) return new Uint8Array(src.map(function (v) { return v & 255; }));
      if (src && typeof src.length === "number") {
        var n = src.length | 0;
        var out = new Uint8Array(n);
        for (var i = 0; i < n; i++) out[i] = src[i] & 255;
        return out;
      }
    } catch (_) { return null; }
    return null;
  }

  function traceCopyDesc(d) {
    if (d === null || d === undefined) return d;
    try {
      if (typeof structuredClone === "function") return structuredClone(d);
    } catch (_) { /* fall back to JSON for plain data */ }
    try { return JSON.parse(JSON.stringify(d)); }
    catch (_) { return null; }
  }

  function traceHash(bytes) {
    if (!bytes || !bytes.length) return "00000000";
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = (h * 0x01000193) | 0;
    }
    var s = (h >>> 0).toString(16);
    while (s.length < 8) s = "0" + s;
    return s;
  }

  function traceNextSeq() {
    var st = traceEnsureState();
    var id = st.commandSeq;
    st.commandSeq++;
    return id;
  }

  function traceIdFor(obj, kind) {
    var st = traceEnsureState();
    var st = traceEnsureState();
    if (!obj || (typeof obj !== "object" && typeof obj !== "function")) return 0;
    var id = 0;
    try {
      if (st.idByObj) {
        id = st.idByObj.get(obj) || 0;
        if (!id) { id = st.nextRes++; st.idByObj.set(obj, id); }
      } else { id = st.nextRes++; }
    } catch (_) { id = st.nextRes++; }
    return id;
  }

  function traceAccount(n, ringEntry) {
    var st = traceEnsureState();
    st.bytes += (n | 0);
    if (ringEntry) st.ring.push(ringEntry);
    while (st.bytes > TRACE_BUDGET && st.ring.length) {
      var old = st.ring.shift();
      var freed = (old && old.bytes) | 0;
      st.bytes -= freed;
      st.evicted++;
      st.tombstones.push({ id: old.id || 0, kind: (old && old.kind) || "?", freed: freed });
      if (st.tombstones.length > 64) st.tombstones.shift();
    }
    return st.bytes;
  }

  function traceIsCoral(rgb) {
    if (!rgb || rgb.length < 3) return false;
    return closeTo([rgb[0], rgb[1], rgb[2]], CORAL);
  }

  function traceSampleStats(pixels) {
    var n = pixels.length;
    if (!n) return { pct: 0, uniform: false, coral: false, values: [] };
    var coral = 0;
    var first = pixels[0];
    var uniform = true;
    for (var i = 0; i < n; i++) {
      if (traceIsCoral(pixels[i])) coral++;
      if (uniform && !closeTo(pixels[i], first)) uniform = false;
    }
    var pct = coral / n * 100;
    return { pct: pct, uniform: uniform, coral: pct >= 95, values: pixels.slice(0, 5) };
  }

  function traceObserve(targetId, frame, pixels, optSeq) {
    var st = traceEnsureState();
    var stat = traceSampleStats(pixels);
    var effSeq = (optSeq === undefined || optSeq === null) ? (frame | 0) : (optSeq | 0);
    var key = String(targetId);
    var rec = st.coralObs[key] || { target: targetId, obs: [], consec: 0, coral: false, coralSeq: null };
    rec.obs.push({ frame: frame, seq: effSeq, pct: stat.pct, uniform: stat.uniform, coral: stat.coral });
    if (stat.coral) rec.consec++;
    else rec.consec = 0;
    if (rec.consec >= 2) {
      rec.coral = true;
      var n = rec.obs.length;
      var pairMin = rec.obs[n - 1].seq;
      if (rec.obs[n - 2].seq < pairMin) pairMin = rec.obs[n - 2].seq;
      if (rec.coralSeq === null || pairMin < rec.coralSeq) rec.coralSeq = pairMin;
    }
    st.coralObs[key] = rec;
    if (rec.coral && rec.consec === 2) { try { tracePinWindows({ kind: "onset", target: targetId, seq: effSeq, frame: frame }, true); } catch (_) { /* pin best-effort */ } }
    if (rec.coral) {
      var cand = (rec.coralSeq === null) ? effSeq : rec.coralSeq;
      if (!st.firstCoral || cand < st.firstCoral.commandSeq ||
          (cand === st.firstCoral.commandSeq && frame < st.firstCoral.frame)) {
        st.firstCoral = { target: targetId, frame: frame, pct: stat.pct, commandSeq: cand };
      }
    }
    return { coral: stat.coral, consec: rec.consec, seq: effSeq, isFirst: !!(rec.coral && st.firstCoral && st.firstCoral.target === targetId && st.firstCoral.frame === frame) };
  }
  function traceResolveOffsets(bindInfo, dynOffsets) {
    var bindings = (bindInfo && bindInfo.bindings) || [];
    var dynBinds = [];
    for (var i = 0; i < bindings.length; i++) if (bindings[i] && bindings[i].dynamic) dynBinds.push(bindings[i]);
    var supplied = dynOffsets === undefined || dynOffsets === null ? null : dynOffsets;
    if (!dynBinds.length) return { ok: true, effective: bindings.map(function (b) { return (b && b.base) | 0; }), fail: null };
    if (!supplied || supplied.length !== dynBinds.length) {
      return { ok: false, effective: [], fail: "OFFSET_RESOLUTION_FAIL", expected: dynBinds.length, got: supplied ? supplied.length : 0, raw: supplied ? Array.prototype.slice.call(supplied) : null };
    }
    var eff = [];
    var di = 0;
    for (var j = 0; j < bindings.length; j++) {
      var b = bindings[j];
      if (b && b.dynamic) eff.push(((b.base | 0) + (supplied[di++] | 0)) | 0);
      else eff.push((b && b.base) | 0);
    }
    return { ok: true, effective: eff, fail: null };
  }

  // Role deliberately excludes pass INSTANCE ids: passes are re-created per
  // frame, so instance equality would force every cross-frame verdict to
  // UNKNOWN. Pass ids stay recorded on every draw for manual review.
  function traceRoleKey(d) {
    return String(d.target === undefined ? "" : d.target) + "|" + String(d.args || "");
  }
  function traceAlignKey(d) {
    return traceRoleKey(d) + "|" + String(d.pipeline);
  }

  function traceFullKey(d) {
    return traceRoleKey(d) + "|" + String(d.pipeline) + "|" + String(d.coral ? 1 : 0) + "|" +
      String(d.binding === undefined ? "" : d.binding) + "|" + String(d.resource === undefined ? "" : d.resource);
  }

  function traceFamKey(d) {
    return String(d.target === undefined ? "" : d.target);
  }
  function traceClassifyAddedSub(healthy, pink) {
    var h = healthy || [];
    var p = pink || [];
    if (!h.length || !p.length) return "UNKNOWN";
    if (p.length > h.length) {
      var extra = p.length - h.length;
      for (var start = 0; start <= extra; start++) {
        var pre = true;
        for (var i = 0; i < start; i++) if (traceAlignKey(p[i]) !== traceAlignKey(h[i])) { pre = false; break; }
        if (!pre) continue;
        var suf = true;
        for (var j = 0; j < h.length - start; j++) if (traceAlignKey(p[start + extra + j]) !== traceAlignKey(h[start + j])) { suf = false; break; }
        if (!suf) continue;
        var midCoral = false;
        var famOk = true;
        var famRef = start < h.length ? traceFamKey(h[start]) : traceFamKey(h[h.length - 1]);
        for (var k = start; k < start + extra; k++) {
          if (p[k] && p[k].coral) midCoral = true;
          if (!p[k] || traceFamKey(p[k]) !== famRef) famOk = false;
        }
        if (midCoral && famOk) return "ADDED";
      }
      return "UNKNOWN";
    }
    if (p.length === h.length) {
      var mutated = false;
      for (var m = 0; m < h.length; m++) {
        if (traceRoleKey(p[m]) !== traceRoleKey(h[m])) return "UNKNOWN";
        if (p[m].pipeline !== h[m].pipeline || !!p[m].coral !== !!h[m].coral ||
            String(p[m].binding === undefined ? "" : p[m].binding) !== String(h[m].binding === undefined ? "" : h[m].binding) ||
            String(p[m].resource === undefined ? "" : p[m].resource) !== String(h[m].resource === undefined ? "" : h[m].resource)) mutated = true;
      }
      if (mutated) return "SUBSTITUTED";
      return "UNKNOWN";
    }
    return "UNKNOWN";
  }
  function traceJoinHealthy(pinkDraw, healthyDraws) {
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < (healthyDraws || []).length; i++) {
      var h = healthyDraws[i];
      var score = 0;
      if (h.pass === pinkDraw.pass) score += 4;
      if (h.target === pinkDraw.target) score += 4;
      if (h.pipeline === pinkDraw.pipeline) score += 2;
      else if (String(h.pipeFam || "") && h.pipeFam === pinkDraw.pipeFam) score += 1;
      if (String(h.args || "") === String(pinkDraw.args || "")) score += 2;
      var od = Math.abs((h.ordinal | 0) - (pinkDraw.ordinal | 0));
      if (od === 0) score += 3;
      else if (od === 1) score += 1;
      if (score > bestScore) { bestScore = score; best = h; }
    }
    if (!best) return { healthy: null, confidence: 0, diffs: ["no-candidate"] };
    var diffs = [];
    if (best.pipeline !== pinkDraw.pipeline) diffs.push("pipeline");
    if (!!best.coral !== !!pinkDraw.coral) diffs.push("coral");
    if (String(best.args || "") !== String(pinkDraw.args || "")) diffs.push("args");
    if (best.target !== pinkDraw.target) diffs.push("target");
    var conf = bestScore >= 10 ? "high" : (bestScore >= 6 ? "med" : "low");
    return { healthy: best, confidence: conf, diffs: diffs.length ? diffs : ["none"] };
  }

  function traceTagStage(label) {
    var s = String(label || "").toLowerCase();
    if (!s) return "unknown";
    if (s.indexOf("uber") !== -1 || s.indexOf("post") !== -1) return "uber";
    if (s.indexOf("scaler") !== -1 || s.indexOf("scale") !== -1 || s.indexOf("intermediate") !== -1) return "scaler";
    if (s.indexOf("frozen") !== -1 || s.indexOf("basetexture") !== -1 || s.indexOf("base_texture") !== -1) return "frozen";
    if (s.indexOf("composite") !== -1 || s.indexOf("final") !== -1 || s.indexOf("canvas") !== -1 || s.indexOf("blit") !== -1) return "final";
    return "unknown";
  }

  function traceWrapMethod(obj, name, fn) {
    if (!obj) return false;
    var orig = null;
    try { orig = obj[name]; } catch (_) { return false; }
    if (typeof orig !== "function") return false;
    try { if (orig.__pinktraceWrapped) return true; } catch (_) { /* tag unreadable */ }
    function wrapped() {
      var args = Array.prototype.slice.call(arguments);
      return fn.apply(this, [orig].concat(args));
    }
    try { wrapped.__pinktraceWrapped = true; wrapped.__pinktraceOrig = orig; } catch (_) { /* tag best-effort */ }
    try { obj[name] = wrapped; } catch (_) { return false; }
    try { traceEnsureState().hooks.push(String(name)); } catch (_) { /* hook log best-effort */ }
    return true;
  }

  function traceRegBuf(obj, desc) {
    var st = traceEnsureState();
    var id = traceIdFor(obj, "buf");
    var size = 0, usage = 0, mapped = false;
    try {
      size = (desc && desc.size) | 0;
      usage = (desc && desc.usage) | 0;
      mapped = !!(desc && desc.mappedAtCreation);
    } catch (_) { /* desc unreadable */ }
    var initBytes = null, initSha = null;
    if (mapped) {
      try {
        var view = obj["getMappedRange"] ? obj["getMappedRange"]() : null;
        initBytes = traceCopyBytes(view);
        if (initBytes) initSha = traceHash(initBytes);
      } catch (_) { initBytes = null; }
    }
    var canSrc = false;
    try { canSrc = (usage & 4) !== 0 || (usage & 8) !== 0; } catch (_) { /* usage check best-effort */ }
    st.res.buf[id] = { id: id, size: size, usage: usage, mappedAtCreation: mapped, initSha: initSha, writes: [], ranges: [], copySrc: canSrc, completeness: mapped && initBytes ? "COMPLETE" : (size ? "PARTIAL" : "UNKNOWN") };
    if (initBytes) { st.res.buf[id].initLen = initBytes.length; traceAccount(initBytes.length, { id: id, kind: "buf-init", bytes: initBytes.length }); st.res.buf[id].initBytes = initBytes; }
    return id;
  }

  function traceRegTex(obj, desc) {
    var st = traceEnsureState();
    var id = traceIdFor(obj, "tex");
    try { traceWrapTexView(obj, id); } catch (_) { /* view-map best-effort */ }
    function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
    st.res.tex[id] = {
      id: id, w: num(desc && desc.width), h: num(desc && desc.height), d: num(desc && desc.depthOrArrayLayers) || 1,
      format: String((desc && desc.format) || ""), usage: num(desc && desc.usage),
      mip: num(desc && desc.mipLevelCount) || 1, samples: num(desc && desc.sampleCount) || 1,
      writes: [], copies: [], views: [], label: String((desc && desc.label) || ""),
      stage: traceTagStage((desc && desc.label) || ""), completeness: "UNKNOWN",
    };
    return id;
  }

  function traceRecordWriteBuf(bufId, dstOffset, srcBytes) {
    var st = traceEnsureState();
    var copy = traceCopyBytes(srcBytes);
    var len = copy ? copy.length : 0;
    var e = st.res.buf[bufId];
    if (e) {
      e.writes.push({ off: dstOffset | 0, len: len, sha: copy ? traceHash(copy) : null, seq: traceNextSeq() });
      e.ranges.push({ off: dstOffset | 0, len: len });
      if (copy) { e.shadowLen = len; e.shadowSha = traceHash(copy); e.completeness = "PARTIAL"; }
    }
    if (copy) traceAccount(len, { id: bufId, kind: "buf-write", bytes: len });
    return copy;
  }
  function traceRecordDraw(info) {
    var st = traceEnsureState();
    st.appCalls++;
    var id = st.drawId++;
    var frozen = (st.phase === "freezing" || st.phase === "draining");
    var rec = {
      id: id, frame: st.frameId, submit: st.submitId, pass: st.passId,
      seq: (info.seq === undefined || info.seq === null) ? traceNextSeq() : (info.seq | 0),
      ordinal: info.ordinal | 0, pipeline: info.pipeline || 0, pipeFam: info.pipeFam || "",
      target: info.target || 0, targets: info.targets ? info.targets.slice() : [info.target || 0],
      args: info.args || "", indexed: !!info.indexed, coral: !!info.coral,
      viewport: traceCopyDesc(info.viewport), scissor: traceCopyDesc(info.scissor),
      vb: traceCopyDesc(info.vb), ib: traceCopyDesc(info.ib),
      groups: traceCopyDesc(info.groups), effOff: (info.effOff || []).slice(),
      uniSha: info.uniSha || null, uniLen: info.uniLen || 0, tex: traceCopyDesc(info.tex),
      bytes: 0, postFreeze: frozen,
    };
    rec.bytes = 256;
    st.draws.push(rec);
    st.edges.push({ kind: "DRAW", draw: id, target: rec.target, frame: rec.frame, seq: rec.seq });
    if (!frozen) traceAccount(rec.bytes, { id: id, kind: "draw", bytes: rec.bytes });
    if (st.draws.length > 4096) st.draws.shift();
    return rec;
  }
  function traceRecordCopy(kind, src, dst, n) {
    var st = traceEnsureState();
    st.appCalls++;
    var frozen = (st.phase === "freezing" || st.phase === "draining");
    var rec = { id: st.copies.length, kind: kind, src: src, dst: dst, len: n | 0, frame: st.frameId, seq: traceNextSeq(), postFreeze: frozen };
    st.copies.push(rec);
    st.edges.push({ kind: "COPY", src: src, dst: dst, frame: rec.frame, seq: rec.seq, op: kind });
    if (!frozen) traceAccount(64, { id: rec.id, kind: "copy", bytes: 64 });
    return rec;
  }
  function tracePinWindows(frameRec, coral) {
    var st = traceEnsureState();
    if (coral) {
      if (!st.pinnedOnset.length) st.pinnedOnset.push(traceCopyDesc(frameRec));
      st.pinnedPink.push(traceCopyDesc(frameRec));
      if (st.pinnedPink.length > TRACE_KEEP_PINK) st.pinnedPink.shift();
    } else {
      st.pinnedHealthy.push(traceCopyDesc(frameRec));
      if (st.pinnedHealthy.length > TRACE_KEEP_HEALTHY) st.pinnedHealthy.shift();
    }
  }

  function traceExportUniform(bufId, binding, declared, dynVec, size) {
    var st = traceEnsureState();
    var e = st.res.buf[bufId];
    var wantDyn = !!(dynVec && dynVec.length) || binding === "dynamic";
    var res = traceResolveOffsets({ bindings: [{ bufferId: bufId, base: declared | 0, size: size | 0, dynamic: wantDyn }] }, dynVec);
    var eff = res.ok && res.effective.length ? res.effective[0] : null;
    var hasBytes = !!(e && (e.initBytes || e.shadowSha));
    return {
      buffer: bufId, binding: binding, declared: declared | 0,
      dynamic: dynVec ? Array.prototype.slice.call(dynVec) : [],
      effective: eff, size: size | 0,
      sha: (e && (e.shadowSha || e.initSha)) || null,
      completeness: !res.ok ? "OFFSET_RESOLUTION_FAIL" : (hasBytes ? "COMPLETE" : "UNKNOWN"),
      fail: res.fail || null,
    };
  }

  var TRACE_READBACK_FORMATS = { "rgba8unorm": 1, "bgra8unorm": 1, "rgba8unorm-srgb": 1, "bgra8unorm-srgb": 1 };

  function tracePaddedBytesPerRow(w) {
    return Math.ceil(((w | 0) * 4) / 256) * 256;
  }

  function traceDescribeReadbackSupport(desc) {
    var d = desc || {};
    var w = d.width | 0, h = d.height | 0;
    if (!(w > 0 && h > 0)) return { ok: false, reason: "READBACK_EMPTY_TARGET" };
    var fmt = String(d.format || "").toLowerCase();
    if (!TRACE_READBACK_FORMATS[fmt]) return { ok: false, reason: "READBACK_UNSUPPORTED_FORMAT", format: String(d.format || "") };
    var samples = d.sampleCount | 0 || 1;
    if (samples > 1) return { ok: false, reason: "READBACK_UNSUPPORTED_SAMPLES" };
    var usage = d.usage | 0;
    if (!(usage & 1)) return { ok: false, reason: "READBACK_UNSUPPORTED_USAGE" };
    return { ok: true, w: w, h: h, format: fmt, padded: tracePaddedBytesPerRow(w) };
  }

  function tracePendingAdd(rec) {
    var st = traceEnsureState();
    var id = st.pendingNext++;
    rec.id = id;
    st.pending[id] = rec;
    return id;
  }

  function tracePendingRemove(id) {
    var st = traceEnsureState();
    try { delete st.pending[id]; } catch (_) { st.pending[id] = null; }
    try { traceMaybeFinishFreeze(); } catch (_) { /* drain best-effort */ }
  }

  function tracePendingCount() {
    var st = traceEnsureState();
    var n = 0;
    for (var k in st.pending) if (st.pending[k]) n++;
    return n;
  }

  function traceAllSettled(list) {
    try {
      if (typeof Promise === "function" && Promise.allSettled) return Promise.allSettled(list);
    } catch (_) { /* fall back below */ }
    return Promise.all(list.map(function (p) {
      return Promise.resolve(p).then(function (v) { return { status: "fulfilled", value: v }; },
        function (e) { return { status: "rejected", reason: e }; });
    }));
  }

  function traceAwaitSettled() {
    var st = traceEnsureState();
    var list = [];
    for (var k in st.pending) if (st.pending[k] && st.pending[k].promise) list.push(st.pending[k].promise);
    return traceAllSettled(list);
  }

  function traceRequestReadback(targetId, commandSeq, startFn, onDone) {
    var st = traceEnsureState();
    st.diagCalls++;
    var rec = { target: targetId, seq: (commandSeq | 0), settled: false, promise: null, pixels: 0, coral: false };
    var id = tracePendingAdd(rec);
    function done(res) {
      try { if (onDone) onDone(rec, res || {}); } catch (_) { /* bookkeeping best-effort */ }
      tracePendingRemove(id);
    }
    var p = null;
    try { p = startFn(rec); }
    catch (e) {
      rec.settled = true;
      rec.error = String((e && e.message) || e).slice(0, 120);
      done({ status: "READBACK_FAILED" });
      return Promise.resolve({ status: "start-failed", id: id });
    }
    rec.promise = Promise.resolve(p).then(function (out) {
      rec.settled = true;
      try {
        if (out && out.bytes) {
          var px = traceDecodeStaging(out.bytes, out.w, out.h, out.rowPitch, out.format);
          var s0 = traceSampleStats(px);
          rec.pixels = px.length;
          rec.pct = s0.pct;
          rec.coral = s0.coral;
          traceObserve(targetId, traceEnsureState().frameId, px, rec.seq);
          var st2 = traceEnsureState();
          if (st2.firstCoral && st2.firstCoral.target === targetId && !st2.firstCoral.pixels) {
            var keep = px.slice(0, 261).map(function (q) { return [q[0], q[1], q[2]]; });
            st2.firstCoral.pixels = keep;
            traceAccount(keep.length * 3, { id: targetId, kind: "first-pixels", bytes: keep.length * 3 });
          }
        } else { rec.status = (out && out.status) || "EMPTY"; }
      } catch (e) { rec.error = String((e && e.message) || e).slice(0, 120); }
      done({ status: "READBACK_DONE" });
      return rec;
    }, function (e) {
      rec.settled = true;
      rec.error = String((e && e.message) || e).slice(0, 120);
      done({ status: "READBACK_FAILED" });
      return rec;
    });
    return rec.promise;
  }

  function traceDecodeStaging(mapped, w, h, pitch, format) {
    var out = [];
    var bgra = String(format || "").toLowerCase().indexOf("bgra") === 0;
    function push(x, y) {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      var o = y * pitch + x * 4;
      if (o + 2 >= mapped.length) return;
      var r = mapped[o], g = mapped[o + 1], b = mapped[o + 2];
      out.push(bgra ? [b, g, r] : [r, g, b]);
    }
    var fr = [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]];
    for (var i = 0; i < fr.length; i++) {
      push(Math.min(w - 1, Math.round(fr[i][0] * (w - 1))), Math.min(h - 1, Math.round(fr[i][1] * (h - 1))));
    }
    for (var gy = 0; gy < 16 && gy < h; gy++) {
      for (var gx = 0; gx < 16 && gx < w; gx++) {
        push(Math.round(gx * (w - 1) / 15), Math.round(gy * (h - 1) / 15));
      }
    }
    return out;
  }

  function traceRecordDiagCopy(kind, src, dst, n) {
    var st = traceEnsureState();
    st.diagCalls++;
    var frozen = (st.phase === "freezing" || st.phase === "draining");
    var rec = { id: st.copies.length, kind: "DIAG_" + kind, src: src, dst: dst, len: n | 0, frame: st.frameId, seq: traceNextSeq(), diag: true, postFreeze: frozen };
    st.copies.push(rec);
    st.edges.push({ kind: "DIAG_COPY", src: src, dst: dst, frame: rec.frame, seq: rec.seq, op: kind, diag: true });
    traceAccount(64, { id: rec.id, kind: "diag-copy", bytes: 64 });
    return rec;
  }

  function traceReadbackTexture(targetId, srcTex, desc, io) {
    var st = traceEnsureState();
    var seq = traceNextSeq();
    var d = desc || {};
    var sup = traceDescribeReadbackSupport(d);
    function note(status) {
      try {
        var e = st.res.tex[targetId];
        if (e) e.readback = { status: status, seq: seq, desc: traceCopyDesc(d) };
      } catch (_) { /* provenance best-effort */ }
      return { status: status, seq: seq };
    }
    if (!sup.ok) return note(sup.reason);
    var ops = io || {};
    var device = ops.device || st.diagDevice;
    var queue = ops.queue || st.diagQueue || (device && device.queue);
    var mapRead = 1, copyDst = 8, mapMode = 1;
    try {
      if (ops.bufUsage) {
        if (ops.bufUsage.MAP_READ) mapRead = ops.bufUsage.MAP_READ;
        if (ops.bufUsage.COPY_DST) copyDst = ops.bufUsage.COPY_DST;
      } else if (typeof GPUBufferUsage !== "undefined") {
        if (GPUBufferUsage.MAP_READ) mapRead = GPUBufferUsage.MAP_READ;
        if (GPUBufferUsage.COPY_DST) copyDst = GPUBufferUsage.COPY_DST;
      }
      if (ops.mapMode && ops.mapMode.READ) mapMode = ops.mapMode.READ;
      else if (typeof GPUMapMode !== "undefined" && GPUMapMode.READ) mapMode = GPUMapMode.READ;
    } catch (_) { /* constants best-effort */ }
    if (!device || !queue) return note("READBACK_NO_DEVICE");
    var w = sup.w, h = sup.h, pitch = sup.padded, fmt = sup.format;
    function startFn() {
      var staging = device.createBuffer({ size: pitch * h, usage: mapRead | copyDst, label: "pinktrace-staging" });
      var enc = device.createCommandEncoder({ label: "pinktrace-readback" });
      try {
        enc.copyTextureToBuffer({ texture: srcTex }, { buffer: staging, bytesPerRow: pitch, rowsPerImage: h }, { width: w, height: h, depthOrArrayLayers: 1 });
      } catch (e) {
        try { if (staging.destroy) staging.destroy(); } catch (_) { /* release best-effort */ }
        throw e;
      }
      var cmds = enc;
      try { cmds = enc.finish ? enc.finish() : enc; } catch (_) { cmds = enc; }
      try { queue.submit([cmds]); }
      catch (e) {
        try { if (staging.destroy) staging.destroy(); } catch (_) { /* release best-effort */ }
        throw e;
      }
      traceRecordDiagCopy("copyTextureToBuffer", targetId, traceIdFor(staging, "buf"), pitch * h);
      var mapped = null;
      try { mapped = staging.mapAsync ? staging.mapAsync(mapMode) : null; }
      catch (e) {
        try { if (staging.destroy) staging.destroy(); } catch (_) { /* release best-effort */ }
        throw e;
      }
      return Promise.resolve(mapped).then(function () {
        var view = null;
        try { view = staging.getMappedRange ? staging.getMappedRange() : null; }
        catch (e) {
          try { if (staging.unmap) staging.unmap(); } catch (_) { /* release best-effort */ }
          try { if (staging.destroy) staging.destroy(); } catch (_) { /* release best-effort */ }
          throw e;
        }
        var copy = traceCopyBytes(view);
        try { if (staging.unmap) staging.unmap(); } catch (_) { /* release best-effort */ }
        try { if (staging.destroy) staging.destroy(); } catch (_) { /* release best-effort */ }
        if (!copy) throw new Error("empty-mapped-range");
        return { bytes: copy, w: w, h: h, rowPitch: pitch, format: fmt };
      });
    }
    try {
      note("PENDING");
      traceRequestReadback(targetId, seq, startFn, function (rec) {
        try {
          var e = st.res.tex[targetId];
          if (e) {
            if (rec.error) e.readback = { status: "READBACK_FAILED", seq: seq, error: rec.error };
            else if (rec.pct !== undefined) e.readback = { status: rec.coral ? "CORAL" : "HEALTHY", seq: seq, pct: rec.pct };
            else e.readback = { status: rec.status || "READBACK_FAILED", seq: seq };
          }
        } catch (_) { /* provenance best-effort */ }
      });
    } catch (e) { return note("READBACK_FAILED"); }
    return { status: "PENDING", seq: seq };
  }

  function traceSettleProvenance() {
    var st = traceEnsureState();
    if (st.settled) return;
    st.settled = true;
    try {
      var mh = (st.markHealthySeq === undefined || st.markHealthySeq === null || st.markHealthySeq < 0) ? 0 : st.markHealthySeq;
      var cap = st.firstCoral ? st.firstCoral.commandSeq : null;
      for (var i = 0; i < st.draws.length; i++) {
        var dr = st.draws[i];
        if (dr.coral) continue;
        var rec = st.coralObs[String(dr.target)];
        if (!rec || !rec.coral) continue;
        if (dr.id < mh) continue;
        if (cap !== null && cap !== undefined && (dr.seq | 0) > cap) continue;
        dr.coral = true;
      }
    } catch (_) { /* settle best-effort */ }
  }
  function traceDrainLoop() {
    var st = traceEnsureState();
    if (tracePendingCount() > 0) {
      st.freezePromise = traceAwaitSettled().then(function () { traceDrainLoop(); });
      return st.freezePromise;
    }
    traceMaybeFinishFreeze();
    return true;
  }

  function traceMaybeFinishFreeze() {
    var st = traceEnsureState();
    if (!st.freezing || st.phase !== "draining") return false;
    if (tracePendingCount() > 0) return false;
    try { traceSettleProvenance(); } catch (_) { /* settle best-effort */ }
    st.phase = "frozen";
    st.freezing = false;
    var summary = traceCompactSummary();
    try { console.log("[pinktrace] frozen drain " + summary); } catch (_) { /* console best-effort */ }
    try { report("pinktrace-frozen", { reason: String(st.freezeReason || "drain").slice(0, 40), draws: String(st.draws.length), bytes: String(st.bytes) }); } catch (_) { /* beacon best-effort */ }
    try { window.__pinktraceLast = traceExport(); } catch (_) { /* ref best-effort */ }
    return true;
  }

  function traceBufBytes(bufId) {
    var st = traceEnsureState();
    var e = st.res.buf[bufId];
    if (!e) return { bytes: null, sha: null, completeness: "UNKNOWN", reason: "NO_BUFFER_RECORD" };
    if (e.initBytes) {
      if (e.initBytes.length > 65536) return { bytes: null, sha: e.initSha, completeness: "PARTIAL", reason: "TRUNCATED_LARGE" };
      return { bytes: e.initBytes.slice(), sha: e.initSha, completeness: "COMPLETE" };
    }
    if (e.shadowSha) return { bytes: null, sha: e.shadowSha, completeness: "PARTIAL", reason: "WRITE_SHADOW_ONLY" };
    return { bytes: null, sha: null, completeness: "UNKNOWN", reason: "NO_CPU_SHADOW" };
  }

  function traceEnrichDraw(d) {
    var st = traceEnsureState();
    if (!d) return null;
    function dynCount(gid) {
      try {
        var gi = st.res.group[gid];
        if (!gi || !gi.bindings) return 0;
        var n = 0;
        for (var q = 0; q < gi.bindings.length; q++) if (gi.bindings[q].dynamic) n++;
        return n;
      } catch (_) { return 0; }
    }
    var targets = d.targets ? d.targets.slice() : [d.target || 0];
    var vb = [];
    try {
      var slots = Object.keys(d.vb || {});
      for (var vi = 0; vi < slots.length; vi++) {
        var ve = d.vb[slots[vi]] || {};
        var bb = traceBufBytes(ve.buffer | 0);
        vb.push({ slot: slots[vi] | 0, buffer: ve.buffer | 0, offset: ve.off | 0, size: ve.size | 0, sha: bb.sha, bytes: bb.bytes, completeness: bb.completeness, reason: bb.reason || null });
      }
    } catch (_) { vb = []; }
    var ib = null;
    try {
      if (d.ib && d.ib.buffer) {
        var ibq = traceBufBytes(d.ib.buffer | 0);
        ib = { buffer: d.ib.buffer | 0, format: String(d.ib.format || ""), offset: d.ib.off | 0, size: d.ib.size | 0, sha: ibq.sha, bytes: ibq.bytes, completeness: ibq.completeness, reason: ibq.reason || null };
      } else { ib = { status: "UNKNOWN", reason: d.indexed ? "NO_INDEX_BUFFER_BYTES" : "NON_INDEXED_DRAW" }; }
    } catch (_) { ib = { status: "UNKNOWN", reason: "IB_READ_FAILED" }; }
    var groups = [];
    var uniforms = [];
    var textures = [];
    try {
      var gidx = Object.keys(d.groups || {});
      for (var gi = 0; gi < gidx.length; gi++) {
        var g = d.groups[gidx[gi]] || {};
        var ginfo = st.res.group[g.group];
        var ents = [];
        if (ginfo && ginfo.bindings) {
          for (var bi = 0; bi < ginfo.bindings.length; bi++) {
            var be = ginfo.bindings[bi];
            if (be.kind === "texture" || be.kind === "view-or-sampler") {
              var tx = st.res.tex[be.view || be.res] || null;
              ents.push({ binding: be.binding, kind: "texture", view: be.view || be.res || 0, format: tx ? tx.format : "UNKNOWN", dimensions: tx ? [tx.w, tx.h] : null, sample: tx && tx.readback ? tx.readback.status : "UNKNOWN", status: tx ? "KNOWN" : "UNKNOWN" });
              textures.push({ binding: be.binding, view: be.view || be.res || 0, format: tx ? tx.format : "UNKNOWN", dimensions: tx ? [tx.w, tx.h] : null, sample: tx && tx.readback ? tx.readback.status : "UNKNOWN" });
            } else if (be.kind === "sampler") {
              ents.push({ binding: be.binding, kind: "sampler", sampler: be.sampler || 0 });
            } else if (be.kind === "unknown") {
              ents.push({ binding: be.binding, kind: "unknown", status: "UNKNOWN", reason: "UNRECOGNIZED_ENTRY" });
            } else {
              var dyn = (g.dyn || []).slice();
              var eff = be.base | 0, efail = null;
              if (be.dynamic) {
                if (dyn.length === 1 && dynCount(g.group) <= 1) eff = (be.base | 0) + (dyn[0] | 0);
                else { eff = null; efail = "OFFSET_RESOLUTION_FAIL"; }
              }
              var ub = traceBufBytes(be.buffer || 0);
              ents.push({ binding: be.binding, kind: "buffer", buffer: be.buffer || 0, base: be.base | 0, size: be.size | 0, dynamic: !!be.dynamic, effective: eff, sha: ub.sha, completeness: efail || ub.completeness, reason: efail || ub.reason || null });
              uniforms.push({ buffer: be.buffer || 0, binding: be.binding, base: be.base | 0, dynamic: dyn, effective: eff, size: be.size | 0, bytes: ub.bytes, sha: ub.sha, completeness: efail || ub.completeness, fail: efail, reason: ub.reason || null });
            }
          }
        }
        groups.push({ index: gidx[gi] | 0, group: g.group || 0, dyn: (g.dyn || []).slice(), eff: (g.eff || []).slice(), entries: ents });
      }
    } catch (_) { /* groups best-effort */ }
    var prev = null, next = null;
    try {
      var di = -1;
      for (var qi = 0; qi < st.draws.length; qi++) if (st.draws[qi].id === d.id) { di = qi; break; }
      if (di > 0) { var pd = st.draws[di - 1]; prev = { id: pd.id, seq: pd.seq, pipeline: pd.pipeline, target: pd.target }; }
      if (di !== -1 && di < st.draws.length - 1) { var nd = st.draws[di + 1]; next = { id: nd.id, seq: nd.seq, pipeline: nd.pipeline, target: nd.target }; }
    } catch (_) { /* neighbors best-effort */ }
    var producers = [], consumers = [];
    try {
      for (var ci = 0; ci < st.copies.length; ci++) {
        var cp = st.copies[ci];
        for (var ti = 0; ti < targets.length; ti++) {
          if (cp.dst === targets[ti] && (cp.seq | 0) < (d.seq | 0) && producers.length < 8) producers.push({ id: cp.id, kind: cp.kind, src: cp.src, dst: cp.dst, seq: cp.seq, diag: !!cp.diag });
          if (cp.src === targets[ti] && (cp.seq | 0) > (d.seq | 0) && consumers.length < 8) consumers.push({ id: cp.id, kind: cp.kind, src: cp.src, dst: cp.dst, seq: cp.seq, diag: !!cp.diag });
        }
      }
      var seenBufs = {};
      function feedWrites(bufId) {
        if (!bufId || seenBufs[bufId]) return;
        seenBufs[bufId] = 1;
        var be2 = st.res.buf[bufId];
        if (!be2 || !be2.writes) return;
        for (var wi = be2.writes.length - 1; wi >= 0 && producers.length < 12; wi--) {
          var wr = be2.writes[wi];
          if ((wr.seq | 0) < (d.seq | 0)) { producers.push({ kind: "WRITE", buffer: bufId, off: wr.off, len: wr.len, sha: wr.sha, seq: wr.seq }); break; }
        }
      }
      for (var fi = 0; fi < vb.length; fi++) feedWrites(vb[fi].buffer);
      for (var ui = 0; ui < uniforms.length; ui++) feedWrites(uniforms[ui].buffer);
      if (ib && ib.buffer) feedWrites(ib.buffer);
    } catch (_) { /* chains best-effort */ }
    return {
      id: d.id, seq: (d.seq === undefined ? null : d.seq), frame: d.frame, submit: d.submit, pass: d.pass,
      ordinal: d.ordinal, targets: targets, pipeline: d.pipeline, pipeFam: d.pipeFam || "",
      indexed: !!d.indexed, args: d.args || "", coral: !!d.coral, postFreeze: !!d.postFreeze,
      vb: vb, ib: ib, groups: groups, uniforms: uniforms, textures: textures,
      viewport: d.viewport ? traceCopyDesc(d.viewport) : { status: "UNKNOWN", reason: "NOT_SET" },
      scissor: d.scissor ? traceCopyDesc(d.scissor) : { status: "UNKNOWN", reason: "NOT_SET" },
      prev: prev, next: next, producers: producers, consumers: consumers,
    };
  }

  function traceExport() {
    var st = traceEnsureState();
    var healthy = st.pinnedHealthy.slice();
    var pink = st.pinnedPink.slice();
    var flatH = st.draws.filter(function (d) { return !d.coral; }).slice(-16).map(function (d) { return { pipeline: d.pipeline, coral: d.coral, args: d.args, pass: d.pass, target: d.target }; });
    var flatP = st.draws.filter(function (d) { return d.coral; }).slice(-16).map(function (d) { return { pipeline: d.pipeline, coral: d.coral, args: d.args, pass: d.pass, target: d.target }; });
    var verdict = traceClassifyAddedSub(flatH.length ? flatH : [{ pipeline: 1, coral: false, args: "a" }], flatP.length ? flatP : [{ pipeline: 1, coral: false, args: "a" }]);
    var sus = null;
    for (var i = st.draws.length - 1; i >= 0; i--) if (st.draws[i].coral) { sus = st.draws[i]; break; }
    if (!sus && st.draws.length) sus = st.draws[st.draws.length - 1];
    var enr = sus ? traceEnrichDraw(sus) : null;
    return {
      summary: { phase: st.phase, frames: st.frameId, draws: st.draws.length, copies: st.copies.length, hooks: st.hooks.slice(), appCalls: st.appCalls, diagCalls: st.diagCalls, bytes: st.bytes, evicted: st.evicted, pending: tracePendingCount(), seq: st.commandSeq },
      "first-coral": st.firstCoral ? traceCopyDesc(st.firstCoral) : null,
      "resource-graph": { edges: st.edges.slice(-256), draws: st.draws.length, copies: st.copies.length },
      "healthy-window": healthy,
      "onset-window": st.pinnedOnset.slice(),
      "pink-window": pink,
      "suspicious-draw": enr,
      uniforms: enr ? enr.uniforms : [],
      textures: Object.keys(st.res.tex).map(function (k) { return st.res.tex[k]; }).slice(-32),
      "copy-chain": st.copies.slice(-128),
      "added-substituted": { verdict: st.draws.length ? verdict : "UNKNOWN", healthy: flatH.length, pink: flatP.length },
      health: { bytes: st.bytes, budget: TRACE_BUDGET, tombstones: st.tombstones.slice(-16), hooks: st.hooks.length, pending: tracePendingCount() },
      draws: st.draws.slice(-64),
      resources: { bufs: Object.keys(st.res.buf).length, texs: Object.keys(st.res.tex).length, groups: Object.keys(st.res.group).length, pipes: Object.keys(st.res.pipe).length },
      "coral-observations": traceCopyDesc(st.coralObs),
      provenance: st.firstCoral ? { target: st.firstCoral.target, frame: st.firstCoral.frame, commandSeq: st.firstCoral.commandSeq, draw: sus ? sus.id : null, drawSeq: (sus && sus.seq !== undefined) ? sus.seq : null, producers: enr ? enr.producers : [], consumers: enr ? enr.consumers : [] } : null,
      "stage-tags": Object.keys(st.res.tex).map(function (k) { return { id: k, stage: st.res.tex[k].stage }; }),
    };
  }
  function traceCompactSummary() {
    try {
      var e = traceExport();
      return "phase=" + e.summary.phase + " frames=" + e.summary.frames + " draws=" + e.summary.draws +
        " first=" + (e["first-coral"] ? (e["first-coral"].target + "@" + e["first-coral"].frame) : "none") +
        " verdict=" + e["added-substituted"].verdict + " bytes=" + e.summary.bytes;
    } catch (_) { return "export-failed"; }
  }

  function traceFreezeExport(reason) {
    var st = traceEnsureState();
    if (st.freezing || st.phase === "draining") return st.freezePromise || true;
    if (tracePendingCount() === 0) {
      st.phase = "frozen";
      var summary = traceCompactSummary();
      try { console.log("[pinktrace] frozen " + reason + " " + summary); } catch (_) { /* console best-effort */ }
      try { report("pinktrace-frozen", { reason: String(reason).slice(0, 40), draws: String(st.draws.length), bytes: String(st.bytes) }); } catch (_) { /* beacon best-effort */ }
      try { window.__pinktraceLast = traceExport(); } catch (_) { /* ref best-effort */ }
      return true;
    }
    st.freezing = true;
    st.freezeReason = String(reason || "").slice(0, 40);
    st.phase = "draining";
    try { console.log("[pinktrace] draining reads=" + tracePendingCount()); } catch (_) { /* console best-effort */ }
    st.freezePromise = traceAwaitSettled().then(function () { traceDrainLoop(); });
    return st.freezePromise;
  }
  function traceOnKey(ev) {
    if (!ev || ev.repeat) return false;
    var code = "";
    try { code = ev.code || ev.key || ""; } catch (_) { code = ""; }
    if (code !== "KeyH" && code !== "KeyP" && code !== "h" && code !== "p") return false;
    try { if (ev.preventDefault) ev.preventDefault(); } catch (_) { /* best-effort */ }
    try { if (ev.stopPropagation) ev.stopPropagation(); } catch (_) { /* best-effort */ }
    try { if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); } catch (_) { /* best-effort */ }
    try { ev.cancelBubble = true; } catch (_) { /* best-effort */ }
    var st = traceEnsureState();
    if (code === "KeyH" || code === "h") {
      if (st.freezing || st.phase === "draining" || st.phase === "frozen") return false;
      st.phase = "tracing";
      st.markHealthySeq = st.draws.length;
      try { tracePinWindows({ kind: "mark-healthy", seq: st.markHealthySeq, commandSeq: st.commandSeq }, false); } catch (_) { /* pin best-effort */ }
      try { console.log("[pinktrace] mark-healthy seq=" + st.markHealthySeq); } catch (_) { /* console best-effort */ }
      try { report("pinktrace-mark", { seq: String(st.markHealthySeq) }); } catch (_) { /* beacon best-effort */ }
      return true;
    }
    traceFreezeExport("hotkey");
    return true;
  }
  function traceEnsureKeys() {
    if (traceKeysWired) return true;
    try {
      document.addEventListener("keydown", traceOnKey, true);
      traceKeysWired = true;
      return true;
    } catch (_) { return false; }
  }

  function traceWrapDevice(dev) {
    if (!dev) return false;
    var st = traceEnsureState();
    try { st.diagDevice = dev; } catch (_) { /* store best-effort */ }
    try { if (dev.queue) st.diagQueue = dev.queue; } catch (_) { /* store best-effort */ }
    traceWrapMethod(dev, "createBuffer", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { traceRegBuf(obj, desc); } catch (_) { /* record best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createTexture", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { traceRegTex(obj, desc); } catch (_) { /* record best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createBindGroup", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try {
        var id = traceIdFor(obj, "group");
        var entries = [];
        try {
          var list = (desc && desc.entries) || [];
          for (var i = 0; i < list.length; i++) {
            var en = list[i] || {};
            var res2 = en.resource || {};
            if (res2 && res2.buffer) entries.push({ binding: en.binding | 0, kind: "buffer", buffer: traceIdFor(res2.buffer, "buf"), base: (res2.offset | 0) || 0, size: (res2.size | 0) || 0, dynamic: !!en.dynamic });
            else if (res2 && (res2.textureView || en.textureView)) entries.push({ binding: en.binding | 0, kind: "texture", view: traceIdFor(res2.textureView || en.textureView, "view") });
            else if (en.textureView) entries.push({ binding: en.binding | 0, kind: "texture", view: traceIdFor(en.textureView, "view") });
            else if (res2 && (res2.sampler || en.sampler)) entries.push({ binding: en.binding | 0, kind: "sampler", sampler: traceIdFor(res2.sampler || en.sampler, "sampler") });
            else if (en.sampler) entries.push({ binding: en.binding | 0, kind: "sampler", sampler: traceIdFor(en.sampler, "sampler") });
            else if (res2 && typeof res2 === "object" && (en.binding !== undefined)) entries.push({ binding: en.binding | 0, kind: "view-or-sampler", res: traceIdFor(res2, "view") });
            else entries.push({ binding: en.binding | 0, kind: "unknown" });
          }
        } catch (_) { /* entries best-effort */ }
        try {
          var layRef = desc && desc.layout;
          if (layRef && typeof layRef === "object") {
            var layId = traceIdFor(layRef, "layout");
            var lay = st.res.layout && st.res.layout[layId];
            if (lay) {
              for (var ci = 0; ci < entries.length; ci++) {
                for (var cj = 0; cj < lay.bindings.length; cj++) {
                  if (lay.bindings[cj].binding === entries[ci].binding && lay.bindings[cj].dynamic) entries[ci].dynamic = true;
                }
              }
            }
          }
        } catch (_) { /* layout correlation best-effort */ }
        st.res.group[id] = { id: id, bindings: entries, label: String((desc && desc.label) || "") };
      } catch (_) { /* record best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createBindGroupLayout", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try {
        var lid = traceIdFor(obj, "layout");
        st.res.layout = st.res.layout || {};
        var lents = [];
        try {
          var llist = (desc && desc.entries) || [];
          for (var li = 0; li < llist.length; li++) {
            var le = llist[li] || {};
            lents.push({ binding: le.binding | 0, dynamic: !!(le.buffer && le.buffer.hasDynamicOffset) });
          }
        } catch (_) { /* layout entries best-effort */ }
        st.res.layout[lid] = { id: lid, bindings: lents };
      } catch (_) { /* record best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createPipelineLayout", function (orig, desc) {
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(dev, "createRenderPipeline", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try {
        var id = traceIdFor(obj, "pipe");
        var topo = "";
        try { topo = (desc && desc.primitive && desc.primitive.topology) || ""; } catch (_) { topo = ""; }
        st.res.pipe[id] = { id: id, label: String((desc && desc.label) || ""), topo: String(topo) };
      } catch (_) { /* record best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createShaderModule", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { var id = traceIdFor(obj, "shader"); st.res.shader[id] = { id: id, len: String((desc && desc.code) || "").length }; } catch (_) { /* best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createSampler", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { var id = traceIdFor(obj, "sampler"); st.res.sampler[id] = { id: id, desc: traceCopyDesc(desc) }; } catch (_) { /* best-effort */ }
      return obj;
    });
    traceWrapMethod(dev, "createCommandEncoder", function (orig, desc) {
      var obj = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { traceWrapEncoder(obj); } catch (_) { /* wrap best-effort */ }
      return obj;
    });
    try {
      if (dev.queue) {
        traceWrapMethod(dev.queue, "writeBuffer", function (orig, buf, off, data) {
          var bufId = 0;
          try { bufId = traceIdFor(buf, "buf"); } catch (_) { /* id best-effort */ }
          try { traceRecordWriteBuf(bufId, off | 0, data); } catch (_) { /* record best-effort */ }
          return orig.apply(this, Array.prototype.slice.call(arguments, 1));
        });
        traceWrapMethod(dev.queue, "writeTexture", function (orig) {
          try { st.appCalls++; } catch (_) { /* count best-effort */ }
          return orig.apply(this, Array.prototype.slice.call(arguments, 1));
        });
        traceWrapMethod(dev.queue, "submit", function (orig) {
          try { st.submitId++; st.frameId++; } catch (_) { /* count best-effort */ }
          return orig.apply(this, Array.prototype.slice.call(arguments, 1));
        });
      }
    } catch (_) { /* queue wrap best-effort */ }
    return true;
  }

  function traceWrapEncoder(enc) {
    if (!enc) return false;
    traceWrapMethod(enc, "beginRenderPass", function (orig, desc) {
      var pass = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try {
        var st = traceEnsureState();
        st.passId++;
        var tgt = 0;
        try {
          var cols = (desc && desc.colorAttachments) || [];
          if (cols[0] && cols[0].view) {
            tgt = traceIdFor(cols[0].view, "view");
            try { var vm = traceEnsureState().res.view && traceEnsureState().res.view[tgt]; if (vm && vm.tex) tgt = vm.tex; } catch (_) { /* view-map best-effort */ }
          }
        } catch (_) { /* target best-effort */ }
        st.curPass = traceIdFor(pass, "pass");
        st.curTarget = tgt;
        st.curVB = {}; st.curIB = null; st.curGroups = {}; st.curPipe = null;
        traceWrapPass(pass);
      } catch (_) { /* record best-effort */ }
      return pass;
    });
    traceWrapMethod(enc, "copyBufferToBuffer", function (orig, src, a, dst, b, c) {
      try { traceRecordCopy("copyBufferToBuffer", traceIdFor(src, "buf"), traceIdFor(dst, "buf"), c | 0); } catch (_) { /* record best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(enc, "copyBufferToTexture", function (orig) {
      try { traceRecordCopy("copyBufferToTexture", 0, 0, 0); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(enc, "copyTextureToBuffer", function (orig) {
      try { traceRecordCopy("copyTextureToBuffer", 0, 0, 0); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(enc, "copyTextureToTexture", function (orig) {
      try { traceRecordCopy("copyTextureToTexture", 0, 0, 0); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    return true;
  }

  function traceWrapPass(pass) {
    if (!pass) return false;
    traceWrapMethod(pass, "setPipeline", function (orig, pipe) {
      try { traceEnsureState().curPipe = traceIdFor(pipe, "pipe"); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(pass, "setVertexBuffer", function (orig, slot, buf, off, size) {
      try { traceEnsureState().curVB[slot | 0] = { buffer: traceIdFor(buf, "buf"), off: off | 0, size: size | 0 }; } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(pass, "setIndexBuffer", function (orig, buf, fmt, off, size) {
      try { traceEnsureState().curIB = { buffer: traceIdFor(buf, "buf"), format: String(fmt || ""), off: off | 0, size: size | 0 }; } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(pass, "setBindGroup", function (orig, idx, grp) {
      var rest = Array.prototype.slice.call(arguments, 3);
      try {
        var st = traceEnsureState();
        var dyn = [];
        if (rest.length === 1 && Array.isArray(rest[0])) dyn = rest[0];
        else if (rest.length) dyn = rest;
        var gid = traceIdFor(grp, "group");
        var ginfo = st.res.group[gid];
        var eff = [];
        if (ginfo) {
          var r = traceResolveOffsets({ bindings: ginfo.bindings }, dyn);
          eff = r.ok ? r.effective : [];
          if (!r.ok) st.tombstones.push({ id: gid, kind: "offset-fail", freed: 0 });
        }
        st.curGroups[idx | 0] = { group: gid, dyn: (dyn || []).slice(), eff: eff };
      } catch (_) { /* record best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(pass, "setViewport", function (orig) {
      try { traceEnsureState().curView = Array.prototype.slice.call(arguments, 1); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(pass, "setScissorRect", function (orig) {
      try { traceEnsureState().curScissor = Array.prototype.slice.call(arguments, 1); } catch (_) { /* best-effort */ }
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    function traceEmitDraw(orig, args, indexed) {
      traceEnsureState();
      var st = traceEnsureState();
      var ordinal = st.drawId;
      var effList = [];
      try {
        var gkeys = Object.keys(st.curGroups || {});
        for (var egi = 0; egi < gkeys.length; egi++) {
          var ge = st.curGroups[gkeys[egi]];
          if (ge && ge.eff) effList = effList.concat(ge.eff);
        }
      } catch (_) { /* eff best-effort */ }
      var info = {
        ordinal: ordinal, pipeline: st.curPipe || 0, pipeFam: "", target: st.curTarget || 0,
        seq: traceNextSeq(), indexed: !!indexed, pass: st.passId,
        args: indexed ? ("idx:" + args[0] + ":" + args[1]) : ("vtx:" + args[0] + ":" + args[1]),
        coral: false, viewport: st.curView, scissor: st.curScissor,
        vb: traceCopyDesc(st.curVB), ib: traceCopyDesc(st.curIB),
        groups: traceCopyDesc(st.curGroups), effOff: effList, uniSha: null, uniLen: 0, tex: {},
      };
      traceRecordDraw(info);
      return orig.apply(this, args);
    }
    traceWrapMethod(pass, "draw", function (orig) {
      return traceEmitDraw(orig, Array.prototype.slice.call(arguments, 1), false);
    });
    traceWrapMethod(pass, "drawIndexed", function (orig) {
      return traceEmitDraw(orig, Array.prototype.slice.call(arguments, 1), true);
    });
    traceWrapMethod(pass, "end", function (orig) {
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    return true;
  }

  function traceWrapTexView(texObj, texId) {
    if (!texObj || typeof texObj.createView !== "function") return false;
    try {
      var st = traceEnsureState();
      var bound = texObj.createView;
      if (bound.__pinktraceViewWrapped) return true;
      (function (origFn, tid) {
        function wrappedView() {
          var v = origFn.apply(this, arguments);
          try {
            var vid = traceIdFor(v, "view");
            traceEnsureState().res.view[vid] = { tex: tid };
          } catch (_) { /* view-map best-effort */ }
          return v;
        }
        try { wrappedView.__pinktraceViewWrapped = true; } catch (_) { /* tag best-effort */ }
        texObj.createView = wrappedView;
      })(bound, texId);
      return true;
    } catch (_) { return false; }
  }

  function traceWrapCanvasCtx(ctx) {
    if (!ctx) return false;
    traceWrapMethod(ctx, "configure", function (orig) {
      return orig.apply(this, Array.prototype.slice.call(arguments, 1));
    });
    traceWrapMethod(ctx, "getCurrentTexture", function (orig) {
      var tex = orig.apply(this, Array.prototype.slice.call(arguments, 1));
      try { traceRegTex(tex, { label: "canvas", format: "canvas", width: 960, height: 600 }); } catch (_) { /* best-effort */ }
      return tex;
    });
    return true;
  }

  function traceInstallHooks(gpuObj, canvasProto) {
    var st = traceEnsureState();
    var count0 = st.hooks.length;
    try {
      var gpu = gpuObj || null;
      if (!gpu) {
        try { gpu = (window.navigator && window.navigator.gpu) || null; } catch (_) { gpu = null; }
      }
      if (!gpu) {
        try { gpu = (typeof navigator !== "undefined" && navigator.gpu) || null; } catch (_) { gpu = null; }
      }
      if (gpu) {
        traceWrapMethod(gpu, "requestAdapter", function (orig) {
          var out = orig.apply(this, Array.prototype.slice.call(arguments, 1));
          try {
            if (out && typeof out.then === "function") {
              return out.then(function (ad) {
                try {
                  traceWrapMethod(ad, "requestDevice", function (orig2) {
                    var args2 = Array.prototype.slice.call(arguments, 1);
                    var d = orig2.apply(this, args2);
                    if (d && typeof d.then === "function") {
                      return d.then(function (dev) { try { traceWrapDevice(dev); } catch (_) { /* best-effort */ } return dev; });
                    }
                    try { traceWrapDevice(d); } catch (_) { /* best-effort */ }
                    return d;
                  });
                } catch (_) { /* wrap best-effort */ }
                return ad;
              });
            }
          } catch (_) { /* async wrap best-effort */ }
          return out;
        });
      }
    } catch (_) { /* gpu hook best-effort */ }
    try {
      var proto = canvasProto || null;
      if (!proto) {
        try { proto = (window.HTMLCanvasElement && window.HTMLCanvasElement.prototype) || null; } catch (_) { proto = null; }
      }
      if (!proto) {
        try { proto = (typeof HTMLCanvasElement !== "undefined" && HTMLCanvasElement.prototype) || null; } catch (_) { proto = null; }
      }
      if (proto && !traceCtxWrapped) {
        var key = "getContext";
        var origGet = null;
        try { origGet = proto[key]; } catch (_) { origGet = null; }
        if (typeof origGet === "function" && !origGet.__pinktraceWrapped) {
          (function (origFn) {
            function wrappedGet() {
              var args = Array.prototype.slice.call(arguments);
              var ctx = origFn.apply(this, args);
              try {
                if (args[0] === "webgpu" && ctx) traceWrapCanvasCtx(ctx);
              } catch (_) { /* canvas wrap best-effort */ }
              return ctx;
            }
            try { wrappedGet.__pinktraceWrapped = true; } catch (_) { /* tag best-effort */ }
            try { proto[key] = wrappedGet; traceCtxWrapped = true; traceEnsureState().hooks.push("canvas-context"); } catch (_) { /* install best-effort */ }
          })(origGet);
        }
      }
    } catch (_) { /* canvas hook best-effort */ }
    return st.hooks.length - count0;
  }

  function traceTryAuto() {
    if (!pinktraceOn) return false;
    var st = traceEnsureState();
    st.enabled = true;
    if (st.phase === "idle") { st.phase = "tracing"; try { st.t0 = performance.now(); } catch (_) { st.t0 = 0; } }
    try { traceInstallHooks(null, null); } catch (_) { /* install best-effort */ }
    return true;
  }

  try { traceTryAuto(); } catch (_) { /* auto-install best-effort */ }

  function ensureProfBtns() {
    if (profWired) return;
    profBtn = document.getElementById("tool-pink-prof");
    if (!profBtn) {
      profBtn = document.createElement("div");
      profBtn.id = "tool-pink-prof";
      profBtn.textContent = "Profile Transition";
      profBtn.style.cssText = "position:fixed;right:8px;top:104px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(profBtn);
    }
    profBtn.style.pointerEvents = "auto";
    profBtn.title = "Click immediately before closing inventory";
    profBtn.addEventListener("click", function () { profStart(); });
    profStopBtn = document.getElementById("tool-pink-prof-stop");
    if (!profStopBtn) {
      profStopBtn = document.createElement("div");
      profStopBtn.id = "tool-pink-prof-stop";
      profStopBtn.textContent = "Stop";
      profStopBtn.style.cssText = "position:fixed;right:8px;top:136px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(profStopBtn);
    }
    profStopBtn.style.pointerEvents = "auto";
    profStopBtn.title = "Cancel the profiler run and release images";
    profStopBtn.addEventListener("click", function () { profStop(true); });
    profMarkBtn = document.getElementById("tool-pink-prof-mark");
    if (!profMarkBtn) {
      profMarkBtn = document.createElement("div");
      profMarkBtn.id = "tool-pink-prof-mark";
      profMarkBtn.textContent = "Mark Close";
      profMarkBtn.style.cssText = "position:fixed;right:8px;top:168px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(profMarkBtn);
    }
    profMarkBtn.style.pointerEvents = "auto";
    profMarkBtn.title = "Click simultaneously with inventory close";
    profMarkBtn.addEventListener("click", function () { profMark(); });
    profWired = true;
  }

  function ensureSampleBtn() {
    if (sampleWired) return;
    sampleBtn = document.getElementById("tool-pink-sample");
    if (!sampleBtn) {
      sampleBtn = document.createElement("div");
      sampleBtn.id = "tool-pink-sample";
      sampleBtn.textContent = "Sample Frame";
      sampleBtn.style.cssText = "position:fixed;right:8px;top:72px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(sampleBtn);
    }
    sampleBtn.style.pointerEvents = "auto";
    sampleBtn.title = "Click once to sample frame colours";
    sampleBtn.addEventListener("click", function () { sampleFrame(); });
    sampleWired = true;
  }

  function arm(targetCanvas) {
    if (targetCanvas && !canvas) canvas = targetCanvas;
    if (!canvas) return false;
    overlay = document.getElementById("tool-pink-diag");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "tool-pink-diag";
      overlay.style.cssText = "position:fixed;right:8px;top:8px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(overlay);
    }
    overlay.style.pointerEvents = "auto";
    overlay.title = "Click to call Tween Tool.Cancel() once";
    if (!cancelWired) {
      overlay.addEventListener("click", cancelTween);
      cancelWired = true;
    }
    censusBtn = document.getElementById("tool-pink-census");
    if (!censusBtn) {
      censusBtn = document.createElement("div");
      censusBtn.id = "tool-pink-census";
      censusBtn.textContent = "Census Frame";
      censusBtn.style.cssText = "position:fixed;right:8px;top:40px;z-index:10000;background:#000d;color:#fff;padding:6px 9px;font:12px monospace;cursor:pointer";
      document.body.appendChild(censusBtn);
    }
    censusBtn.style.pointerEvents = "auto";
    censusBtn.title = "Click once to report pixel source census";
    if (!censusWired) {
      censusBtn.addEventListener("click", censusFrame);
      censusWired = true;
    }
    ensureSampleBtn();
    if (pinkprofOn) ensureProfBtns();
    if (pinktraceOn) { try { traceEnsureKeys(); } catch (_) { /* keys best-effort */ } try { traceTryAuto(); } catch (_) { /* install best-effort */ } }
    if (!ctxBound) {
      canvas.addEventListener("webglcontextlost", function () {
        contextState = "lost";
        report("context-lost");
      });
      canvas.addEventListener("webglcontextrestored", function () {
        contextState = "restored";
        report("context-restored");
      });
      ctxBound = true;
    }
    // Event-only observation is deliberate: requesting a context here can race
    // Unity's own initialization and strand loading at 100%. The explicit
    // Sample click path is the only place that reads the GL backbuffer.
    if (!armed) {
      armed = true;
      contextState = "armed";
      report("armed");
    }
    return true;
  }

  window.__toolPinkDiag = { snapshot: snapshot, arm: arm, cancelTween: cancelTween, censusFrame: censusFrame, sampleFrame: sampleFrame, profStart: profStart, profStop: profStop, profMark: profMark, profAnalyze: profAnalyze, profState: profState, traceCopyBytes: traceCopyBytes, traceHash: traceHash, traceResolveOffsets: traceResolveOffsets, traceSampleStats: traceSampleStats, traceObserve: traceObserve, traceClassifyAddedSub: traceClassifyAddedSub, traceJoinHealthy: traceJoinHealthy, traceTagStage: traceTagStage, traceExport: traceExport, traceExportUniform: traceExportUniform, traceRecordDraw: traceRecordDraw, traceRecordCopy: traceRecordCopy, tracePinWindows: tracePinWindows, traceOnKey: traceOnKey, traceEnsureKeys: traceEnsureKeys, traceInstallHooks: traceInstallHooks, traceWrapDevice: traceWrapDevice, traceWrapEncoder: traceWrapEncoder, traceWrapPass: traceWrapPass, traceFreezeExport: traceFreezeExport, traceEnsureState: traceEnsureState };
  try {
    window.__toolPinkDiag.traceNextSeq = traceNextSeq;
    window.__toolPinkDiag.tracePendingCount = tracePendingCount;
    window.__toolPinkDiag.traceRequestReadback = traceRequestReadback;
    window.__toolPinkDiag.traceDescribeReadbackSupport = traceDescribeReadbackSupport;
    window.__toolPinkDiag.tracePaddedBytesPerRow = tracePaddedBytesPerRow;
    window.__toolPinkDiag.traceDecodeStaging = traceDecodeStaging;
    window.__toolPinkDiag.traceReadbackTexture = traceReadbackTexture;
    window.__toolPinkDiag.traceRecordDiagCopy = traceRecordDiagCopy;
    window.__toolPinkDiag.traceEnrichDraw = traceEnrichDraw;
    window.__toolPinkDiag.traceBufBytes = traceBufBytes;
    window.__toolPinkDiag.traceSettleProvenance = traceSettleProvenance;
    window.__toolPinkDiag.traceDrainLoop = traceDrainLoop;
    window.__toolPinkDiag.traceMaybeFinishFreeze = traceMaybeFinishFreeze;
    window.__toolPinkDiag.traceAwaitSettled = traceAwaitSettled;
    window.__toolPinkDiag.traceRoleKey = traceRoleKey;
    window.__toolPinkDiag.traceAlignKey = traceAlignKey;
    window.__toolPinkDiag.traceFullKey = traceFullKey;
    window.__toolPinkDiag.traceFamKey = traceFamKey;
    window.__pinktrace = window.__toolPinkDiag;
    window.__pinktraceLast = null;
  } catch (_) { /* ref best-effort */ }
})();
