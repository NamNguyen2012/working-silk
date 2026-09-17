---
name: silksong-verification
description: Verification-before-completion rules for Silksong fixes. Use when verifying a causal test or permanent fix before claiming success.
---

# Silksong Verification

- No completion claim without fresh evidence.
- Run the exact reproduction, twice for causal tests.
- Run the named automated tests plus the watchdog regression subset.
- Run `git diff --check`.
- Inspect the full status delta: exact files changed, no unauthorized files.
- Verify the actual changed behavior, plus negative controls staying normal.
- Distinguish "test command exited zero" from "the correct configuration/fix was actually exercised."
- Ownership is CONFIRMED only after independent verification, never on builder claims alone.
