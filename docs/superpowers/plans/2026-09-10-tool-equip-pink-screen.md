# Tool Equip Pink Screen Implementation Plan

> **Outcome (2026-09-11): rejected after live test.** The browser fetched the watchdog build, but repeated `Tween Tool.Cancel()` calls did not clear the coral overlay. The implementation was removed and the root-cause investigation was reopened. Unchecked gameplay steps below are retained as the record of the safety gate that was deferred.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent the inventory's category-coloured `Tween Tool` effect from remaining over the canvas after a tool has already equipped, without modifying tool data, packed assets, save state, or unrelated gameplay watchdogs.

**Architecture:** First prove the diagnosed boundary with the component's existing `Cancel()` method. Then extend the existing browser-side recovery layer in `anim-trace.js` with one save-aware, two-second watchdog that calls `Cancel` on the active `Tween Tool`. Exercise the real browser script in the existing Node VM harness so tests verify exact Unity bridge calls and prevent the recovery from broadening later.

**Tech Stack:** Browser JavaScript, Unity WebGL `SendMessage`, Unity `InventoryItemToolTween.Cancel()`, Node.js `node:test`, `node:vm`, local `ss.py` server.

**Spec:** `docs/superpowers/specs/2026-09-10-tool-equip-tween-clock-desync.md`

**Execution note (2026-09-11):** The user explicitly chose inline execution and said they would perform the gameplay test, overriding the pre-code runtime gate for this session. The one-shot `Cancel` probe and gameplay acceptance matrix therefore remain pending user validation; automated implementation may proceed, and deployment remains out of scope.

## Global Constraints

- Do not modify anything until the one-shot console call proves that `Tween Tool.Cancel()` clears the pink layer while preserving the equipped tool.
- Production changes are limited to `anim-trace.js`; behavior-test changes are limited to `tests/anim-trace-watchdog.test.cjs`. This plan and its diagnostic spec are the only documentation changes.
- Keep every file under `StreamingAssets/`, `Build/`, `dist/`, and `deploy/` unchanged.
- Keep the existing `Spool`, `Crumble Gate`, and `Crumble Gate (1)` recovery behavior unchanged.
- Target exactly `Tween Tool` and invoke exactly `Cancel` with no third argument. Do not send `FINISHED` or any equip event.
- Use the existing `saveFlushing()` guard and a 2000 millisecond interval.
- Preserve the unrelated untracked `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md`.
- Do not deploy to Azure as part of this fix. Validate locally first; deployment remains a separate, explicit action.

---

### Task 1: Confirm the teardown boundary in the real runtime

**Files:**
- Read only: `anim-trace.js`
- Read only: `E:/silksong/reference/decompiled-src/InventoryItemToolTween.cs`
- Read only: `E:/silksong/reference/decompiled-src/GameManager.cs`

**Interfaces:**
- Consumes: `window.unityInstance.SendMessage(gameObjectName, methodName)` and the active `InventoryItemToolTween` on GameObject `Tween Tool`.
- Produces: a go/no-go result; no persisted source or save changes.

- [x] **Step 1: Verify a clean worktree boundary**

Run:

```powershell
git status --short
git rev-parse --short HEAD
```

Expected: HEAD is `bfe6c24` unless newer intentional work exists; the only pre-existing untracked item is `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md`. Do not stage or delete it.

- [x] **Step 2: Start or reuse the local game server**

Run in `E:/silksong/silksong-game-quarter`:

```powershell
python ss.py 8250
```

Open `http://127.0.0.1:8250/local.html`. If port 8250 is already serving this exact checkout, reuse it instead of starting a second process.

- [ ] **Step 3: Reproduce with a known affected tool**

Open the Tools inventory, equip Straight Pin, and wait at least three seconds. Confirm all three conditions:

1. most of the canvas remains `#ec837a`/coral;
2. the tween/equipped icons remain visible; and
3. the equip itself has succeeded.

