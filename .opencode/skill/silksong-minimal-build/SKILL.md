---
name: silksong-minimal-build
description: Minimal-implementation discipline for Silksong causal tests and permanent fixes. Use ONLY in builder sessions, never to constrain forensic investigation.
---

# Silksong Minimal Build

Builder-only. Investigators optimize for evidence completeness, not code minimalism.

```text
Does this change need to exist?
Can an existing hook do it?
Can one conditional/reset solve it?
No new framework.
No new dependency.
No unrelated cleanup.
Minimum change that proves/disproves the candidate.
```

Causal probe must be reversible. Permanent fix must target the owner/lifecycle transition directly: no color-detector workaround, no periodic watchdog if avoidable, no polling loop, no CSS hide, no generic camera reload, no broad asset rewrite.
