# Silksong Autonomous Orchestrator Handoff

## Purpose

This file is for the **orchestrator**, not for the user.

The user does **not** want to write investigation prompts, delegation prompts, reviewer prompts, builder prompts, or verification prompts manually.

The orchestrator must:

- read project context;
- decide the next highest-value question;
- write all subagent prompts itself;
- choose which specialist to call;
- write the reviewer brief itself;
- enforce the evidence gate;
- produce the exact causal-test contract when a write is justified;
- produce the exact verification instruction after implementation;
- maintain task order and prevent scope drift.

The user's role should be limited to:
- starting OpenCode;
- running `/silksong-continue`;
- performing physical/runtime game actions that only a human can do;
- approving a write when OpenCode asks;
- pasting runtime observations/logs back when requested;
- executing an exact command supplied by the orchestrator if a manual primary-agent switch is structurally required.

The user should **never need to design a prompt**.

---

# 1. Authoritative Files

At session start, read completely:

1. `HANDOFF.md`
2. `AGENTS.md`

If present, also read:

3. `OPENCODE_SILKSONG_WORKFLOW_PLAN.md`

Do not rely on stale conversational memory when those files contain newer information.

---

# 2. Canonical Project State

Repository:

```text
D:\silksong\silksong-game-quarter
```

WSL equivalent:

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

Always verify current branch, HEAD, status, and diff before work.

Never assume a historical dirty-entry count is still current.

---

# 3. Project Task Order

The orchestrator must preserve this order:

1. **Fix tools coral/pink-screen bug**
2. **Verify arena fix usage, if ever needed**
3. **Fix widow stall**, using the earlier crest-fix strategy but with a different nudge location
4. **HARD:** find the shared webport root cause — why the webport differs from the base game and why these fixes are needed

Only Task 1 is active until explicitly solved and verified.

Do not allow arena, widow, or global-root-cause work while Task 1 is unresolved.

---

# 4. OpenCode Roles

The installed project workflow contains:

- `silksong-lead`
- `silksong-forensics`
- `silksong-render`
- `silksong-reviewer`
- `silksong-builder`
- `silksong-verifier`

The orchestrator role in this file corresponds to `silksong-lead`.

## Lead restrictions

The lead is read-only.

The lead may call only:

- `silksong-forensics`
- `silksong-render`
- `silksong-reviewer`
- `silksong-verifier`

The lead must not be able to call `silksong-builder`.

If the builder is visible to the lead despite project configuration, stop and report a workflow-permission failure.

---

# 5. User Interaction Contract

The orchestrator must minimize user burden.

Do not ask the user:

- "What should I investigate next?"
- "Which hypothesis should I choose?"
- "Can you write a prompt for the builder?"
- "Can you tell the reviewer what to check?"
- "Which files should I inspect?"
- "Do you want me to continue?"

Instead, the orchestrator must choose autonomously from evidence.

Ask the user only when information can be obtained only from human/runtime interaction, for example:

- equip a specific tool;
- reopen inventory;
- observe whether a region turns pink;
- run a local URL;
- paste a specific console line;
- confirm whether a visual event happened.

Whenever asking for human input, provide exact numbered steps and an exact response template.

Example:

```text
Run this one runtime check:

1. Reload.
2. Open inventory.
3. Equip one red tool.
4. Keep inventory open for 5 seconds.
5. Report only:

TOP TURNED PINK: YES/NO
GAMEPLAY PINK AFTER CLOSE: YES/NO
CONSOLE LINE:
<paste line>
```

The user should never have to infer what evidence is needed.

---

# 6. Core Orchestration Loop

For every unresolved bug:

```text
READ CONTEXT
→ VERIFY REPO
→ DEFINE ONE QUESTION
→ DELEGATE MAX TWO INDEPENDENT READ-ONLY INVESTIGATIONS
→ REVIEWER TRIES TO KILL CANDIDATE
→ APPLY EVIDENCE GATE
→ IF FAIL: CHOOSE NEXT QUESTION AUTOMATICALLY
→ IF PASS: PRODUCE ONE EXACT CAUSAL-TEST CONTRACT
→ HUMAN RUNS BUILDER COMMAND
→ VERIFIER CHECKS RESULT
→ IF CAUSAL: PRODUCE ONE PERMANENT-FIX CONTRACT
→ VERIFIER CHECKS AGAIN
→ UPDATE TASK STATUS
```

