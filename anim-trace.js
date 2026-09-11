// anim-trace.js — evidence recorder for the "Bind animation loops forever" bug.
//
// WHY: with a certain crest equipped, performing Bind (silk heal) leaves Hornet's bind
// animation looping endlessly. Input still works and the sim keeps running, so the JS main
// thread is NOT frozen — this is an animation-FSM state problem (the exit transition never
// fires), not a crash. We cannot rebuild the wasm C#, so we observe at the ONE boundary we
// control: console output. Unity Debug.Log / Debug.LogError AND IL2CPP C# exceptions all
// route through Module.print/printErr -> console.*. If a callback throws every frame, that
// line prints ~60x/sec — a repeating line is the smoking gun. If the window is SILENT, that
// silence is itself the finding (points to a webport animation-event timing bug).
//
// This wraps console.* into a ring buffer with CONSECUTIVE-DEDUP (a per-frame repeat becomes
// one line with xN + first/last time), gives on-page marker buttons to bracket the stuck
// window, keeps a frame-delta ring to tell a perf stall from a pure FSM stall, and exports a
// .txt + .json report (mirrored to localStorage so it survives a reload). Purely additive.
(function () {
  "use strict";
  const KEY = "ss_animtrace_v1";
  const RING = 5000;        // max distinct console entries kept
  const FRAME_RING = 600;   // ~10s of frame deltas at 60Hz
  const MAX_TEXT = 1024;    // truncate each captured line

  function now() { return Math.round(performance.now()); }

  // Keep untouched originals so our own logging + capture never recurse through the wrappers.
  const orig = {
    log: console.log.bind(console),
    info: (console.info || console.log).bind(console),
    warn: (console.warn || console.log).bind(console),
    error: (console.error || console.log).bind(console),
    debug: (console.debug || console.log).bind(console),
  };

  const ring = [];          // [{t, lastT, level, text, count}]
  const markers = [];       // [{t, label}]
  const frames = [];        // [{t, dt}]

  // Audio noise: our build strips packed-audio streams, so FMOD fails to load EVERY clip.
  // These fire constantly across the whole session (not bind-specific) and drowned the trace.
  // Drop them at capture time so the ring holds only signal. Non-audio errors are kept.
  const DROP = [
    /FMOD returns error code \d+/,
    /Cannot create FMOD::Sound instance/,
    /Trying to get length of sound which is not loaded yet/,
    // spool watchdog fires FINISHED even when the HUD scene isn't loaded; Unity's
    // "SendMessage: object X not found!" for those misses is expected, not signal.
    /SendMessage:\s.*not found/i,
  ];

  function argToText(a) {
    if (typeof a === "string") return a;
    if (a instanceof Error) return (a.stack || (a.name + ": " + a.message));
    try { return JSON.stringify(a); } catch (e) { return String(a); }
  }

  function push(level, args) {
    let text;
    try { text = Array.prototype.map.call(args, argToText).join(" "); }
    catch (e) { text = "<unstringifiable>"; }
    for (let i = 0; i < DROP.length; i++) if (DROP[i].test(text)) return;  // audio noise
    if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + "…[+" + (text.length - MAX_TEXT) + "]";
    const t = now();
    const prev = ring[ring.length - 1];
    // consecutive-dedup: identical level+text collapses to one row with a count
    if (prev && prev.level === level && prev.text === text) {
      prev.count++; prev.lastT = t;
      return;
    }
    ring.push({ t: t, lastT: t, level: level, text: text, count: 1 });
    if (ring.length > RING) ring.shift();
  }

  ["log", "info", "warn", "error", "debug"].forEach(function (lvl) {
    console[lvl] = function () {
      try { push(lvl, arguments); } catch (e) {}
      return orig[lvl].apply(console, arguments);
    };
  });

  // Uncaught errors / rejections may not go through console — capture them too.
  window.addEventListener("error", function (e) {
    const m = (e && (e.message || (e.error && (e.error.stack || e.error.message)))) || "error";
    push("uncaught", [m + (e.filename ? " @" + e.filename + ":" + e.lineno : "")]);
  });
  window.addEventListener("unhandledrejection", function (e) {
    const r = e && e.reason;
    push("rejection", [r && (r.stack || r.message) ? (r.stack || r.message) : String(r)]);
  });

  // ---- frame-delta ring: distinguishes a perf/GC stall from a pure FSM stall ----
  (function frameTick(prev) {
    const t = performance.now();
    if (prev != null) {
      frames.push({ t: Math.round(t), dt: Math.round((t - prev) * 100) / 100 });
      if (frames.length > FRAME_RING) frames.shift();
    }
    requestAnimationFrame(function () { frameTick(t); });
  })(null);

  function mark(label) {
    const m = { t: now(), label: label };
    markers.push(m);
    push("MARK", ["===== " + label + " ====="]);
    mirror();
    orig.log("[anim-trace] MARK " + label + " @" + m.t + "ms");
  }

  function mirror() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        startedAtIso: new Date().toISOString(),
        markers: markers,
        // store recent tail only — full ring can be large
        ring: ring.slice(-1500),
        frames: frames.slice(-FRAME_RING),
      }));
    } catch (e) { /* quota: ignore, never throw into the engine */ }
  }

  // ---- report ----------------------------------------------------------------
  function fmtRow(r) {
    const span = r.count > 1 ? ("  x" + r.count + " (" + r.t + "→" + r.lastT + "ms)") : ("  (" + r.t + "ms)");
    return "  [" + r.level + "]" + span + "  " + r.text;
  }

  function frameStatsBetween(t0, t1) {
    const seg = frames.filter(function (f) { return f.t >= t0 && f.t <= t1; });
    if (!seg.length) return "  (no frame samples in window)";
    let max = 0, sum = 0;
    seg.forEach(function (f) { if (f.dt > max) max = f.dt; sum += f.dt; });
    return "  frames=" + seg.length + " avgDt=" + (Math.round((sum / seg.length) * 100) / 100) +
           "ms maxDt=" + max + "ms" + (max > 50 ? "  <-- STALL SPIKE" : "  (steady)");
  }

  function buildReport() {
    const L = [];
    L.push("=== SILKSONG BIND-ANIM TRACE ===");
    L.push("built   : " + new Date().toISOString());
    L.push("markers : " + markers.length + "   consoleRows: " + ring.length + "   frameSamples: " + frames.length);
    L.push("");
    L.push("MARKERS:");
    if (!markers.length) L.push("  (none — click the ①②③ buttons to bracket the stuck window)");
    markers.forEach(function (m) { L.push("  +" + m.t + "ms  " + m.label); });
    L.push("");

    // Per-window analysis between consecutive markers: what repeated, and was it a perf stall?
    if (markers.length >= 2) {
      L.push("WINDOW ANALYSIS (between consecutive markers):");
      for (let i = 0; i < markers.length - 1; i++) {
        const a = markers[i], b = markers[i + 1];
        L.push("  ── " + a.label + " → " + b.label + "  [" + a.t + "→" + b.t + "ms, " + (b.t - a.t) + "ms] ──");
        L.push("  " + frameStatsBetween(a.t, b.t).trim());
        const inWin = ring.filter(function (r) { return r.lastT >= a.t && r.t <= b.t; });
        if (!inWin.length) {
          L.push("    *** SILENT — no console output in this window (FSM stall, no error) ***");
        } else {
          // rank by repeat count — a per-frame throw floats to the top
          inWin.slice().sort(function (x, y) { return y.count - x.count; }).slice(0, 15)
            .forEach(function (r) { L.push("  " + fmtRow(r).trim()); });
        }
        L.push("");
      }
    }

    L.push("FULL CONSOLE LOG (consecutive dups collapsed to xN):");
    ring.forEach(function (r) { L.push(fmtRow(r)); });
    return L.join("\n");
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type: type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
  }

  window.ssAnimReport = function () {
    const txt = buildReport();
    orig.log(txt);
    const stamp = "anim-" + now();
    download("silksong-" + stamp + ".txt", txt, "text/plain");
    download("silksong-" + stamp + ".json", JSON.stringify(
      { markers: markers, ring: ring, frames: frames }, null, 1), "application/json");
    return "downloaded " + stamp + " (.txt + .json)";
  };
  window.ssAnimClear = function () {
    ring.length = 0; markers.length = 0; frames.length = 0;
    try { localStorage.removeItem(KEY); } catch (e) {}
    orig.log("[anim-trace] cleared");
  };

  // ---- FIX: FINISHED-nudge for the stuck crest-bind loop -----------------------
  // Root cause (CONFIRMED by dumping the FSM transition table from the live bundle, not
  // guessed): the crest-GET ceremony is the "Control" PlayMaker FSM on GameObject
  // 'Crest Get Shrine' (packed-scenes-hornet_scenes bundle). The path first-time is
  //   Idle -(INTERACT)-> Jump Up -> Stab Down -> Stab Land -> ... -> Can Bind -(BIND)-> [Bind].
  // The '[Bind]' state runs Tk2dPlayAnimationWithEvents (the silk-spin) and its ONLY exit is
  // FINISHED->Bind Burst — no Wait fallback. EVERY animation state in this FSM (Jump Up, Stab
  // Down, Stab Land, Bind, Fade Back, Crest Return Anim) likewise exits only on FINISHED. The
  // WebGL runtime drops the tk2d animation-complete callback that fires FINISHED, so the FSM
  // sits forever: clip loops, input alive, console silent. Byte-identical to pristine, repros
  // upstream, works in the .exe -> a runtime event-delivery bug, not our asset edits.
  //
  // Fix without touching bundles: inject the missing event from JS via Unity's SendMessage
  // bridge -> PlayMakerFSM.SendEvent("FINISHED"). SendMessage uses GameObject.Find, which
  // matches any ACTIVE GameObject in the loaded scene by name; 'Crest Get Shrine' stays active
  // throughout the ceremony, so the real host name reaches it. (The earlier 9 guessed names
  // all missed because none was the real host — now corrected from the FSM dump.) Sending
  // FINISHED is harmless to any FSM whose current state doesn't consume it (PlayMaker ignores
  // unhandled events), so one nudge safely advances whichever anim state dropped its callback.
  const NUDGE_HOSTS = [
    "Crest Get Shrine",
  ];
  function nudge(evt) {
    evt = evt || "FINISHED";
    const inst = window.unityInstance;
    if (!inst || !inst.SendMessage) {
      orig.warn("[anim-trace] no unityInstance.SendMessage — cannot nudge");
      push("NUDGE", ["nudge FAILED: no SendMessage bridge"]);
      mirror();
      return "no SendMessage";
    }
    let sent = 0;
    NUDGE_HOSTS.forEach(function (h) {
      try { inst.SendMessage(h, "SendEvent", evt); sent++; }
      catch (e) { /* GameObject.Find miss just warns; ignore */ }
    });
    push("NUDGE", ["SendEvent('" + evt + "') broadcast to " + sent + "/" + NUDGE_HOSTS.length + " hosts"]);
    mirror();
    orig.log("[anim-trace] nudge SendEvent('" + evt + "') -> " + sent + " hosts");
    return "nudged " + sent + " hosts with " + evt;
  }
  window.ssNudge = nudge;

  // ---- FIX: automatic FINISHED-watchdog for the silk-spool HUD -----------------
  // Root cause (CONFIRMED from decompiled SilkSpool.cs + the live FSM dump of the
  // packed-prefabs bundle, not guessed): the spool lives on GameObject 'Spool', whose
  // PlayMaker FSM "Animate" has the appear chain
  //   Init(renderers OFF) -FINISHED-> First? -(WAIT FOR INTRO/HP)-> Wait
  //     -(SPOOL APPEAR / LAST HP ADDED)-> Appear Anim -FINISHED-> Activate Spool -FINISHED-> Idle
  // 'Appear Anim' runs Tk2dPlayAnimationWithEvents (same tk2d action as the crest bug); its
  // only exit is FINISHED. 'Activate Spool' turns the 4 MeshRenderers back on, sends the
  // "SPOOL APPEARED" event, then 'Idle' calls SilkSpool.DrawSpool() (the ONLY method that
  // sets spoolParent active + draws chunks — it has no C# caller, PlayMaker invokes it via
  // CallMethodProper). Drop the tk2d FINISHED callback and the FSM sits in 'Appear Anim':
  // renderers stay off, DrawSpool never runs -> spool invisible. (It also never sends
  // "SPOOL APPEARED", so HeroController.hasSilkSpoolAppeared stays false and silk regen is
  // blocked too.) The global 'HUD APPEAR RESET -> Init' transition replays this chain on HUD
  // re-init (death/respawn), which is why it "reappears after dying a few times" — intermittent
  // FINISHED delivery. Same class as the crest bug; repros upstream / works in the .exe.
  //
  // Fix without touching bundles: an automatic watchdog periodically re-sends FINISHED to
  // 'Spool'. Unlike the crest ceremony (which is entered rarely, on demand, so it gets a
  // manual button), the spool appear runs at every gameplay start and after every death, so a
  // self-healing tick is the right UX. Safety (from the FSM dump): in this FSM FINISHED is a
  // transition key ONLY in the three transient appear states (Init, Appear Anim, Activate
  // Spool) — exactly where a dropped callback must be replaced. It is UNHANDLED (a harmless
  // no-op; PlayMaker ignores unhandled events) in the resting 'Idle' state and in the
  // 'Wait for HP'/'Wait for Intro' gates, and NO global transition keys off FINISHED. So a
  // periodic tick can only ever push a stuck appear chain forward to its intended Idle end
  // state; it can never move a settled spool or fire the wrong branch. Worst realistic cost is
  // skipping the ~0.5s appear flourish on the rare tick that lands mid-animation — the interval
  // is set long enough that the animation usually completes naturally first.
  const SPOOL_HOST = "Spool";      // GameObject.Find hits the first ACTIVE 'Spool' (the HUD one)
  const SPOOL_TICK_MS = 2000;      // long enough to let the real appear anim finish on its own
  let spoolTicks = 0, spoolSkips = 0;
  // OOM SAFETY: this build lives ~89MB under the 4080MB wasm ceiling (see the
  // silksong-save-oom-hard-wall memory), and the save flush is the moment the heap
  // spikes hardest. SendMessage marshals into wasm and runs a PlayMaker event = a
  // small wasm allocation, so firing it *during* a save is the worst possible time to
  // add heap pressure. Skip the tick whenever Unity's IDBFS persist flag is truthy
  // (a save is flushing) — same flag crashtrack.js reads. A skipped tick just retries
  // in 2s; the spool appear anim usually completes on its own anyway.
  function saveFlushing() {
    try {
      const M = (window.unityInstance && window.unityInstance.Module) || window.Module;
      return !!(M && M.__unityIdbfsMount && M.__unityIdbfsMount.mount &&
                M.__unityIdbfsMount.mount.idbPersistState);
    } catch (e) { return false; }
  }
  function spoolWatchdogTick() {
    const inst = window.unityInstance;
    if (inst && inst.SendMessage) {
      if (saveFlushing()) { spoolSkips++; return; } // don't perturb the heap mid-save
      try { inst.SendMessage(SPOOL_HOST, "SendEvent", "FINISHED"); spoolTicks++; }
      catch (e) { /* pre-HUD miss: expected, DROP-filtered */ }
    }
  }
  const spoolTimer = setInterval(spoolWatchdogTick, SPOOL_TICK_MS);
  window.ssSpoolWatchdog = function (on) {
    if (on === false) { clearInterval(spoolTimer); orig.log("[anim-trace] spool watchdog OFF"); return "off"; }
    return "spool watchdog running (" + spoolTicks + " ticks, " + spoolSkips +
           " skipped mid-save, every " + SPOOL_TICK_MS + "ms)";
  };

  // PFSM-COMPLETION-WINDOW: the encounter records completion before this delayed
  // wall transition finishes. The globally unique wall FSMs ignore FINISHED while
  // resting; after their legitimate BREAK enters Antic, this recovers a dropped
  // animation callback. See docs/superpowers/specs/2026-09-09-playmaker-completion-window-desync.md.
  const CRUMBLE_GATE_HOSTS = ["Crumble Gate", "Crumble Gate (1)"];
  const CRUMBLE_GATE_TICK_MS = 2000;
  function crumbleGateWatchdogTick() {
    const inst = window.unityInstance;
    if (!inst || !inst.SendMessage || saveFlushing()) return;
    CRUMBLE_GATE_HOSTS.forEach(function (host) {
      try { inst.SendMessage(host, "SendEvent", "FINISHED"); }
      catch (e) { /* scene not loaded: expected, DROP-filtered */ }
    });
  }
  setInterval(crumbleGateWatchdogTick, CRUMBLE_GATE_TICK_MS);

  // UITWEEN-CLOCK-DESYNC: tool placement commits before its paused-inventory
  // presentation is torn down. Cancel is the component's own interruption path:
  // it preserves any pending callback and deactivates only the transient tween.
  // See docs/superpowers/specs/2026-09-10-tool-equip-tween-clock-desync.md.
  const TOOL_TWEEN_HOST = "Tween Tool";
  const TOOL_TWEEN_TICK_MS = 2000;
  function toolTweenWatchdogTick() {
    const inst = window.unityInstance;
    if (!inst || !inst.SendMessage || saveFlushing()) return;
    try { inst.SendMessage(TOOL_TWEEN_HOST, "Cancel"); }
    catch (e) { /* inactive outside a tool tween: expected, DROP-filtered */ }
  }
  setInterval(toolTweenWatchdogTick, TOOL_TWEEN_TICK_MS);

  // ---- no on-page panel ----
  // The former bottom-left button box (BIND/STUCK/NUDGE/recovered/report) has been
  // removed. The one action worth surfacing — the FINISHED nudge — now lives in the
  // "Weaver's Tools" panel (save-ui.js) as the "Unstick" button, which calls
  // window.ssNudge below. The marker/report helpers stay available from the console
  // (ssAnimReport / ssAnimClear / mark via ssNudge) for debugging.

  orig.log("[anim-trace] armed. Spool FINISHED-watchdog running every " + SPOOL_TICK_MS +
    "ms. Console API: ssAnimReport() / ssAnimClear() / ssNudge('FINISHED') / ssSpoolWatchdog(false).");
})();
