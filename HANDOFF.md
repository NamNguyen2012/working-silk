# Silksong Webport — HANDOFF.md

## Purpose

This is the authoritative continuation file for the Silksong webport project.

Use it to resume after:
- context compaction
- model/provider switch
- OpenCode session restart
- moving between ChatGPT and OpenCode Go
- agent crash or lost conversation state

Do **not** replay the full historical investigation unless this file lacks a required fact.

---

# 1. Task Order

Keep this exact order:

1. **Fix tools coral/pink screen**
2. **Verify arena fix usage, if ever needed**
3. **Fix widow stall** using the earlier crest-fix approach, but with the nudge location changed
4. **HARD:** find the common root cause of all webport issues — why the webport differs from the base game and why these fixes are needed

Only **Task 1** is active.

Do not work on arena, widow, or the global root-cause task until Task 1 is actually fixed.

---

# 2. Canonical Repository

Windows:

```text
D:\silksong\silksong-game-quarter
```

WSL:

```text
/mnt/d/silksong/silksong-game-quarter
```

Expected branch:

```text
feature/silksong-offline
```

Expected HEAD:

```text
4bd59577ffe4bb4b88944f1526d1c9e1a58cb59c
```

Reference/pristine source:

```text
/mnt/d/silksong/fullres-source
```

Decompiled source:

```text
/mnt/d/silksong/reference/decompiled-src
```

---

# 3. Git Safety

The working tree contains important pre-existing user work.

At the start of every new session run:

```powershell
git branch --show-current
git rev-parse HEAD
git status --short
git diff --check
```

Treat the **entire starting working tree** as protected.

Do not rely on an old dirty-entry count; always snapshot the current one.

Never:
- reset
- clean
- stash
- restore unrelated files
- stage unrelated files
- commit unless explicitly asked
- rewrite/regenerate unrelated bundles or assets

The new OpenCode workflow is project-local and intentionally uncommitted unless the user later chooses otherwise.

---

# 4. OpenCode Workflow — Current Setup

OpenCode version used during setup:

```text
1.18.30
```

The implementation confirmed this installation uses the **1.x schema**:
- `permission`
- `agent`
- `command`
- `.opencode/agent/`
- `.opencode/skill/`
- `.opencode/command/`

Do **not** mix in v2 plural keys such as `permissions`, `agents`, or `shell` unless OpenCode is intentionally upgraded and the workflow is migrated.

Project-local workflow files now exist under:

```text
.opencode/
  agent/
  skill/
  command/
```

`AGENTS.md` was appended with the workflow rules. Its original content was preserved.

Global OpenCode config was not modified.

---

# 5. Agent Architecture

## `silksong-lead`

Primary, read-only orchestrator.

Responsibilities:
- read this HANDOFF
- read AGENTS.md
- verify repo state
- maintain the evidence ledger
- choose the highest-value unresolved question
- delegate at most two genuinely independent read-only investigations
- use the adversarial reviewer
- apply the evidence gate
- return exactly one next action

Must **not** edit repository files.

Must **not** be able to invoke `silksong-builder`.

Allowed subagents:
- `silksong-forensics`
- `silksong-render`
- `silksong-reviewer`
- `silksong-verifier`

## `silksong-forensics`

Read-only Unity/PlayMaker/serialized-data specialist.

Use for:
- UnityPy
- PPtrs
- FSM states/actions
- serialized variables
- GameObject hierarchy
- renderer bounds/layers
- transition/event wiring
- dirty-vs-pristine asset comparison

Scratch decoding belongs in `/tmp`.

## `silksong-render`

Read-only render/camera/reachability specialist.

Use for:
- camera stack
- RenderTexture flow
- postprocess/scaler path
- geometry/layering
- lifecycle/timing
- independent challenge of a serialized candidate

## `silksong-reviewer`

Read-only adversarial reviewer.

Its job is to **kill weak candidates**, not summarize them.

For the coral bug it applies the A–E candidate gate.

## `silksong-builder`

Primary, write-capable agent.

The user must manually switch to this agent.

Use only after the lead has produced an approved causal-test or permanent-fix contract.

Do not use it for open-ended investigation.

## `silksong-verifier`

Independent read-only verifier.

Checks:
- scope
- diff
- tests
- runtime reproduction
- negative controls
- whether causal ownership is actually confirmed

