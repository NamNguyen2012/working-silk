// ============================================================================
//  Silksong WebGL — pause while the window is unfocused
// ----------------------------------------------------------------------------
//  Switch apps -> the game freezes. Come back -> it resumes IMMEDIATELY (no
//  countdown; that is the deliberate difference from the Hollow Knight port).
//  Audio is left running.
//
//  WHY BOTH blur AND visibilitychange:
//    "Switch apps" is a window blur. If the browser is still visible next to the
//    other app the tab is NOT hidden, visibilitychange never fires, and rAF keeps
//    running at full rate — so blur is the trigger that matters. visibilitychange
//    covers the minimise / other-tab case.
//
//  THIS BUILD HAS **TWO** FRAME DRIVERS. Both must be gated. (Verified against
//  this build's own framework + wasm — NOT assumed from the HK port, which is a
//  different Unity version.)
//
//    Driver 1 — Browser.mainLoop. Note Silksong does NOT import
//    _emscripten_set_main_loop; it goes through _JS_SetMainLoop ("Rg"), which
//    calls _emscripten_set_main_loop internally, so it still lands in
//    Browser.mainLoop. Gated by Module.preMainLoop, which runIter consults every
//    frame:
//        if(Module["preMainLoop"]){ if(Module["preMainLoop"]()===false) return }
//        callUserCallback(func)
//    pauseMainLoop() is NOT usable: the wasm imports
//    _emscripten_set_blur_callback_on_thread ("nc"), so Unity has its own blur
//    handler and re-enters _emscripten_set_main_loop_timing, rebuilding
//    mainLoop.scheduler and re-arming the loop straight through an external pause.
//
//    Driver 2 — _emscripten_set_interval ("Pg"), a bare setInterval that never
//    goes near runIter, so preMainLoop cannot see it. From the wasm code section:
//    func#46691 calls set_interval; func#111544 calls set_main_loop_timing +
//    clear_interval + cancel_main_loop; func#111541 calls the blur/focus
//    callbacks. i.e. the engine keeps a timer-driven tick alongside the main loop.
//    Gating only driver 1 leaves the game creeping along at ~1 fps.
//
//    How driver 2 is gated: wrap window.setInterval and freeze only callbacks that
//    re-enter wasm. Discriminator = callback source contains "dynCall_vi". Of the
//    three setInterval call sites in this framework, ONLY _emscripten_set_interval's
//    callback does; the audio-context resume poll (_JS_Sound_Init) and
//    _JS_Video_SetLoop do not — verified against the decompressed framework text.
//    Our own shims' timers (anim-trace's spool watchdog, crashtrack's 1 Hz sampler)
//    also lack it, so they keep running while paused — which is what we want:
//    crash telemetry must not go blind during a pause.
// ============================================================================
(function () {
  "use strict";

  let paused = false;

  // This build exposes the Module at window.unityInstance.Module (set in local.html
  // once createUnityInstance() resolves); window.Module is the pre-boot fallback.
  const mod = () => (window.unityInstance && window.unityInstance.Module) || window.Module;

  // ── driver 2: the engine's setInterval-driven tick ─────────────────────────
  // Installed NOW, at script-load time, because the interval is created during
  // engine startup and we must be in place to wrap the callback as it is registered.
  let engineTicks = 0;
  const rawSetInterval = window.setInterval;
  window.setInterval = function (fn, ms) {
    if (typeof fn === "function" && String(fn).indexOf("dynCall_vi") !== -1) {
      engineTicks++;
      const inner = fn;
      fn = function () { if (paused) return; return inner.apply(this, arguments); };
    }
    const args = [fn, ms].concat(Array.prototype.slice.call(arguments, 2));
    return rawSetInterval.apply(window, args);
  };

  // ── overlay ────────────────────────────────────────────────────────────────
  // Sits above the save panel (z-index 100000) and swallows clicks, so a stray
  // click while the game is frozen can't queue up an action for the resume frame.
  const css = document.createElement("style");
  css.textContent = `
#ss-pause-veil{
  position:fixed; inset:0; z-index:200000;
  display:none; align-items:center; justify-content:center;
  background:radial-gradient(ellipse at center,rgba(0,0,0,.72) 0%,rgba(0,0,0,.92) 100%);
  color:#e8e4d8; text-align:center; user-select:none; cursor:default;
}
#ss-pause-veil.ss-on{ display:flex; }
#ss-pause-veil b{
  display:block; font:600 96px/1 "Cinzel","Trajan Pro","Palatino Linotype",Palatino,
       "Book Antiqua",Georgia,"Times New Roman",serif;
  letter-spacing:.04em; text-shadow:0 0 28px rgba(0,0,0,.9);
}`;
  document.head.appendChild(css);

  const veil = document.createElement("div");
  veil.id = "ss-pause-veil";
  const big = document.createElement("b");
  big.textContent = "❚❚";
  veil.appendChild(big);

  const attach = () => document.body && document.body.appendChild(veil);
  if (document.body) attach();
  else document.addEventListener("DOMContentLoaded", attach, { once: true });

  // ── pause / resume ─────────────────────────────────────────────────────────
  // Install the driver-1 gate on whichever Module is live. Idempotent, and
  // re-checked on every pause because the Module only exists once the instance
  // resolves.
  function arm(m) {
    if (!m || m.__ssPauseGate) return;
    m.__ssPauseGate = true;
    m.preMainLoop = () => !paused;      // false === skip this frame entirely
  }

  function pause() {
    arm(mod());                          // no-op until the instance resolves
    paused = true;                       // gates BOTH drivers; driver 2 needs no Module
    veil.classList.add("ss-on");
  }

  function resumeNow() {
    paused = false;                      // both gates read this on the next tick
    veil.classList.remove("ss-on");
  }

  // ── triggers ───────────────────────────────────────────────────────────────
  // document.hidden covers minimise/tab-switch; hasFocus() covers app-switch with
  // the window still on screen. Either one means "not being played right now".
  const away = () => document.hidden || !document.hasFocus();

  window.addEventListener("blur", pause);
  window.addEventListener("focus", () => { if (!away()) resumeNow(); });
  document.addEventListener("visibilitychange", () => {
    if (away()) pause(); else resumeNow();
  });

  // Console escape hatch, and something to assert against in a playtest.
  window.__ssPause = {
    pause, resume: resumeNow,
    state: () => {
      const m = mod();
      return {
        paused, hasModule: !!m,
        gateArmed: !!(m && m.__ssPauseGate),
        // engine setInterval ticks we wrapped (driver 2). Should be >= 1 once
        // loaded; if it is 0 the engine is not using that driver on this run.
        engineTicksWrapped: engineTicks,
        // what the engine sees on its next frame; must be false while paused
        gateSays: m && m.preMainLoop ? m.preMainLoop() : null
      };
    }
  };
})();