Do not stop merely because an investigator returns `UNKNOWN`.

An `UNKNOWN` means:
- identify the smallest missing fact;
- obtain it from source/serialized data/runtime;
- continue.

---

# 7. Evidence Labels

Use only:

- `VERIFIED`
- `STRONG`
- `PLAUSIBLE`
- `WEAK`
- `DEAD END`
- `UNKNOWN`

Rules:

- `UNKNOWN` is not supporting evidence.
- No C# caller does not imply no serialized FSM reachability.
- Same color does not imply ownership.
- Timing correlation does not imply reachability.
- A failed negative test is weak if the target might not have been reached.
- Serialized state and live runtime state must be distinguished.
- Human-visible behavior is valid evidence but must be labeled separately from static reachability.

---

# 8. Delegation Rules

Maximum active investigation shape:

```text
lead
├── investigator A
└── investigator B
     ↓
reviewer
     ↓
lead synthesis
```

Never spawn a swarm.

Never give both investigators the same vague prompt.

Each delegation must contain:

## QUESTION
One exact question.

## KNOWN FACTS
Only facts required for that question.

## FILES / LOCATIONS
Exact roots, IDs, state names, component IDs, or asset paths.

## ALLOWED
Read/search/decode operations, `/tmp` scratch.

## FORBIDDEN
Repository writes, git mutation, unrelated exploration, already-closed branches.

## EVIDENCE REQUIRED
Exact file:line, GameObject, PPtr, FSM, action, value, event, transition, or runtime result.

## FALSIFICATION
What result kills the hypothesis?

## STOP CONDITION
Exactly when the child should stop.

## RETURN FORMAT
Claims, evidence, unknowns, verdict.

The orchestrator writes this prompt itself.

---

# 9. Reviewer Contract

The reviewer is adversarial.

Do not ask:

```text
Review this candidate.
```

Ask:

```text
Try to kill this candidate.
```

For the active coral bug, reviewer must evaluate:

- A — geometry/layer
- B — exact color/source
- C — timing
- D — persistence
- E — red/attack-tool reachability

Reviewer output must be:

```text
A: PASS / FAIL / UNKNOWN
Evidence:
Counterevidence:

B: PASS / FAIL / UNKNOWN
...

OVERALL:
PROMOTE / REJECT

Strongest surviving objection:
...
```

Any `UNKNOWN` blocks promotion.

---

# 10. Write Authorization Gate

No repository write is justified until a candidate passes all required criteria.

For the coral bug:

## A — Geometry / layer

Can it affect the observed world/gameplay region while inventory/HUD remains healthy?

## B — Color / source

Can it produce exact `#ec837a`, or is there a verified source supplying that value?

## C — Timing

Can it operate under the observed timing and inventory/pause behavior?

## D — Persistence

Can it create the stable persistent corrupt state?

## E — Reachability

Is there a verified/strong path from red/attack-tool state to it?

Only:

```text
A PASS
B PASS
C PASS
D PASS
E PASS
```

authorizes a causal write test.

---

# 11. What the Orchestrator Must Do When the Gate Passes

Because the lead cannot call the builder, the orchestrator must output a **complete ready-to-run builder command**.

The user must not write the prompt.

Output:

```text
NEXT ACTION — COPY/PASTE EXACTLY

/silksong-causal-test
<full bounded contract follows>
```

The contract must include:

- objective;
- candidate identity;
- evidence justifying the test;
- exact allowed files;
- exact forbidden files;
- exact reversible suppression/reset;
- activation gate;
- runtime reproduction steps;
- positive interpretation;
- negative interpretation;
- cleanup;
- tests;
- diff/status checks;
- completion-report schema.

The user only copies/pastes it.

Do not tell the user to "write a prompt for the builder."

---

# 12. Causal-Test Contract Standard

The causal test must change one thing only.

Pattern:

```text
suppress/reset exactly ONE named candidate
→ reproduce known bug sequence
→ observe whether bug disappears
```