Do not accept builder claims without fresh evidence.

---

# 6. Evidence Gate

A candidate may reach a causal write test only if **all five** pass:

## A — Geometry / layer

Can it affect the observed gameplay/world region while inventory/HUD stays healthy?

## B — Color / source

Can it produce exact `#ec837a`, or is there a verified path supplying that value?

## C — Timing

Can it operate under the observed inventory/pause/timing behavior?

## D — Persistence

Can it produce the stable, persistent corrupt state?

## E — Reachability

Is there a verified/strong route from red/attack-tool state to the candidate?

Rule:

```text
UNKNOWN != PASS
```

An UNKNOWN does not mean permanently dead, but it does mean **no builder yet**.

---

# 7. Commands

After restarting OpenCode from the project root:

## Continue investigation

```text
/silksong-continue
```

Runs the read-only lead.

Use this for the current state.

## Run an approved causal test

```text
/silksong-causal-test <approved contract>
```

Runs the builder.

Only use after the lead has passed the evidence gate and produced a bounded contract.

## Verify

```text
/silksong-verify
```

Runs the independent verifier.

Use after a builder change and after the eventual permanent fix.

---

# 8. IMPORTANT: Live Permission Smoke Test Still Needed

The workflow files passed static checks, but live enforcement was **not yet proven** at setup time.

After restarting OpenCode, verify these before trusting the workflow:

1. `silksong-lead` cannot create/edit a repo file.
2. `silksong-lead` cannot invoke `silksong-builder`.
3. `silksong-lead` can invoke `silksong-forensics`.
4. `silksong-reviewer` cannot edit.
5. `silksong-verifier` cannot edit.
6. `silksong-builder` asks for edit authorization rather than silently writing.
7. dangerous git commands remain denied.

If any of these fail:
- stop;
- fix the workflow permissions;
- do not continue the Silksong investigation until enforcement is understood.

---

# 9. Current Bug — Tools Coral/Pink Screen

Exact observed coral:

```text
#ec837a
RGB(236,131,122)
```

Established runtime facts:

1. all tested red tools reproduce;
2. blue/yellow tested tools do not;
3. throwing, collision, and damage are not required;
4. equipping red while inventory is open does not immediately corrupt the visible inventory;
5. waiting in inventory after equip does not prevent the bug;
6. world/gameplay can initially be healthy after leaving inventory;
7. corruption can develop underneath an open inventory;
8. inventory/HUD can render normally above the corrupt world;
9. closing inventory after the world is already corrupt reveals pink immediately;
10. corrupt world state persists;
11. no coral DOM/CSS overlay has been found;
12. the bug is inside Unity/world rendering or a Unity world-layer fullscreen/render-state path.

Do not revert to the old simplified statement "pink happens exactly on equip."

Better model:

```text
red tool state established
→ inventory may remain visually healthy
→ world render state later becomes corrupted
→ inventory/HUD can continue rendering above it
```

---

# 10. Layering Evidence

A previous paired runtime test established:

## Pink gameplay

All seven sampled points reached:

```text
#ec837a
```

with:

```text
uniform=1
```

and a very small PNG relative to healthy gameplay.

## Inventory reopened after corruption

Inventory/UI rendered normally while exposed top/background remained pink.

## Close inventory again

Uniform coral returned immediately if the underlying world had already corrupted.

Conclusion:

```text
gameplay/world render path
→ CORAL FAILURE
→ inventory/HUD renders above it
→ final Unity canvas
```

This strongly demotes:
- DOM/CSS overlay
- final browser compositor-only corruption
- painters that necessarily overwrite all HUD/UI

---

# 11. Transition Profiler Result

The profiler is already implemented and heavily tested.

Latest known test state before workflow migration:

```text
tests/tool-pink-diag.test.cjs: 65 pass
tests/anim-trace-watchdog.test.cjs: 4 pass
```

Do not build another generic frame/color profiler unless a named causal candidate absolutely requires one.

Representative real trace:

```text
#00 t=16   coral=0.0  black=75.8 png=330k healthy
#01 t=533  coral=0.0  black=75.8 png=330k healthy
#02 t=1049 coral=0.0  black=75.8 png=330k healthy
#03 t=1551 coral=46.1 black=37.5 png=82k  transition
#04 t=2051 coral=62.5 black=37.5 png=18k  final corrupt pattern
#05...#20 essentially identical to #04
```

