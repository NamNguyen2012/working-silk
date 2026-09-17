---
name: silksong-evidence-gate
description: Evidence labels and A-E promotion gate for Silksong candidates. Use when judging whether a debugging candidate may proceed to a causal test.
---

# Silksong Evidence Gate

Evidence labels: VERIFIED / STRONG / PLAUSIBLE / WEAK / DEAD END / UNKNOWN.

UNKNOWN is not support. UNKNOWN fails promotion.

One candidate at a time. Required report schemas are defined by the investigating agents (forensics, render) and the reviewer.

Tools-coral A-E gate (all must PASS, any UNKNOWN blocks implementation):

```text
A. GEOMETRY/LAYER: can affect the observed world/gameplay area while HUD/inventory stays healthy.
B. COLOR/SOURCE: can produce #ec837a exactly or has a verified path to that value.
C. TIMING: can operate under the observed pause/inventory behavior.
D. PERSISTENCE: can produce the indefinitely stable corrupt state.
E. REACHABILITY: verified/strong path from red/attack-tool state to candidate.
```

A failed criterion marks the candidate DEAD unless new independent evidence reopens it. No builder before PROMOTE.
