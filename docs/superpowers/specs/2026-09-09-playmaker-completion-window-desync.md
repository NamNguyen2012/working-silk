# Persisted-completion / dropped-transient-callback desynchronization

## Diagnostic identity

- **Canonical label:** persisted-completion / dropped-transient-callback desynchronization
- **Search key:** `PFSM-COMPLETION-WINDOW`
- **System:** Unity WebGL scenes whose durable completion state is coordinated with a PlayMaker presentation sequence
- **Not the same as:** corrupt scene data, a missing sprite alone, a disabled serialized collider, direct player contact, or an incorrect save key

## Exact failure shape

The controller marks an encounter complete before its delayed presentation sequence reaches its final state. The normal presentation path then depends on one or more transient `FINISHED` callbacks. If a callback is dropped, or execution is interrupted during that window, durable completion remains true even though the player did not observe the final transition. On reload, the completed-record path jumps directly to the final state and deactivates the associated visual and collider. The world therefore appears to have advanced without the corresponding event being shown.

For the confirmed `Bone_01` case:

1. `BattleScene.EndBattle()` sets `completed = true` before the delayed end sequence.
2. The `End Scene` FSM later receives `BATTLE END`, reaches `End Antic`, and synchronously sends `BREAK` to its children.
3. `Crumble Gate` and `Crumble Gate (1)` enter `Antic`; their only path to `Break` is `FINISHED`.
4. If that callback is lost, the intended break is not completed during the live sequence.
5. A later load reads `Bone_01 / Battle Scene = true`; `BATTLE COMPLETED` takes the completed path and deactivates the parent, including both wall colliders.

## Evidence checklist for future cases

Classify a report as `PFSM-COMPLETION-WINDOW` only when all applicable evidence agrees:

- The missing object and its collider share the same state change, ruling out a render-only issue.
- Current scene objects, FSMs, and collider settings match an untouched source or known-good bundle.
- The durable controller records completion before the visible sequence finishes.
- The normal path enters transient states that require `FINISHED` or an equivalent callback.
- The completed-load path bypasses those transient states and applies the final world state directly.
- No ordinary player-contact transition explains the change.
- A safe recovery event can be proven harmless in every resting/start state of the exact target FSM.

## Confirmed and candidate scenes

- Confirmed: `Bone_01` / `End Scene` / `Crumble Gate` and `Crumble Gate (1)`.
- Same structural risk, not automatically patched: `Room_CrowCourt`, `Shadow_18`, and `Arborium_07`.
- Audited and ruled out for this exact callback hazard: `Cog_10_Destroyed`, `Slab_16`, and `Room_Forge`.

The three candidates must be diagnosed independently before any recovery nudge. Their host names or initialization states make a broad periodic `FINISHED` unsafe.

## Safe-fix criteria

A JavaScript watchdog is acceptable only if:

- every target GameObject name is globally unique;
- the resting state ignores `FINISHED`;
- `FINISHED` advances only the intended transient recovery path;
- the watchdog sends no completion, battle, or break event itself;
- it skips calls while IndexedDB save persistence is active; and
- behavior tests assert the complete set of target calls, so adding a broad host later fails the test.

For `Bone_01`, only `Crumble Gate` and `Crumble Gate (1)` meet these criteria. Their resting `Idle` states ignore `FINISHED`; only a legitimate prior `BREAK` can put them into `Antic`, where `FINISHED` completes the intended transition.

## Live validation

- **Date:** 2026-09-10
- **Commit:** `9a77dc9` (`fix: recover dropped arena wall callback`)
- **Build:** local full build from `E:/silksong/silksong-game-quarter`
- **Result:** user-confirmed working in the affected `Bone_01` arena. The wall state now follows the intended encounter completion sequence instead of appearing prematurely advanced.
- **Conclusion:** the narrow two-host `FINISHED` watchdog is a validated mitigation for the confirmed `PFSM-COMPLETION-WINDOW` case.
- **Boundary:** this validation does not establish that the three candidate scenes have the same runtime failure; they remain unpatched pending independent reproduction.

## Diagnostic procedure

1. Identify the persistent component and effective scene/object record key.
2. Compare the normal completion event path with the completed-load path.
3. Dump every state transition on the proposed target, especially start and resting states.
4. Scan the full scene archive for duplicate host names before using `SendMessage`.
5. Compare relevant serialized objects byte-for-byte against a known-good archive.
6. Test recovery with the narrowest event and target set; never broadcast guessed host names.
7. Keep already-completed saves separate from runtime prevention. Rewriting a save is a different operation and requires its own evidence and authorization.
