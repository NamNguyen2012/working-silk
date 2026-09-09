# Bone_01 Completion Watchdog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover a dropped post-encounter wall callback in `Bone_01` without advancing the wall early or affecting any other scene.

**Architecture:** Add one independent two-second JavaScript watchdog beside the existing HUD watchdog. It sends only `FINISHED` to the two globally unique wall GameObjects, and it reuses the existing save-flush guard. Exercise the real browser script in a Node VM so tests observe its scheduled callbacks and Unity bridge calls rather than inspecting source text.

**Tech Stack:** Browser JavaScript, Unity WebGL `SendMessage`, PlayMaker FSM events, Node.js `node:test`, `node:vm`.

**Spec:** `docs/superpowers/specs/2026-09-09-playmaker-completion-window-desync.md`

## Global Constraints

- The gameplay implementation modifies only `anim-trace.js` and its new focused test; the diagnostic spec and this plan are documentation. Keep packed bundles, save data/schema, deployment files, and unrelated gameplay logic unchanged.
- Target exactly `Crumble Gate` and `Crumble Gate (1)`.
- Send exactly `SendEvent`, `FINISHED`; never send `BREAK`, `BATTLE END`, or `BATTLE COMPLETED`.
- Run every 2000 milliseconds and skip the whole tick while `saveFlushing()` is true.
- Preserve the existing manual nudge and HUD watchdog behavior unchanged.
- Do not automatically patch `Room_CrowCourt`, `Shadow_18`, or `Arborium_07`.
- Preserve the unrelated untracked `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md`.

---

### Task 1: Narrow wall callback watchdog

**Files:**
- Create: `tests/anim-trace-watchdog.test.cjs`
- Modify: `anim-trace.js` after the existing HUD watchdog setup

**Interfaces:**
- Consumes: existing `saveFlushing(): boolean`, `window.unityInstance.SendMessage(gameObject, method, event)`, and browser `setInterval(callback, milliseconds)`.
- Produces: a private interval that retries `FINISHED` for exactly the two wall hosts every 2000 ms; no new user-facing control or save mutation.

- [ ] **Step 1: Write the VM harness and failing behavior test**

Create `tests/anim-trace-watchdog.test.cjs` with a real evaluation of `anim-trace.js`. The harness supplies browser boundaries and captures scheduled callbacks plus Unity bridge calls:

```js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'anim-trace.js'), 'utf8');

function boot({ withUnity = true, flushing = false } = {}) {
  const intervals = [];
  const calls = [];
  const quiet = () => {};
  const console = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet };
  const localStorage = { setItem: quiet, removeItem: quiet };
  const window = {
    addEventListener: quiet,
    localStorage,
  };
  if (withUnity) {
    window.unityInstance = {
      Module: { __unityIdbfsMount: { mount: { idbPersistState: flushing } } },
      SendMessage(host, method, event) { calls.push([host, method, event]); },
    };
  }
  const context = {
    window,
    console,
    localStorage,
    performance: { now: () => 0 },
    requestAnimationFrame: quiet,
    setInterval(callback, milliseconds) {
      intervals.push({ callback, milliseconds });
      return intervals.length;
    },
    clearInterval: quiet,
    document: { createElement: () => ({ click: quiet }) },
    URL: { createObjectURL: () => 'blob:test' },
    Blob: class Blob {},
  };
  context.globalThis = context;
  runInNewContext(source, context, { filename: 'anim-trace.js' });
  return { calls, intervals };
}

test('periodic recovery sends FINISHED only to the HUD and two arena wall hosts', () => {
  const runtime = boot();
  for (const interval of runtime.intervals) interval.callback();
  assert.deepEqual(runtime.calls, [
    ['Spool', 'SendEvent', 'FINISHED'],
    ['Crumble Gate', 'SendEvent', 'FINISHED'],
    ['Crumble Gate (1)', 'SendEvent', 'FINISHED'],
  ]);
  assert.deepEqual(runtime.intervals.map(item => item.milliseconds), [2000, 2000]);
});

test('periodic recovery sends nothing while a save is flushing', () => {
  const runtime = boot({ flushing: true });
  for (const interval of runtime.intervals) interval.callback();
  assert.deepEqual(runtime.calls, []);
});

test('periodic recovery is inert before the Unity bridge exists', () => {
  const runtime = boot({ withUnity: false });
  assert.doesNotThrow(() => {
    for (const interval of runtime.intervals) interval.callback();
  });
  assert.deepEqual(runtime.calls, []);
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs
```

Expected: the first test fails because only the existing `Spool` interval/call exists; the save-flush and missing-bridge safety tests pass.

- [ ] **Step 3: Add the minimal watchdog**

Immediately after the existing HUD watchdog setup in `anim-trace.js`, add:

```js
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
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs
```

Expected: 3 tests pass, 0 fail.

- [ ] **Step 5: Run regression tests**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs tests/offline-core.test.cjs tests/prepare-offline.test.mjs tests/package-shell.test.mjs tests/offline-browser.mjs
python -m unittest tests.test_gate
```

Expected: 69 Node tests and 5 Python tests pass with no failures.

- [ ] **Step 6: Review scope and commit**

Run `git diff --check`, inspect `git diff -- anim-trace.js tests/anim-trace-watchdog.test.cjs`, and verify the unrelated untracked plan is unchanged. Commit only the spec, this plan, the focused test, and `anim-trace.js`:

```powershell
git add -- docs/superpowers/specs/2026-09-09-playmaker-completion-window-desync.md docs/superpowers/plans/2026-09-09-bone-01-completion-watchdog.md tests/anim-trace-watchdog.test.cjs anim-trace.js
git commit -m "fix: recover dropped arena wall callback"
```