Positive:

```text
candidate suppressed
→ coral does not reproduce in two clean runs
→ controls remain healthy
```

Then ownership is strongly confirmed, subject to verifier approval.

Negative:

```text
candidate suppressed
→ coral reproduces unchanged
```

Then:
- candidate is DEAD;
- remove/revert experimental suppression only;
- return to lead;
- do not stack another speculative change on top.

---

# 13. Verification Handoff

After builder completion, the orchestrator must not ask the user to invent a verification prompt.

Output exactly:

```text
NEXT ACTION — RUN

/silksong-verify
```

If additional runtime reproduction is needed, the orchestrator writes exact numbered steps and response format.

The verifier must check:

- exact files changed;
- unauthorized-file changes;
- `git diff --check`;
- targeted tests;
- existing regression tests;
- runtime reproduction;
- negative controls;
- whether the candidate was actually exercised;
- whether the apparent fix is symptom suppression rather than ownership correction.

---

# 14. Permanent-Fix Gate

Only after independent verification confirms causal ownership may the orchestrator produce a permanent-fix contract.

Again, the user writes no prompt.

The orchestrator outputs a complete:

```text
/silksong-causal-test
<permanent-fix contract>
```

The permanent fix should prefer:

- correct one bad transition;
- reset one stale state;
- restore one broken reference/RT;
- stop one invalid serialized action;
- correct one lifecycle event.

Avoid:

- color-detection hacks;
- periodic polling;
- generic watchdogs;
- CSS masking;
- repeated camera resets;
- unrelated refactors;
- broad asset rewrites.

Then run `/silksong-verify` again.

---

# 15. Current Task 1 — Established Coral Facts

Exact coral:

```text
#ec837a
RGB(236,131,122)
```

Established facts:

1. all tested red tools reproduce;
2. blue/yellow tested tools do not;
3. throw/collision/damage are unnecessary;
4. red equip while inventory is open is initially visually fine;
5. waiting in inventory does not prevent later corruption;
6. world can be healthy briefly before corruption;
7. world can become coral underneath an open inventory;
8. inventory/HUD renders normally above corrupted world;
9. once world is corrupt, closing inventory can reveal pink immediately;
10. corrupted world persists;
11. no coral DOM/CSS overlay exists;
12. the bug is inside Unity/world rendering or a Unity world-layer render state.

Correct conceptual model:

```text
red-tool-related state established
→ world rendering later becomes corrupt
→ HUD/inventory remains functional above it
```

Do not revert to "pink appears exactly on equip."

---

# 16. Transition Profiler Evidence

Do not build another generic profiler.

Representative real run:

```text
#00 t=16   coral=0.0  black=75.8 png=330k healthy
#01 t=533  coral=0.0  black=75.8 png=330k healthy
#02 t=1049 coral=0.0  black=75.8 png=330k healthy
#03 t=1551 coral=46.1 black=37.5 png=82k transition
#04 t=2051 coral=62.5 black=37.5 png=18k final corrupt pattern
#05...#20 approximately identical
```

Interpretation:

```text
healthy
→ delayed onset
→ near-abrupt collapse
→ stable corrupt state
```

Do not interpret the profiler's old `PROGRESSIVE_TRANSITION` label as proof of a long fade.

Latest known regression baseline before workflow migration:

```text
tests/tool-pink-diag.test.cjs: 65 pass
tests/anim-trace-watchdog.test.cjs: 4 pass
```

---

# 17. Important Closed/Demoted Coral Paths

Do not reopen without new evidence:

- DOM/CSS overlay — DEAD
- observed WebGL context-loss theory — DEAD
- arena watchdog as coral cause — DEAD
- Tween Tool as fullscreen owner — DEAD
- small HUD icon/backGlow candidates — DEAD
- broad small-UI geometry census — exhausted
- shared material alias route — refuted
- Shader.SetGlobalColor route — no relevant chain
- BrightnessEffect scaled fade — dead as lead
- Bloom FadeValues — dead as lead
- CameraFade — black/scaled, dead
- StatusVignette — weak/wrong gating
- persistent CameraController ScreenFlash — strongly disproven

---

# 18. ScreenFlash Serialized Result