Interpretation:

```text
healthy
→ delayed onset
→ near-abrupt collapse over roughly one sampling interval
→ stable persistent corrupt state
```

The profiler's `PROGRESSIVE_TRANSITION` label should not be interpreted as a long fade.

---

# 12. Pause / Inventory Reopen Result

Critical operator observation:

> The exposed top/background turned pink while inventory remained open.

Then:

> After the second close, pink appeared immediately.

Therefore:
- corruption can develop under inventory;
- inventory does not prevent it;
- second close may merely expose already-corrupted world;
- simple scaled `WaitForSeconds` / scaled `deltaTime` countdown theories are strongly weakened.

---

# 13. Dead / Demoted Paths

Do not reopen without genuinely new independent evidence.

## DOM/CSS overlay
DEAD.

## WebGL context loss
DEAD for observed reproductions.

## Arena watchdog
Not causal for coral. Freeze arena work until Task 1 is fixed.

## Tween Tool direct fullscreen owner
DEAD by geometry/scope.

## Post-pink `Tween Tool` Cancel
Did not clear pink; not useful as current lead.

## ToolHudIcon / RadialHudIcon
Too small.

## InventoryCursor backGlow
Too small/pane-bound.

## PassColour / Ghost / Burst
Transient/narrow.

## Shared material alias
Refuted for relevant paths.

## Shader.SetGlobalColor route
No relevant path found.

## Broad static coral + fullscreen search
Previously yielded no convincing owner. Do not restart broad small-UI census.

## BrightnessEffect fade
Scaled; wrong effect class; dead as lead.

## Bloom FadeValues
Scaled/grade-only/no red path; dead.

## CameraFade
Scaled and black-only; dead.

## StatusVignette
Wrong shape/gating; weak.

---

# 14. ScreenFlash / SimpleFadeOut — Resolved and Demoted

Serialized CameraController `screenFlash` resolved to a fullscreen `Screen Flash` object.

Important serialized values:

```text
fadeDuration=1.0
waitForCall=0
resetOnEnable=0
isRealtime=0
```

Its authored flash colors do not match `#ec837a`.

Because it auto-fades/deactivates and the observed coral state remains stable for many seconds, it is strongly disproven as the persistent holder.

Do not return to ScreenFlash as the primary owner unless genuinely new serialized reachability/state evidence appears.

---

# 15. Current Highest-Value Unresolved Candidate

Serialized Hud Canvas / crest FSM:

```text
MonoBehaviour 9056051900054135289
GameObject: Hud Canvas

Crest Get Antic
→ Crest Change Flash
→ Crest Change End
```

`Crest Change Flash` includes actions related to:

- FindNamedChild
- ActivateGameObject
- SetSpriteRenderer
- EaseSpriteColor
- DoCameraShake
- ScreenFlash

Known child sprite names include:

```text
white_light
black_solid
```

The remaining candidate is `EaseSpriteColor`, but it is **NOT proven**.

---

# 16. Exact Current Investigation Task

Run:

```text
/silksong-continue
```

The lead should resolve every relevant `EaseSpriteColor` action in:

```text
MonoBehaviour 9056051900054135289
Hud Canvas
Crest Get Antic
Crest Change Flash
Crest Change End
```

For each action resolve:

## Target
- PPtr / FSM variable
- GameObject
- hierarchy path
- SpriteRenderer
- sprite/bounds
- transform scale
- sorting layer/order
- Unity layer
- camera relationship

## Color
- fromValue
- toValue
- alpha
- direct vs variable
- resolve backing variable values
- compare to `#ec837a`
- tolerance ±12 per RGB channel

## Timing
- delay
- duration
- easing
- realtime/unscaled behavior
- whether it can advance while inventory is open
- persistence of final value
- reset/disable path

## Reachability
- incoming state/event
- outgoing transition
- actual trigger
- red/attack tool?
- any tool?
- crest change only?
- inventory open/close?

Do not infer from names.

---

# 17. EaseSpriteColor Promotion Criteria

Promote only if ALL are true:

A. target geometry/layer matches the observed corrupt world region  
B. exact coral or verified coral source exists  
C. timing can match observed behavior  
D. state can persist indefinitely  
E. red/attack-tool reachability exists

