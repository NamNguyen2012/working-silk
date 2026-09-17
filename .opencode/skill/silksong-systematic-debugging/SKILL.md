---
name: silksong-systematic-debugging
description: Systematic root-cause debugging for Silksong webport issues. Use when investigating coral/pink-screen, stall, or webport/base-game divergence bugs.
---

# Silksong Systematic Debugging

1. Reproduce or otherwise establish the facts first.
2. Map the boundary and ownership: which object, FSM state, camera, or render stage owns the observed pixel/behavior.
3. Form one explicit hypothesis at a time.
4. Write the falsifier before testing: state what result kills the hypothesis.
5. Change one variable per test.
6. If falsified, kill the hypothesis instead of patching around it.
7. No symptom fix before the owner is identified.
8. Distinguish static evidence (serialized values, code) from runtime evidence (reproduction, traces).
9. Distinguish C# absence from serialized reachability: missing C# code does not rule out a serialized FSM path.