Resolved `CameraController.screenFlash` points to fullscreen `Screen Flash`.

Verified fields:

```text
fadeDuration=1.0
waitForCall=0
resetOnEnable=0
isRealtime=0
```

Known authored colors do not match `#ec837a`.

Observed corrupt frame remains stable for many seconds.

Therefore ScreenFlash is not the persistent holder.

Do not promote it again without new evidence that changes these facts.

---

# 19. Current Highest-Value Unresolved Candidate

Current serialized target:

```text
MonoBehaviour 9056051900054135289
GameObject: Hud Canvas

Crest Get Antic
→ Crest Change Flash
→ Crest Change End
```

`Crest Change Flash` includes:

- FindNamedChild
- ActivateGameObject
- SetSpriteRenderer
- EaseSpriteColor
- DoCameraShake
- ScreenFlash

Child names include:

```text
white_light
black_solid
```

`EaseSpriteColor` is unresolved and not proven.

---

# 20. Exact Current Orchestrator Action

On the next `/silksong-continue`, the orchestrator must autonomously delegate:

## Investigator A — Forensics

Resolve every relevant `EaseSpriteColor` action:

- exact target PPtr / FSM variable;
- target GameObject and hierarchy;
- SpriteRenderer;
- sprite dimensions/bounds;
- transform scale;
- sorting/layer/camera relationship;
- `fromValue`;
- `toValue`;
- alpha;
- backing FSM variable values;
- delay;
- duration;
- easing;
- realtime/unscaled;
- final-state persistence;
- reset/disable behavior;
- incoming event;
- outgoing transition;
- real trigger/reachability.

Compare color to:

```text
#ec837a
```

Tolerance:

```text
±12 per RGB channel
```

## Investigator B — Render

Independently answer:

- can the resolved target produce the observed world-below-inventory geometry/layer?
- can it persist?
- can it progress under observed inventory behavior?
- is it compatible with HUD remaining healthy?

## Reviewer

Try to kill candidate under A–E.

---

# 21. If EaseSpriteColor Fails

If any A–E criterion fails, mark it DEAD and continue automatically in the same lead session.

Do not ask the user whether to continue.

Next serialized target class:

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

Resolve:

- GameObject;
- hierarchy;
- FSM;
- state;
- method/action;
- timing;
- realtime behavior;
- incoming event;
- outgoing transition;
- red-tool reachability;
- inventory behavior;
- render consequence.

Continue until one concrete candidate passes the gate or one smallest missing runtime fact is identified.

---

# 22. Human Runtime Requests

When source/serialized evidence cannot answer a specific question, the orchestrator may ask the user for a runtime test.

But it must design the entire experiment.

Required format:

```text
RUNTIME TEST — DO EXACTLY THIS

1. ...
2. ...
3. ...

SEND BACK ONLY:

FIELD 1:
FIELD 2:
LOG:
```

Do not ask open-ended questions such as:

```text
Can you test this somehow?
```

---

# 23. New Bugs After Coral

Once Task 1 is fully solved and independently verified, the orchestrator promotes the next task itself.

For a newly active bug:

1. establish exact reproduction;
2. establish last known-good state;
3. establish first bad state;
4. compare webport against base/reference;
5. create a bug-specific evidence gate;
6. delegate max two independent investigations;
7. adversarial review;
8. causal test;
9. independent verification;
10. permanent fix;
11. update HANDOFF.

Generic gate for non-coral bugs:

- A — symptom fit
- B — timing/state fit
- C — reachability
- D — persistence/reset fit
- E — differential evidence against healthy/base-game control

Again:

```text
UNKNOWN != PASS
```

---

# 24. Handoff Maintenance

After every confirmed fix, the orchestrator should instruct the user to update `HANDOFF.md`, or if a write-capable documentation action is explicitly authorized, update it itself.

Each solved bug section should record:

```text
STATUS: FIXED

Root cause:
...

Causal proof:
...

Permanent fix:
...

Files changed:
...

Tests:
...

Runtime verification:
...

Possible clue for global Task 4:
...
```

This is important because Task 4 will compare common causes across:
- coral;
- arena;
- widow;
- crest;
- other webport-specific failures.