If any criterion fails:

```text
EaseSpriteColor = DEAD
```

and continue in the same read-only session.

Do not return a new planning loop.

---

# 18. If EaseSpriteColor Dies

Immediately scan serialized/FSM triggers for the surviving render-state class:

- CameraRenderScaled
- CameraRenderScaledApply
- AddForceFullResolution
- RemoveForceFullResolution
- ForceCameraAspect
- targetTexture
- RenderTexture lifecycle
- camera enable/disable
- postprocess enable/disable
- resolution/scaler transitions

For each matching action/state resolve:
- GameObject
- hierarchy
- FSM
- state
- method/action
- delay
- realtime/unscaled behavior
- incoming event
- outgoing transition
- red/inventory reachability
- whether it can run while inventory is open

The lead must return one concrete candidate, not another generic search plan.

---

# 19. Next Write Must Be Causal

The next useful implementation is:

```text
temporarily suppress/reset exactly ONE named offending object/action/state
→ reproduce red-tool sequence
→ observe whether coral disappears
```

If coral persists unchanged:
- candidate dies;
- remove the temporary suppression;
- return to lead.

If coral is absent in two clean reproductions and controls remain correct:
- causal ownership is confirmed;
- then implement the smallest permanent fix.

Do not stack multiple speculative changes.

---

# 20. Permanent Fix Standard

Preferred fixes:
- reset one bad FSM state
- block one erroneous transition
- restore one broken RenderTexture/reference
- clear one stale render state
- reset one offending object at the correct lifecycle point

Avoid:
- color-detection hacks
- periodic polling
- CSS masking
- global camera reloads
- generic watchdogs if a direct lifecycle fix exists
- broad scene/bundle rewrites

---

# 21. How to Use the Workflow

## Normal investigation

Restart OpenCode in:

```text
D:\silksong\silksong-game-quarter
```

Then run:

```text
/silksong-continue
```

Let `silksong-lead` investigate.

It may use:
- forensics
- render
- reviewer

Do not manually switch to builder unless the lead returns an A–E passing candidate and a bounded causal-test contract.

## Causal test

Manually switch to `silksong-builder`, or use:

```text
/silksong-causal-test <approved contract>
```

Only run the approved one-candidate test.

## Verification

After builder work:

```text
/silksong-verify
```

Do not let the builder self-certify the fix.

## Permanent fix

Only after verifier confirms causal ownership.

Then use builder again for the smallest permanent fix, followed by verifier again.

---

# 22. First Session After Workflow Installation

Because live permissions were not yet proven when setup finished:

1. restart OpenCode;
2. smoke-test the live permission boundaries;
3. if they pass, run `/silksong-continue`;
4. if they fail, repair workflow permissions first.

Do not start game-code investigation before permission behavior is trusted.

---

# 23. Recovery Prompt

If OpenCode loses context:

```text
Read HANDOFF.md and AGENTS.md completely.

Verify branch/HEAD/status/diff.
Remain read-only.

Current Task 1:
resolve serialized EaseSpriteColor A-E for MB 9056051900054135289.
If any criterion fails, mark it DEAD and continue immediately into serialized CameraRenderScaled / RT / scaler FSM triggers.

Use max two independent investigators + one adversarial reviewer.
UNKNOWN does not pass promotion.
Do not invoke builder.
Do not build another generic profiler.
Do not work on arena, widow, or global root cause.

Return one concrete causal candidate and one bounded suppression/reset experiment.
```

---

# 24. Returning to ChatGPT

When bringing progress back to ChatGPT, paste only:

1. the lead's latest synthesis;
2. exact candidate chain;
3. A–E gate;
4. causal-test contract or result;
5. exact files changed;
6. test/runtime verification.

Do not paste the entire old conversation.

Say:

```text
Continue from HANDOFF.md. Task 1 only.
Act as orchestrator and drive toward causal confirmation + permanent fix.
```

---

# 25. Bottom Line

The project is no longer in broad discovery.

Current path:

```text
resolve EaseSpriteColor completely
        ↓
passes A-E?
   /           \
 NO             YES
 ↓               ↓
RT/scaler      one causal
serialized     suppression
scan           test
                 ↓
           independent verify
                 ↓
           permanent fix
```

The workflow exists to enforce this path and prevent another cycle of broad diagnostics.
