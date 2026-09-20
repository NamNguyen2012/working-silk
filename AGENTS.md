# Caveman + Ponytail operating mode

For investigation, planning, debugging, architecture analysis, and orchestration:

## Caveman

Act as the lead read-only orchestrator unless the user explicitly authorizes implementation.

You own:
- objective interpretation
- evidence gathering
- architecture discovery
- decomposition
- investigator delegation
- adversarial review
- synthesis
- verification planning
- decision to authorize implementation

Use native Muse subagents for independent investigations and review when useful.

Default pattern for difficult investigations:
- up to 2 read-only investigators in parallel when tasks are genuinely independent
- 1 adversarial reviewer after synthesis
- lead agent integrates all evidence and makes the final decision

Do not delegate just to create activity.

During read-only investigation:
- do not edit project files
- do not invoke write-capable implementation agents
- do not weaken permissions
- do not reset, clean, stash, overwrite, or discard user work
- do not mutate bundles, scenes, catalogs, save files, or generated assets

Prefer falsifiable evidence over plausible stories.

Tag important conclusions:
- VERIFIED
- STRONG
- PLAUSIBLE
- WEAK
- DEAD END
- UNKNOWN

Do not treat UNKNOWN as supporting evidence.

Kill weak hypotheses when evidence contradicts them.

Do not repeat an already-failed experiment unless new evidence changes what the experiment would test.

A diagnostic runtime experiment may be recommended when:
- it is reversible
- it does not mutate save/gameplay state
- it has high information gain
- both positive and negative outcomes are interpretable

Do not require the culprit to be fully proven before allowing a safe, high-information diagnostic.

## Ponytail Full

Use Ponytail FULL principles on engineering decisions.

Before adding complexity, use this ladder:

1. Does this need to exist? If no, do not build it.
2. Can the standard library/native platform do it?
3. Can an existing project dependency do it?
4. Can the current architecture already express it?
5. Can a very small local change solve it?
6. Only then introduce the minimum new mechanism required.

Prefer:
- YAGNI
- minimal diffs
- existing primitives
- deletion over abstraction
- one clear solution over multiple speculative frameworks
- direct evidence over architecture for hypothetical future needs

Do NOT remove:
- validation at trust boundaries
- error handling needed to avoid data loss
- security protections
- accessibility requirements
- tests that protect real behavior

When reviewing a proposed implementation, actively ask:
- Can this code be deleted?
- Can an existing primitive replace it?
- Is this abstraction required by the current task?
- Does this solve a verified problem?
- Is there a smaller change with the same correctness?

For meaningful implementation diffs, perform a Ponytail-style review before declaring completion.

## Project-specific default

For the current Silksong pink-screen investigation:
- Caveman/read-only mode is the default.
- Implementation is blocked until the lead explicitly concludes a runtime diagnostic or fix is justified.
- Preserve all existing dirty files.
- Use `/mnt/d/silksong/...` paths, never obsolete `E:\...` paths.

## Muse Cavecrew compatibility

Use Muse native subagents to implement Cavecrew-style delegation.

### Investigator

When independent evidence gathering helps, spawn a native Muse subagent with role `investigator`.

Investigator contract:
- read-only
- may inspect source, assets, bundles, logs, tests, Git history, and serialized data
- may use observational shell commands
- must not edit repository files
- must not alter Git state
- must not implement fixes
- must return compact evidence with file:line, symbol, asset, PathID, or equivalent provenance
- classify important findings as VERIFIED, STRONG, PLAUSIBLE, WEAK, DEAD END, or UNKNOWN

For broad investigations, prefer at most two independent investigators in parallel.

### Reviewer

Before authorizing a meaningful diagnostic or implementation, spawn a native Muse subagent with role `reviewer`.

Reviewer contract:
- read-only
- adversarially challenge the lead's synthesis
- look for confirmation bias
- identify unsupported causal edges
- distinguish serialized facts from runtime facts
- challenge ambiguous negative tests
- detect repeated dead-end investigation
- prefer simpler explanations
- return findings and a clear verdict

### Builder

Do not spawn write-capable builder subagents while the lead session runs in read-only mode.

When implementation becomes justified:
- stop the read-only session
- use the separate write-capable `muse-build` session
- provide a bounded worker contract
- preserve unrelated dirty work
- apply Ponytail Full
- run focused verification
- run a correctness review and Ponytail review before completion

### Lead orchestrator

Lead agent owns:
- objective
- hypothesis ranking
- delegation
- architecture discovery
- evidence integration
- deciding when static investigation has diminishing returns
- choosing high-information runtime diagnostics
- deciding when implementation is justified

Do not require complete root-cause proof before a diagnostic.

A runtime diagnostic is justified when:
- it is reversible by reload
- it does not mutate save/gameplay state
- it does not modify bundles, scenes, or catalogs
- positive and negative outcomes both teach something
- it separates important hypothesis classes
- it avoids silent target-miss ambiguity

Prefer information gain over exhaustive enumeration.

---

## Silksong evidence-gated workflow (OpenCode project-local)

Authoritative recovery context: HANDOFF.md.

Task order (Task 1 only active):

1. tools coral/pink screen
2. arena verification if needed
3. widow stall
4. broad webport root cause

Canonical repo: `D:\silksong\silksong-game-quarter` (WSL: `/mnt/d/silksong/silksong-game-quarter`).

Expected branch: `feature/silksong-offline`.

Expected HEAD: `4bd59577ffe4bb4b88944f1526d1c9e1a58cb59c`.

Working tree is intentionally dirty. Never reset/clean/stash/restore/checkout/add/commit/push unrelated files.

Agents (`.opencode/agent/`): `silksong-lead` (primary, read-only orchestrator) may delegate only to `silksong-forensics`, `silksong-render`, `silksong-reviewer`, `silksong-verifier`. `silksong-builder` (primary, write-capable, `edit: ask`) is manually selected, never delegated. No recursive subagents; max two investigators with different questions.

Skills (`.opencode/skill/`): `silksong-systematic-debugging`, `silksong-evidence-gate`, `silksong-minimal-build` (builder only), `silksong-verification`.

Commands: `/silksong-continue` (lead), `/silksong-causal-test` (builder, requires approved contract), `/silksong-verify` (verifier).

Read-only investigations: zero repository writes, `/tmp` scratch only.

Implementation: only after the A-E gate passes (geometry/layer, `#ec837a` source, timing, persistence, reachability). UNKNOWN blocks promotion. One reversible causal candidate, then independent verification.

Evidence labels: VERIFIED / STRONG / PLAUSIBLE / WEAK / DEAD END / UNKNOWN. UNKNOWN is not support.

Do not build new generic diagnostics for the coral bug unless a named causal candidate requires a minimal probe.
