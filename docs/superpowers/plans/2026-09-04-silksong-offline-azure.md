# Silksong Offline Azure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fully download the game before Unity starts, support offline reload/play, and deploy a separate F1/Blob Silksong site.

**Architecture:** A content-derived manifest describes an allowlisted release. A page downloads validated assets sequentially into versioned Cache Storage; a same-origin worker serves pinned releases and video ranges. A staging builder keeps cloud URLs out of portable source and produces a lean Azure shell.

**Tech Stack:** Browser Service Worker/Cache/Streams APIs; Node 24 built-in test runner and filesystem/crypto APIs; existing Python static gate; Azure CLI.

**Spec:** `docs/superpowers/specs/2026-09-04-silksong-offline-azure-design.md`

## Global Constraints

- The first visit downloads the entire playable build before starting Unity.
- `local.html`, the local launcher, game saves, existing source modifications, HK, and the proxy are outside the change scope and must be preserved.
- The working source retains relative asset URLs for other hosts.
- It must not buffer the complete game in JavaScript memory.
- A saved completion flag alone is insufficient.
- Do not activate a new worker over a running game or delete that game's release.
- Do not print credentials, enable basic publishing authentication, reset publishing passwords, add paid tiers, or alter the shared App Service plan to work around deployment failures.
- Write tests first, observe failure, implement, run focused tests, then full tests. No dependency installation is required for unit tests.
- Never commit pre-existing source edits wholesale. New task files may be committed; surgical edits to previously dirty files stay uncommitted with a before-task snapshot for review.

## Files and interfaces

- `offline-core.js`: browser/CommonJS-compatible validation, download, cache validation, and range functions.
- `offline.js`: loading UI, storage estimate/persistence, retry, worker control, Unity-start promise.
- `sw.js`: manifest-limited requests, canonical navigation, client release pinning, offline response/ranges.
- `scripts/prepare-offline.mjs`: manifest generation and allowlisted local/Azure staging.
- `scripts/deploy-azure.ps1`: fail-fast preflight and lean deployment; no automatic privilege or paid-tier changes.
- `tests/offline-core.test.cjs`, `tests/prepare-offline.test.mjs`, `tests/offline-browser.mjs`: real behavioral tests.
- `index.html`: defer game/helper startup until offline readiness; existing game settings preserved.
- `TemplateData/style.css`, `save-ui.js`: local decorative fallbacks only where required.
- `docs/OFFLINE.md`: local preparation/testing, browser limitations, deployment commands/status.

Manifest contract:

```js
// URLs are relative to the page directory or explicit HTTPS Blob URLs.
const manifest = {
  schema: 1,
  version: 'content-derived-hex',
  totalBytes: 4,
  entries: [{path: 'Build/example.bundle', url: 'Build/example.bundle', bytes: 4,
             sha256: 'hex-digest', mime: 'application/octet-stream'}]
};
// Runtime core exports globalThis.SSOfflineCore and module.exports when present.
// cacheAssets({cache, entries, baseURL, fetcher, onProgress}) -> Promise<void>
// verifyCache({cache, entries, baseURL}) -> Promise<{missing: Array, completedBytes: number}>
// rangeResponse(response, rangeHeader) -> Promise<Response>
// validateManifest(manifest, baseURL) -> manifest or throw
// UI exports window.ssOfflineReady -> Promise<manifest>; resolves only after
// verified cache completion AND a worker pin acknowledgment for this client.
```

### Task 1: Testable offline cache core

**Files:** Create `offline-core.js`, `tests/offline-core.test.cjs`.

**Interfaces:** Produces the core functions above. Consumes Cache API-compatible objects, real Request/Response/Streams, and the manifest entry shape. Tests can use a small in-memory Cache API adapter because Node lacks browser Cache Storage; responses/streams must be real.

- [ ] Add failing behavioral tests: interrupted download retains completed files; wrong size/type/HTTP status is rejected; retries skip complete entries; readiness rejects a missing entry; query secrets/traversal/unapproved schemes are rejected; video ranges return 206 or 416 correctly.

```js
const result = await rangeResponse(new Response('abcdef'), 'bytes=2-4');
assert.equal(result.status, 206);
assert.equal(result.headers.get('Content-Range'), 'bytes 2-4/6');
assert.equal(await result.text(), 'cde');
```

- [ ] Run `node --test tests/offline-core.test.cjs`; record expected failures before implementation.
- [ ] Implement sequential streaming downloads using a counting TransformStream feeding cache.put. Reject non-200, unreadable, redirected, HTML-for-binary, or incorrect-length responses; await completion before marking an entry verified. Do not rely only on untrusted Content-Length. Preserve response MIME and necessary headers, not Set-Cookie. Progress callbacks use `{completedBytes,totalBytes,path}`. Verify saved byte-size metadata and real cache entries on retries. Do not claim cryptographic verification unless it is actually performed.
- [ ] Implement single-range and suffix-range handling against a cached response Blob; reject multipart/malformed/unsatisfiable ranges. No ranges for arbitrary unrelated responses.
- [ ] Run the focused tests and commit only these new files. Report red/green evidence and limitations.

### Task 2: Integrate browser startup, worker, and reproducible staging