If the failure does not reproduce, repeat with Longneedle/Longpin and Druid's Eye. Do not continue to an automatic fix without a live reproduction.

- [ ] **Step 4: Run the one-shot root-cause probe**

With the pink layer still present, run in the browser console:

```js
window.unityInstance.SendMessage("Tween Tool", "Cancel")
```

Expected immediately: the pink layer disappears, the normal inventory/game is visible, and the selected tool stays equipped and usable.

- [ ] **Step 5: Enforce the decision gate**

If all expected outcomes occur, record `UITWEEN-CLOCK-DESYNC confirmed` in the implementation notes and proceed. If the layer remains, the tool becomes unequipped, or another object changes state, stop this plan. Capture `ssAnimReport()` and inspect the active renderer instead; do not add the watchdog below.

---

### Task 2: Specify the narrow watchdog in the real-script test harness

**Files:**
- Modify: `tests/anim-trace-watchdog.test.cjs`

**Interfaces:**
- Consumes: scheduled interval callbacks and the mocked `window.unityInstance.SendMessage` boundary.
- Produces: exact assertions for one new `Tween Tool`/`Cancel` call, save-flush suppression, and pre-Unity inertness.

- [x] **Step 1: Extend the bridge mock to preserve optional arguments**

Keep the existing mock behavior, but ensure a two-argument call records an explicit `undefined` third slot:

```js
SendMessage(host, method, event) { calls.push([host, method, event]); },
```

No production implementation is added in this step.

- [x] **Step 2: Add the failing exact-call expectation**

Rename the first test to describe all periodic recoveries and extend its expected calls to:

```js
assert.deepEqual(runtime.calls, [
  ['Spool', 'SendEvent', 'FINISHED'],
  ['Crumble Gate', 'SendEvent', 'FINISHED'],
  ['Crumble Gate (1)', 'SendEvent', 'FINISHED'],
  ['Tween Tool', 'Cancel', undefined],
]);
assert.deepEqual(runtime.intervals.map(item => item.milliseconds), [2000, 2000, 2000]);
```

Add an explicit safety assertion in the same test:

```js
assert.equal(
  runtime.calls.some(call => call[0] === 'Tween Tool' && call[1] === 'SendEvent'),
  false,
);
```

- [x] **Step 3: Run the focused test and verify RED**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs
```

Expected: the first test fails because only two intervals and the three existing calls are present. The save-flush and missing-bridge tests continue to pass.

- [x] **Step 4: Inspect the test-only diff**

Run:

```powershell
git diff -- tests/anim-trace-watchdog.test.cjs
git diff --check
```

Expected: only the new exact-call contract is present, with no production change yet.

---

### Task 3: Add the minimal save-aware teardown watchdog

**Files:**
- Modify: `anim-trace.js` immediately after the existing `Crumble Gate` watchdog

**Interfaces:**
- Consumes: existing `saveFlushing()`, `window.unityInstance`, and browser `setInterval`.
- Produces: a private 2000 ms recovery tick that calls `InventoryItemToolTween.Cancel()` only when an active GameObject named `Tween Tool` can receive it.

- [x] **Step 1: Add the recovery code**

Add exactly this block after `setInterval(crumbleGateWatchdogTick, CRUMBLE_GATE_TICK_MS);`:

```js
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
```

Do not add a UI button, keyboard listener, renderer mutation, bundle edit, or event broadcast.

- [x] **Step 2: Run the focused test and verify GREEN**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs
```

Expected: all focused tests pass. The exact call list contains `Tween Tool`/`Cancel` once per simulated tick, and the save-flush test records no bridge calls.

- [x] **Step 3: Review the surgical diff**

Run:

```powershell
git diff -- anim-trace.js tests/anim-trace-watchdog.test.cjs
git diff --check
```

Expected: one private watchdog block and its focused behavior assertions; no packed asset or deployment changes.

- [ ] **Step 4: Commit the automated fix**

Run:

