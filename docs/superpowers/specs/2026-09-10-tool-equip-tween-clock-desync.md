# Paused-inventory tool-tween clock-domain cleanup desynchronization

> **Rejected for the current pink-screen bug (2026-09-11):** the browser fetched the implementation containing a repeating `Tween Tool.Cancel()` call, but the user's live reproduction remained pink. This disproves `Tween Tool` teardown as the controlling boundary for this symptom. Do not reuse `UITWEEN-CLOCK-DESYNC` for a future report unless a one-shot `Cancel()` probe first clears that report's artifact.

## Diagnostic identity

- **Canonical label:** paused-inventory tool-tween clock-domain cleanup desynchronization
- **Search key:** `UITWEEN-CLOCK-DESYNC`
- **System:** Unity WebGL inventory effects that animate on unscaled time but clean themselves up after a scaled-time coroutine wait
- **Not the same as:** a missing shader, a damaged texture atlas, a failed tool equip, a save-state mutation, a frozen Unity main loop, or the `PFSM-COMPLETION-WINDOW` scene-state issue

## Exact failure shape

Equipping a tool succeeds logically, but the transient `Tween Tool` presentation remains active. Its category-coloured `Glow` child uses the `white_light` sprite at a world size large enough to cover the inventory camera. When the effect is stranded near its opaque frame, the canvas becomes a uniform tool-category colour while the tween icon and destination icon remain visible. Input and tool behavior continue because the logical equip callback runs before visual cleanup.

The confirmed control flow is:

1. `GameManager.SetIsInventoryOpen(true)` calls `SetPausedState(true)`, which sets the game time scale to zero.
2. `InventoryItemToolTween.DoPlace(...)` activates GameObject `Tween Tool`, colours its trail and two `toolColoured` renderers, and starts `MoveRoutine(...)`.
3. `MoveRoutine` moves for 0.1 seconds using `Time.unscaledDeltaTime`, then invokes `queuedTweenEnd`. At this point the tool is equipped and normal selection logic can continue.
4. The same routine plays Animator state `Place`, then waits with `WaitForSeconds(animator.GetCurrentAnimatorStateInfo(0).length)`. `WaitForSeconds` uses scaled time, while the serialized Animator has `m_UpdateMode = 2` (`UnscaledTime`).
5. Renderer shutdown, particle draining, and `gameObject.SetActive(false)` are all below that scaled wait. During the paused inventory, that cleanup path cannot advance normally. If the WebGL presentation remains at an opaque frame instead of settling invisibly, the category-coloured glow remains over the canvas.
6. `InventoryItemToolTween.Cancel()` is the built-in interruption path. It safely stops the routine, invokes any still-pending logical callback, and deactivates `Tween Tool`.

## Evidence captured on 2026-09-10

- The failing screenshot is `C:/Users/hiept/Downloads/drive-download-20260910T153748Z-1-001/Screenshot 2026-09-10 163642.png`.
- The normal pre-equip screenshot is `C:/Users/hiept/Downloads/drive-download-20260910T153748Z-1-001/Screenshot 2026-09-10 163555.png`.
- The screenshots are 47 seconds apart. The failure is therefore not a normal 0.33-second flourish.
- Colour `#ec837a` occupies 80.88% of the failing screenshot. The same colour occurs only in the red tool accents in the normal screenshot, which ties the fill to `GetToolTypeColor(...)` rather than Unity's missing-shader magenta.
- The failing frame still contains the moving/equipped tool icons, and the user confirmed tools remain usable. This matches `queuedTweenEnd` completing before the visual teardown.
- Affected examples include Straight Pin (`type = 0`), Longneedle/Longpin (`type = 1`), and Mosscreep Tool/Druid's Eye (`type = 1`). The shared tween path, rather than an individual ToolItem record, is the common boundary.
- The complete 27-object `Tween Tool` subtree in both `packed-prefabs` and `packed-scenes-menu_title` is field-for-field identical to the pristine source, including the manager reference, transforms, renderers, `white_light` sprite reference, particle system, Animator, and `InventoryItemToolTween` fields.
- `packed-animations-ui...bundle`, which contains controller `Tween Tool` and clips `Idle`, `Place`, and `Place Skill`, is byte-identical to pristine (`SHA-256 86031BDB6EED4017134C3D8EBBF6E56200FC4C7BA064CD515708EFB3AF8934FE`).
- The `Place` clip is 0.333333 seconds. Its root alpha returns to zero at the final key. The observed persistent opaque state is therefore a runtime cleanup/evaluation stall, not authored final-frame content.
- `packed-materials` and `packed-shaders` are byte-identical to pristine. Restoring either bundle cannot address this failure.
- A scan of all 165 current WebGL bundles found exactly two GameObjects named `Tween Tool`: the packed prefab asset and its `Menu_Title` scene instance. Both carry `InventoryItemToolTween`; there is no unrelated receiver with that name.

## Root-cause confirmation gate

Before installing an automatic recovery, reproduce the pink screen locally and run this once in the browser console:

```js
window.unityInstance.SendMessage("Tween Tool", "Cancel")
```

The hypothesis is confirmed only if the pink layer disappears immediately, the inventory/game becomes visible, and the equipped tool remains equipped and usable. If any of those conditions fails, stop and investigate the actual active renderer rather than adding a watchdog.

## Safe recovery contract

An automatic mitigation may be added only under these constraints:

- Target exactly GameObject `Tween Tool` and public method `Cancel`, with no event or value argument.
- Never send `FINISHED`, tool equip events, synthetic input, or save mutations.
- Reuse the existing `saveFlushing()` guard so the JavaScript-to-Wasm call is skipped during IndexedDB persistence.
- Use a two-second interval. A healthy effect is authored to finish in well under one second; a stuck effect is cleared within at most two seconds.
- Treat `Cancel()` as the authoritative cleanup because it is already used by `InventoryItemToolManager.OnPaneEnd` and preserves a pending callback if interruption occurs early.
- Keep all packed bundles unchanged. The relevant source data is pristine and broad restoration would create unrelated size and memory regressions.
- Tests must assert the complete set of periodic Unity bridge calls, including that `Tween Tool` receives `Cancel` and never `SendEvent`.

## Future diagnosis checklist

Classify another report as `UITWEEN-CLOCK-DESYNC` only when all applicable evidence agrees:

- The underlying action succeeds while a transient presentation remains visible.
- The stuck colour or sprite belongs to the transient effect, not a missing-material checker.
- A logical callback occurs before the stalled visual-cleanup boundary.
- The effect mixes scaled and unscaled timing, or otherwise has a cleanup wait that cannot progress in the current pause state.
- Relevant assets and serialized component fields match a known-good build.
- Calling the component's own cancellation/teardown method removes the artifact without changing gameplay state.
- The proposed message target is unique to equivalent receivers in all concurrently loadable content.

## Validation status

- Static root-cause trace: complete.
- One-shot `Cancel` confirmation: not observed before implementation; the user explicitly deferred it to gameplay testing.
- Automatic recovery trial: rejected. The browser fetched the new script, repeated cancellation did not clear the overlay, and the ineffective watchdog was removed before further diagnosis.
- User acceptance result: failed with the persistent coral overlay still present after equipping an affected tool.
- Next action: reopen root-cause investigation and identify the actual full-screen renderer or camera effect before proposing another fix.