**Files:** Create `offline.js`, `sw.js`, `scripts/prepare-offline.mjs`, `tests/prepare-offline.test.mjs`, `tests/offline-browser.mjs`; modify only relevant portions of `index.html`, `save-ui.js`, and `TemplateData/style.css`.

**Interfaces:** Consumes Task 1 functions and manifest contract. Produces `offline-manifest.json` plus staged shell/assets and `window.ssOfflineReady`. CLI: `node scripts/prepare-offline.mjs --out <new-directory> [--asset-base <https-url-ending-in-StreamingAssets/>] [--source <fixture-or-project-root>]`. Export `prepareOffline({source,out,assetBase})` for tests, returning `{manifest,shellDir,assetsDir}`. Refuse unsafe/existing nonempty output targets; never erase input folders.

- [ ] Write failing tests exercising staging with small real fixture files. Verify backups/server source/secrets never enter the manifest; cloud URLs appear only in staged output; relative source remains unchanged; content changes alter the version; unsafe paths fail; all shell paths use forward slashes.

```js
const built = await prepareOffline({source: fixture, out: freshDirectory});
assert.equal(built.manifest.entries.some(e => e.path.endsWith('.orig')), false);
assert.equal(built.manifest.totalBytes,
  built.manifest.entries.reduce((total, entry) => total + entry.bytes, 0));
```

- [ ] Observe failures with `node --test tests/prepare-offline.test.mjs`, then implement the builder. Whitelist needed shell files and all real StreamingAssets runtime extensions, excluding `.orig`/`.pre_extrasafe`. Hash files incrementally. Keep Build on shell; stage StreamingAssets under assets. Emit full manifest and deterministic version. Default local staging includes relative runtime paths for a complete portable site.
- [ ] Write browser integration tests before startup code, using tiny fixture assets and real Chromium where available. Test actual page events, not source-string patterns. Include first-launch delay, interrupted retry, no-store fetches from cache, offline navigation, 206 video ranges, secret-query bypass, and incomplete-cache repair. Use dummy credentials only.
- [ ] Implement worker registration and startup promise. Wait for control, select live manifest with an offline fallback to the complete cached release, estimate missing bytes, request persistent storage, and allow retry. Request-cache `reload` may identify coordinator downloads that bypass old cache entries. Only launch Unity after verification and worker acknowledgment.
- [ ] Implement worker client-release pinning that survives worker termination (persist mappings in a dedicated metadata cache). Keep old clients pinned, avoid skipWaiting on updates, and never mix catalog/bundle releases. Network-first navigation must not override an explicit auth denial with cached HTML; network failure can use the complete cached canonical page. Never cache token URLs or unlock requests. Bypass local.html clients and unlisted URLs. Persist manifest information required for offline restart. Cache maintenance must not delete active releases or save databases; retaining old releases with a documented storage cost is safer than unsafe eager deletion.
- [ ] Preserve portable URLs and defer helper scripts whose fetches could race readiness. Remove the external font import and missing decorative image dependencies with local CSS fallbacks, preserving layout.
- [ ] Run unit tests and browser fixture tests. Stage the real build and verify every manifest URL exists, total bytes and shell size are plausible, and backups are absent. Test real offline load/gameplay as far as browser capabilities allow, explicitly recording untested cutscenes/areas.
- [ ] Commit only newly created task files. Leave pre-existing dirty source files' narrow modifications uncommitted and report them.

### Task 3: Azure packaging, verification, and operational handoff

**Files:** Create `scripts/deploy-azure.ps1`, `docs/OFFLINE.md`; narrowly update `gate_server.py` only if static MIME/worker headers need repair, preserving auth behavior.

**Interfaces:** Consumes Task 2's shell/assets staging and manifest. Produces an allowlisted ZIP with forward-slash paths and a new Silksong app URL after successful authorized deployment.

- [ ] Test packaging against tiny staging data before implementing deployment helpers: archive entries must match shell allowlist; no StreamingAssets bulk, auth secrets, source directories, or absolute paths; existing source stays intact.
- [ ] Implement a fail-fast deploy helper with preflight mode. Validate exact subscription, F1 plan and app ownership, separate container, HTTPS asset base, ZIP size, and existing CORS rules. Build via Task 2; no broad zip globs. Entra CLI authentication only, no account keys or publishing passwords. Stop on MFA, RBAC, quota, conflicts, or paid-tier requirements; do not compensate by weakening security.
- [ ] Recheck current Azure storage/transfer prices and F1 restrictions from official docs. No Front Door/CDN provisioned. Preserve other sites and all existing Blob CORS rules.
- [ ] Create only the new app/container if preflight and authorization permit, upload immutable versioned assets with correct MIME/raw Unity compression headers, add exact-origin CORS, deploy shell, and verify via small HTTP requests. Treat cloud steps as blocked if interactive MFA is still needed; finish all local implementation/testing first.
- [ ] Document exact prepare/test/deploy commands, offline/storage limitations, cookie/offline-copy limitations, test evidence, and any cloud blocker. Do not claim a website is live based on creation alone.
- [ ] Final scoped code review, fix actionable findings with regression tests, run complete suite, then report what is implemented, what was verified, and the actual deployment state.