```powershell
git add -- anim-trace.js tests/anim-trace-watchdog.test.cjs docs/superpowers/specs/2026-09-10-tool-equip-tween-clock-desync.md docs/superpowers/plans/2026-09-10-tool-equip-pink-screen.md
git commit -m "fix: cancel stuck tool equip tween"
```

Before committing, verify the unrelated August plan is not staged with `git diff --cached --name-only`.

---

### Task 4: Run automated regression verification

**Files:**
- Test only: existing JavaScript, browser, packaging, offline, and gate suites

- [x] **Step 1: Run all Node regression tests**

Run:

```powershell
node --test tests/anim-trace-watchdog.test.cjs tests/offline-core.test.cjs tests/prepare-offline.test.mjs tests/package-shell.test.mjs tests/offline-browser.mjs
```

Expected: every test passes with zero failures. Existing assertions for `Spool`, `Crumble Gate`, offline caching, and shell packaging remain green.

- [x] **Step 2: Run the Python gate suite**

Run:

```powershell
python -m unittest tests.test_gate
```

Expected: all gate tests pass with zero failures.

- [ ] **Step 3: Confirm binary and deployment scope**

Run:

```powershell
git status --short
git diff HEAD^ --name-only
git diff --check HEAD^
```

Expected: the implementation commit contains only `anim-trace.js`, `tests/anim-trace-watchdog.test.cjs`, this plan, and the diagnostic spec. No file under `Build/`, `StreamingAssets/`, `dist/`, or `deploy/` changed.

---

### Task 5: Perform the local gameplay acceptance matrix

**Files:**
- Read only: the locally served build and browser console/report output
- Modify after acceptance only: `docs/superpowers/specs/2026-09-10-tool-equip-tween-clock-desync.md`

- [ ] **Step 1: Reload the local page cleanly**

Hard-reload `http://127.0.0.1:8250/local.html` so the updated `anim-trace.js` is loaded. Do not test an Azure or service-worker-cached copy.

- [ ] **Step 2: Test the three reported tools**

For each of Straight Pin, Longneedle/Longpin, and Druid's Eye:

1. equip the tool;
2. wait at least three seconds;
3. unequip and re-equip it;
4. close and reopen the inventory; and
5. use the tool in gameplay where applicable.

Pass criteria: any normal flash clears within two seconds, no persistent coral layer remains, the inventory/world stays visible, and the tool remains equipped and usable.

- [ ] **Step 3: Test cross-category controls**

Repeat the equip/unequip sequence with Compass (`type = 2`) and Thread Sphere (`type = 3`) if present in the save. This checks that the recovery is independent of the red/blue tool category and does not damage skill-slot placement.

- [ ] **Step 4: Check existing recovery regressions**

Confirm the silk spool HUD still appears after entering gameplay. If the `Bone_01` arena is reachable in the test save, confirm the previously validated wall still follows battle completion. Check the console for a new repeating exception; expected `SendMessage ... not found` noise remains capture-filtered.

- [ ] **Step 5: Record live validation**

After user confirmation, update the spec's `Validation status` with the date, commit hash, tested tools, and result. Commit that documentation-only update:

```powershell
git add -- docs/superpowers/specs/2026-09-10-tool-equip-tween-clock-desync.md
git commit -m "docs: record tool tween playtest"
```

---

### Task 6: Final review and handoff

- [ ] **Step 1: Verify repository state**

Run:

```powershell
git status --short
git log -3 --oneline
```

Expected: implementation and validation commits are present; the pre-existing August plan remains untracked and untouched unless the user independently chose to add it.

- [ ] **Step 2: Report the behavioral boundary**

State explicitly that the fix cancels only the transient equip presentation. It does not alter ToolItem records, tool functionality, packed textures/materials/shaders, inventory save data, the arena wall fix, offline caching, or Azure deployment.

- [ ] **Step 3: Keep deployment separate**

Do not package or deploy until the user explicitly requests deployment of the locally accepted commit.