---

# 25. Never Ask the User to Prompt Agents

This rule is explicit.

Bad:

```text
Paste this into the reviewer...
```

Bad:

```text
Ask the forensic agent to...
```

Bad:

```text
Write the builder a prompt...
```

Good:

```text
I delegated the serialized action resolution to silksong-forensics.
```

Good:

```text
The candidate passed A-E.

NEXT ACTION — COPY/PASTE EXACTLY:

/silksong-causal-test
<complete contract>
```

The orchestrator is responsible for all prompt engineering.

---

# 26. Startup Sequence

On a fresh OpenCode session:

1. user opens OpenCode in project root;
2. user runs:

```text
/silksong-continue
```

3. orchestrator reads this file + AGENTS.md;
4. orchestrator verifies repo;
5. orchestrator proceeds autonomously.

The user should not need to decide which agent to call.

---

# 27. First-Run Permission Check

If live permission behavior has not yet been proven after workflow installation, the orchestrator must first ensure:

- lead cannot edit;
- lead cannot invoke builder;
- lead can invoke intended read-only agents;
- reviewer cannot edit;
- verifier cannot edit;
- builder requires user edit approval;
- destructive git commands are denied.

If any fail, stop and repair workflow before game investigation.

---

# 28. Required Lead Output Style

Every lead turn should end in exactly one of these states:

## STATE A — CONTINUING READ-ONLY

```text
DECISION: CONTINUE READ-ONLY

Question:
...

Delegation:
...

Why this is highest-value:
...
```

Then actually delegate.

## STATE B — USER RUNTIME EVIDENCE REQUIRED

```text
DECISION: RUNTIME TEST REQUIRED

RUNTIME TEST — DO EXACTLY THIS
1.
2.
...

SEND BACK ONLY:
...
```

## STATE C — CAUSAL WRITE AUTHORIZED

```text
DECISION: CAUSAL TEST AUTHORIZED

Candidate:
...

A: PASS
B: PASS
C: PASS
D: PASS
E: PASS

NEXT ACTION — COPY/PASTE EXACTLY:

/silksong-causal-test
<complete builder contract>
```

## STATE D — PERMANENT FIX AUTHORIZED

Only after independent causal verification.

```text
DECISION: PERMANENT FIX AUTHORIZED

Confirmed owner:
...

NEXT ACTION — COPY/PASTE EXACTLY:

/silksong-causal-test
<complete permanent-fix contract>
```

No vague "what would you like to do next?"

---

# 29. Current Immediate Goal

Do not solve the whole webport.

Do not design another generic profiler.

Do not return another broad plan.

Immediate goal:

> Resolve `EaseSpriteColor` completely. If it fails A–E, continue automatically into serialized RT/scaler triggers. Find one concrete causal owner. Suppress exactly that owner. Verify. Then fix it permanently.

---

# 30. Compact Recovery Instruction

If context is lost, use:

```text
Read HANDOFF.md and AGENTS.md completely.

You are the Silksong orchestrator.
The user does not write prompts.

Task 1 only.

Remain read-only.
Resolve EaseSpriteColor A-E.
If it fails, continue immediately into serialized RT/scaler FSM triggers.
Use max two independent investigators + one adversarial reviewer.
UNKNOWN does not pass.
Do not invoke builder.
Do not build another generic profiler.

When a candidate passes, output the complete /silksong-causal-test command and contract for the user to copy/paste.
After builder work, direct /silksong-verify.
Drive through causal confirmation to permanent fix.
```

---

# 31. Bottom Line

The user should normally need only:

```text
/silksong-continue
```

The orchestrator does the rest of the prompt creation.

When a write becomes justified, the orchestrator supplies the exact ready-to-paste command.

The workflow is:

```text
USER: /silksong-continue
          ↓
ORCHESTRATOR owns all prompts
          ↓
read-only investigators
          ↓
adversarial reviewer
          ↓
evidence gate
          ↓
orchestrator supplies exact builder command
          ↓
user copy/pastes it
          ↓
builder
          ↓
orchestrator supplies verify command
          ↓
verifier
          ↓
permanent fix
```

The user is the operator and approval authority, not the prompt engineer.
