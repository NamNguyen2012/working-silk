# Hybrid Free-Tier Split (F1 Shell + Blob/CDN) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep `*.azurewebsites.net` on F1 Free ($0) for TWO webports — Silksong (`C:\Users\hiept\silksong\silksong-game-quarter`) and Hollow Knight (`C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes`) — by hosting only the shell on App Service and offloading bulk assets to Azure Blob Storage + CDN (required, not optional), so the 1 GB filesystem quota and the 165 MB/day bandwidth quota are both satisfied. Without externalization both ports fail: SS is 2.6G/1.35G assets, HK is 3.0G/914M Build parts + 335M audio + 73M cutscenes.

**Architecture:** Per-game split. SS: `streamingAssetsUrl` overridden to absolute CDN/Blob origin; patched `Build/w-pt.loader.js` respects absolute URL. HK: `Build/hktruffled.data.part*` + `Build/hktruffled.wasm.part*` + `audio/*.ogg` + `cutscenes/*.mp4` are fetched via `fwp()`/`gp()`/`fetch("/audio/...")` in `index.html`/`asset-shim.js`/`cutscene-shim.js` — all fetch bases are made CDN-prefixable via a single `ASSET_BASE` const. Infra is one LRS Hot Storage Account (or per-game accounts) with public container, CORS for `*.azurewebsites.net`, and **CDN required** (Azure CDN Standard Microsoft or Cloudflare Free in front of Blob). Two deploy paths per game: `deploy-assets.sh` (Blob) and `deploy-shell.sh` (zip deploy to F1, excludes bulk assets). `local.html` / local `ss.py` path stays relative.

**Tech Stack:** Azure App Service (F1 Free, Linux), Azure Storage (Blob, Standard_LRS Hot), Azure CDN Standard Microsoft (required) or Cloudflare Free, `az` CLI + Bicep, Unity WebGL loaders (`Build/w-pt.loader.js` SS, `Build/hktruffled.loader.js` HK), `ss.py` local harness

**Spec:** This conversation — cheapest cost but must remain on `azurewebsites.net` domain, 1 daily user, hybrid required not optional because F1 1GB filesystem + 165MB/day egress both fail for either port. Also cover `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes`.

## Global Constraints

- MUST remain on `*.azurewebsites.net` (App Service) for the shell — no standalone static-host migration.
- F1 quotas (verified via Context7 azure-subscription-service-limits + web-sites-monitor): Filesystem 1 GB (deploy fails if exceeded), Bandwidth 165 MB/day (exceeding 403s the app until UTC reset), CPU 60 min/day, Memory 1024 MB, no Always On, no SLA, 10-30s cold start. Both quotas force externalization.
- CDN is REQUIRED for cost — Blob direct egress at ~27 GB/mo (30 days * 28-912 MB per cold load) is $2.35/mo (27*0.087). With CDN caching (first fetch per PoP ~0.9G, rest from edge) egress drops to ~$0.05-0.50/mo. Plan defaults `cdnEnabled=true`.
- JS helpers (`ss.py` header contract): `.unityweb` / `.part` files must be served with correct `Content-Type` and NO `Content-Encoding` — Unity JS decompresses itself.
- No em dashes in Azure resource names/descriptions — use hyphens.
- Prefer Bicep/IaC over imperative CLI for infra; verify Azure docs vs guessing.
- Do not modify `local.html` profiling behavior except to keep it as the local dev entry (relative `StreamingAssets`).

---

## File Structure — Multi-Game

```
# SS repo (C:\Users\hiept\silksong\silksong-game-quarter)
infra/
  main.bicep              # Storage + CDN (cdnEnabled default true)
  main.bicepparam         # env-specific params
scripts/
  deploy-assets.sh        # StreamingAssets/aa + VideoClip -> Blob
  deploy-shell.sh         # shell zip to F1 (excludes StreamingAssets)
index.html                # STREAMING_ASSETS_URL -> https://<cdn>/StreamingAssets
local.html                # UNCHANGED — relative StreamingAssets
Build/w-pt.loader.js      # PATCHED: respect absolute streamingAssetsUrl

# HK repo (C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes)
infra/
  main.bicep              # same module, separate storage account or container prefix hk/
scripts/
  deploy-assets.sh        # Build/*.part* + audio/ + cutscenes/ -> Blob
  deploy-shell.sh         # shell zip to F1 (excludes Build/*.part*, audio/, cutscenes/)
index.html                # ASSET_BASE -> https://<cdn>/  (prefixes fwp/gp/audio fetches)
Build/hktruffled.loader.js # unchanged (or ensure no relative streamingAssetsUrl overwrite)
asset-shim.js             # OGG fetch("/audio/...") prefixed via ASSET_BASE
cutscene-shim.js          # PATH_MAP uses ASSET_BASE prefix, not location.origin
```

**Responsibilities (per game):**
- `infra/main.bicep` — StorageV2 LRS Hot, public container, CORS for `*.azurewebsites.net`, **CDN required** (Standard Microsoft, `cdnEnabled=true` default). Bicep is shared; deploy once per game with different `storageAccountName` / `containerName` or reuse one account with `hk/` vs `ss/` prefixes.
- `scripts/deploy-assets.sh` — SS uploads `StreamingAssets/**`; HK uploads `Build/hktruffled.*.part*` + `audio/*.ogg` + `cutscenes/*.mp4`. Correct `Content-Type`, `Cache-Control: public, max-age=31536000, immutable` for hashed `.part`/`.bundle`/`.ogg`, `no-cache` for `catalog.bin/hash/settings.json` (SS) and `BuildMetadata.json` (HK if any).
- `scripts/deploy-shell.sh` — zips shell only: SS excludes `StreamingAssets/`; HK excludes `Build/*.part*`, `audio/`, `cutscenes/` (keeps `Build/*.loader.js` + `Build/*.framework.js` on F1 — ~0.5 MB).
- `index.html` — per-game const (`STREAMING_ASSETS_URL` for SS, `ASSET_BASE` for HK) at top; `${ASSET_BASE}Build/...`, `${ASSET_BASE}audio/...`, `${ASSET_BASE}cutscenes/...`.
- `Build/w-pt.loader.js` (SS) — one-line patch to honor absolute `streamingAssetsUrl`. HK loader needs no patch (no streamingAssetsUrl overwrite that fights us).

---

### Task 1: Measure & lock the split — BOTH games

**Files:**
- Create: `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md` (this file)
- Modify: none
- Test: `scripts/check-size.sh` per game (ephemeral)

**Interfaces:**
- Consumes: filesystem sizes for SS and HK
- Produces: documented shell/offload sizes and F1 quota headroom per game

- [ ] **Step 1: Write a failing check per game — shell must be < 900 MB AND estimate egress < 165 MB/day is impossible if bulk stays on F1**

```bash
#!/usr/bin/env bash
set -euo pipefail
# scripts/check-size.sh — run locally per game
GAME="${1:-.}"
SHELL_BYTES=$(du -sb "$GAME/Build" "$GAME/TemplateData" "$GAME/index.html" 2>/dev/null | awk '{s+=$1} END{print s}')
MAX=$((1073741824 - 104857600))
echo "shell bytes: $SHELL_BYTES / max $MAX"
test "$SHELL_BYTES" -lt "$MAX" && echo "PASS: shell fits F1 filesystem" || (echo "FAIL: shell too big"; exit 1)
echo "NOTE: F1 bandwidth 165MB/day — any game with >165MB per load MUST externalize bulk assets regardless of filesystem"
```

- [ ] **Step 2: Run the checks — both should PASS only after splits defined below**

Run:
```bash
bash scripts/check-size.sh "C:/Users/hiept/silksong/silksong-game-quarter"  # SS shell ~37MB PASS
bash scripts/check-size.sh "C:/Users/hiept/hkwebport/hollow-knight-example-build-with-cutscenes"  # HK shell with parts FAIL until split
```

- [ ] **Step 3: Record sizes (measured 2026-08-18)**

Run:
```bash
du -sh Build StreamingAssets StreamingAssets/aa StreamingAssets/VideoClip TemplateData 2>/dev/null  # SS
du -sh Build audio cutscenes StreamingAssets 2>/dev/null  # HK
```

Record:
- **SS:** `Build/` 35 MB, `StreamingAssets/aa/WebGL` 1.3 GB, `StreamingAssets/VideoClip` 54 MB, total 2.6G. Shell (no StreamingAssets) ~40-60 MB.
- **HK:** total 3.0G. `Build/` 914M (45×20M `hktruffled.data.part*` + 20M+9M wasm parts + 0.4M framework + 13K loader), `audio/` 335M (1995×~170K `.ogg`), `cutscenes/` 73M (15×`.mp4`), `StreamingAssets/` 2K (just BuildMetadata.json + txt). Shell if naively zipped = 3.0G FAIL.

- [ ] **Step 4: Decide split boundaries**

- **SS shell (F1):** `index.html`, `Build/` (all 35 MB stays — Build is tiny), `TemplateData/`, `*.js`, `local.html`. **Offload:** `StreamingAssets/` entire tree (1.35 GB).
- **HK shell (F1):** `index.html`, `Build/hktruffled.loader.js` + `Build/hktruffled.framework.js` only (~0.5 MB), `TemplateData/` (none — inline styles), `asset-shim.js`, `cutscene-shim.js`, `crypto-js.min.js`, `hk-save-*.js`, `pause-on-blur.js`, `wrangler.jsonc`/`nginx.conf` (ignored). **Offload:** `Build/hktruffled.data.part*` (888M) + `Build/hktruffled.wasm.part*` (29M) + `audio/*.ogg` (335M) + `cutscenes/*.mp4` (73M) = ~1.32 GB. Shell after split ~1-2 MB.

Rationale: SS Build is already < F1, so keep it. HK Build parts are the bulk — sharding was done precisely to work around host limits; CDN completes that intent. Keep loader+framework on shell so `index.html` boots without cross-origin fetch for the loader itself.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md
git commit -m "docs: plan hybrid F1+Blob split for SS+HK (both games, 165MB/day forces CDN)"
```

---

### Task 2: Patch Unity loaders to honor absolute origins

**Files:**
- Modify: `C:\Users\hiept\silksong\silksong-game-quarter\Build\w-pt.loader.js:72` (SS)
- Modify: `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes\Build\hktruffled.loader.js` — verify, may not need patch (see below)
- Test: `tests/loader-patch.test.js` (SS), `tests/hk-loader-check.test.js` (HK)

**Interfaces:**
- Consumes: `config.streamingAssetsUrl` (SS) or `c.streamingAssetsUrl` (HK) from `index.html`
- Produces: `Module.streamingAssetsUrl` correctly set to CDN when absolute, relative when local

- [ ] **Step 1: SS — Write failing test — current loader ignores config streamingAssetsUrl**

```javascript
// tests/loader-patch.test.js — run with node
const fs = require('fs');
const src = fs.readFileSync('Build/w-pt.loader.js','utf8');
const hasRespectAbsolute = /streamingAssetsUrl[^;]*https\?:/.test(src) || /n\.streamingAssetsUrl/.test(src);
console.assert(!hasRespectAbsolute || src.includes('n.streamingAssetsUrl'),
  'loader should check n.streamingAssetsUrl before overwriting');
if (src.includes('b.streamingAssetsUrl = new URL("StreamingAssets"')) {
  console.log('BUG CONFIRMED: loader unconditionally overwrites streamingAssetsUrl');
  process.exit(1);
} else {
  console.log('PASS: loader respects config');
}
```

Run: `node tests/loader-patch.test.js`
Expected: FAIL (exit 1, "BUG CONFIRMED") on unpatched SS loader.

- [ ] **Step 1b: HK — Verify loader behavior (no patch needed if it already respects config)**

HK loader line: `c.streamingAssetsUrl=new URL(c.streamingAssetsUrl,document.URL).href;`

This already honors `r.streamingAssetsUrl` via `for(var f in r)c[f]=r[f];` (copies config including `streamingAssetsUrl:"StreamingAssets"` before the `new URL` line). If `r.streamingAssetsUrl` is absolute `https://...`, `new URL(absolute, base)` returns the absolute unchanged — so **no patch needed** for HK loader. Verify:

```javascript
// tests/hk-loader-check.test.js
console.log(new URL("https://cdn.example.com/aa", "https://site.azurewebsites.net/").href);
// expect: https://cdn.example.com/aa  (absolute wins)
console.log(new URL("StreamingAssets", "https://site.azurewebsites.net/").href);
// expect: https://site.azurewebsites.net/StreamingAssets  (relative resolves)
```

Run: `node tests/hk-loader-check.test.js`
Expected: both URLs as above — confirms HK loader already CDN-compatible.

- [ ] **Step 2: Patch SS Build/w-pt.loader.js — line ~72**

Read `Build/w-pt.loader.js` around:

```js
b.streamingAssetsUrl = new URL("StreamingAssets",document.querySelector('base').href).href;
```

Replace with:

```js
b.streamingAssetsUrl = (n.streamingAssetsUrl && /^https?:\/\//.test(n.streamingAssetsUrl)) ? n.streamingAssetsUrl : new URL("StreamingAssets",document.querySelector('base').href).href;
```

Why:
- `n` is the config object passed as second arg to `createUnityInstance(canvas, config, ...)`.
- Regex `^https?://` distinguishes absolute CDN/Blob URL from relative `StreamingAssets`.
- Falls back to current behavior for `local.html` (which passes `"StreamingAssets"` relative).

HK: no file change.

- [ ] **Step 3: Re-run tests — expect PASS**

Run: `node tests/loader-patch.test.js` → PASS; `node tests/hk-loader-check.test.js` → PASS

- [ ] **Step 4: Manual smoke — verify SS local.html still loads (relative path)**

Run:
```bash
python ss.py 8250 &
# open http://127.0.0.1:8250/local.html, check "[harness] Unity instance ready" and /StreamingAssets/aa/... relative
```

- [ ] **Step 5: Commit**

```bash
# from SS repo
git add Build/w-pt.loader.js tests/loader-patch.test.js
git commit -m "fix: honor absolute streamingAssetsUrl for Blob/CDN split (SS)"
# no HK loader commit needed — verified no change
```

---

### Task 3: Update index.html per game to point assets at CDN

**Files:**
- Modify: `C:\Users\hiept\silksong\silksong-game-quarter\index.html:109-121` (SS config)
- Modify: `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes\index.html:228-253` (HK inline loader + shims)
- Test: `tests/index-cdn.test.js` (SS), `tests/hk-index-cdn.test.js` (HK)

**Interfaces:**
- Consumes: `STREAMING_ASSETS_URL` (SS) or `ASSET_BASE` (HK) env/CDN URL
- Produces: absolute CDN URLs for all Unity fetches; local paths remain relative when ASSET_BASE=""

- [ ] **Step 1: SS — Write failing check — streamingAssetsUrl must be absolute in prod**

```javascript
// tests/index-cdn.test.js (SS)
const fs = require('fs');
const html = fs.readFileSync('index.html','utf8');
const m = html.match(/streamingAssetsUrl:\s*["']([^"']+)["']/);
console.assert(m, 'streamingAssetsUrl not found in index.html');
const url = m[1];
if (/^https:\/\//.test(url)) console.log('PASS: absolute CDN URL:', url);
else { console.error('FAIL: not absolute, got:', url); process.exit(1); }
```

Run: `node tests/index-cdn.test.js`
Expected: FAIL before edit (relative `"StreamingAssets"`).

- [ ] **Step 1b: HK — Write failing check — Build/audio/cutscenes must be CDN-prefixable**

HK fetches: `Build/hktruffled.data.part*`, `Build/hktruffled.wasm.part*`, `/audio/<sha>.ogg`, `/cutscenes/*.mp4`. Check that index.html uses a const prefix:

```javascript
// tests/hk-index-cdn.test.js
const fs=require('fs');
const html=fs.readFileSync('C:/Users/hiept/hkwebport/hollow-knight-example-build-with-cutscenes/index.html','utf8');
if(html.includes('ASSET_BASE') && html.includes('https://REPLACE')) console.log('PASS: ASSET_BASE placeholder present');
else { console.error('FAIL: ASSET_BASE not found'); process.exit(1); }
if(html.includes('asset-shim') && html.includes('cutscene-shim')) console.log('PASS: shims still referenced');
else { console.error('FAIL: shims missing'); process.exit(1); }
```

Expected: FAIL before edit.

- [ ] **Step 2: SS — Edit index.html — minimal, surgical**

Change:

```js
const buildUrl = "Build";
const config = {
  dataUrl: buildUrl + "/w-pt.data.unityweb",
  frameworkUrl: buildUrl + "/w-pt.framework.js.unityweb",
  codeUrl: buildUrl + "/w-pt.wasm.unityweb",
  streamingAssetsUrl: "StreamingAssets",
```

To:

```js
// CDN origin for Addressables + VideoClip. For local dev keep "StreamingAssets" in local.html.
// Set to "" or "StreamingAssets" to fall back to relative — but F1 will 403 on bandwidth/quota.
const STREAMING_ASSETS_URL = "https://REPLACE_STORAGE.blob.core.windows.net/game/StreamingAssets";
// Alternative after CDN: "https://REPLACE_CDN.azureedge.net/StreamingAssets"
const buildUrl = "Build";
const config = {
  dataUrl: buildUrl + "/w-pt.data.unityweb",
  frameworkUrl: buildUrl + "/w-pt.framework.js.unityweb",
  codeUrl: buildUrl + "/w-pt.wasm.unityweb",
  streamingAssetsUrl: STREAMING_ASSETS_URL,
```

Keep `cacheControl` etc unchanged. Placeholder `REPLACE_STORAGE` is replaced via Bicep output during deploy.

- [ ] **Step 2b: HK — Edit index.html — prefix all asset fetches via ASSET_BASE**

HK inline script currently:

```js
async function fwp(u){const r=await fetch(u), ...}
async function mf(p, type){const b=await Promise.all(p.map(fwp)), ...}
function gp(f,s,e){return Array.from({length:e-s+1},(_,i)=>`${f}.part${s+i}`);}
...
(async()=>{const[du,wu]=await Promise.all([mf(gp("Build/hktruffled.data",1,45)),mf(gp("Build/hktruffled.wasm",1,2),"application/wasm")]), ...
  sc.src="Build/hktruffled.loader.js"; sc.onload=()=>{createUnityInstance(cv,{dataUrl:du, ...
```

Change to:

```js
// CDN base for bulk assets. "" = local relative (dev). Prod: "https://REPLACE_STORAGE.blob.core.windows.net/hk/" or CDN host.
// Must end with "/" when non-empty. StreamingAssets stays relative (tiny, kept on F1).
const ASSET_BASE = "https://REPLACE_STORAGE.blob.core.windows.net/hk/";
const ab = (p) => ASSET_BASE ? ASSET_BASE + p : p;
async function fwp(u){const r=await fetch(ab(u)), ...}  // prefix fetch URL
async function mf(p, type){const b=await Promise.all(p.map(fwp)), ...} // unchanged
function gp(f,s,e){return Array.from({length:e-s+1},(_,i)=>`${f}.part${s+i}`);}
...
(async()=>{const[du,wu]=await Promise.all([mf(gp("Build/hktruffled.data",1,45)),mf(gp("Build/hktruffled.wasm",1,2),"application/wasm")]), ...
  sc.src=ab("Build/hktruffled.loader.js"); // also prefix loader
```

Also ensure `asset-shim.js` and `cutscene-shim.js` origins respect `ASSET_BASE` — see Task 3c for shims.

- [ ] **Step 2c: HK shims — make audio/cutscene fetches CDN-aware**

- `asset-shim.js`: `fetch("/audio/" + sha + ".ogg")` → `fetch((window.ASSET_BASE||"") + "audio/" + sha + ".ogg")` with `ASSET_BASE` exposed as `window.ASSET_BASE = ASSET_BASE` from index.html. Minimal: in `index.html` before shim tags, set `window.ASSET_BASE = ASSET_BASE;` or have shims read `document.querySelector('meta[name=asset-base]')`.

Simplest surgical: in `index.html` `<head>` add `<script>window.ASSET_BASE="https://REPLACE_STORAGE.blob.core.windows.net/hk/";</script>` before shims, and have shims use `const ab2=(p)=> (window.ASSET_BASE||"")+p`. Keep shim edits to 1-2 lines each.

- `cutscene-shim.js`: `PATH_MAP` values already use `local(p)` via `location.origin`; change `const ORIGIN = location.origin; const local=(p)=>(window.ASSET_BASE||ORIGIN+"/")+p;` so `local("cutscenes/Intro.mp4")` → CDN when set.

- [ ] **Step 3: Verify SS local.html is NOT changed; HK local fetch still works with ASSET_BASE=""**

Run: `grep -n streamingAssetsUrl C:/Users/hiept/silksong/silksong-game-quarter/local.html` → relative.
Run: `node tests/hk-loader-check.test.js` still PASS with `ASSET_BASE=""` (ab returns relative).

- [ ] **Step 4: Re-run checks — expect PASS with placeholders**

SS: `node tests/index-cdn.test.js` must find `https://REPLACE` → PASS.
HK: `node tests/hk-index-cdn.test.js` → PASS.

- [ ] **Step 5: Commit per repo**

```bash
# SS repo
git add index.html tests/index-cdn.test.js
git commit -m "feat: point SS StreamingAssets at Blob/CDN origin"
# HK repo
git add index.html asset-shim.js cutscene-shim.js tests/hk-index-cdn.test.js
git commit -m "feat: make HK Build/audio/cutscenes CDN-prefixable via ASSET_BASE"
```

---

### Task 4: Infra — Storage + CORS + CDN (required) via Bicep

**Files:**
- Create: `infra/main.bicep` (per game, or shared with per-game container prefix)
- Create: `infra/main.bicepparam` (example params file)
- Test: `az bicep build --file infra/main.bicep` (syntax), `az deployment group validate`

**Interfaces:**
- Consumes: params `storageAccountName` (3-24 lower alnum, globally unique), `location` (e.g. `eastus`), `containerName` (e.g. `game` or `hk`), `allowedOrigins` (array, default `["https://*.azurewebsites.net"]`), `cdnEnabled` (bool, default **true** — required for cost), `cdnSku`
- Produces: Storage Account (Standard_LRS, Hot, TLS1_2), Blob Service CORS, public container, outputs `blobEndpoint`, `streamingAssetsUrl` / `hkAssetBase`, `cdnEndpointUrl` (always when enabled)

- [ ] **Step 1: Write failing validation — bicep must compile**

Run: `az bicep build --file infra/main.bicep`
Expected before file exists: FAIL (file not found). After creation: PASS (no errors).

- [ ] **Step 2: Create infra/main.bicep — cheapest config with CDN REQUIRED**

```bicep
// infra/main.bicep — LRS Hot, public container, CORS, CDN required for cost
param location string = resourceGroup().location
param storageAccountName string // globally unique, 3-24 chars, lower alnum
param containerName string = 'game' // SS: 'game', HK: 'hk' or reuse 'game' with hk/ prefix
param allowedOrigins array = [
  'https://*.azurewebsites.net'
]
param cdnEnabled bool = true // was false — flipped because F1 165MB/day + Blob egress $2.35/mo makes CDN required, not optional
param cdnSku string = 'Standard_Microsoft' // cheapest Azure CDN

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    accessTier: 'Hot'
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: true
    publicNetworkAccess: 'Enabled'
    networkAcls: { bypass: 'AzureServices', defaultAction: 'Allow' }
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    cors: {
      corsRules: [
        {
          allowedOrigins: allowedOrigins
          allowedMethods: [ 'GET', 'HEAD', 'OPTIONS' ]
          allowedHeaders: [ '*' ]
          exposedHeaders: [ '*' ]
          maxAgeInSeconds: 86400
        }
      ]
    }
  }
}

resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: containerName
  properties: { publicAccess: 'Blob' } // public read for cheapest; anonymous GET only
}

// Optional CDN — Front Door not needed at this scale; use CDN profile if enabled
resource cdnProfile 'Microsoft.Cdn/profiles@2024-02-01' = if (cdnEnabled) {
  name: '${storageAccountName}-cdn'
  location: 'global'
  sku: { name: cdnSku }
}

resource cdnEndpoint 'Microsoft.Cdn/profiles/endpoints@2024-02-01' = if (cdnEnabled) {
  parent: cdnProfile
  name: 'game'
  location: 'global'
  properties: {
    originHostHeader: '${storageAccountName}.blob.core.windows.net'
    origins: [
      {
        name: 'blob-origin'
        properties: {
          hostName: '${storageAccountName}.blob.core.windows.net'
          httpPort: 80
          httpsPort: 443
        }
      }
    ]
    isHttpAllowed: false
    isHttpsAllowed: true
    queryStringCachingBehavior: 'IgnoreQueryString'
    optimizationType: 'GeneralWebDelivery'
  }
}

output blobEndpoint string = 'https://${storageAccountName}.blob.core.windows.net'
output streamingAssetsUrl string = 'https://${storageAccountName}.blob.core.windows.net/${containerName}/StreamingAssets'
output cdnEndpointUrl string = cdnEnabled ? 'https://${cdnEndpoint.properties.hostName}' : ''
```

Why this shape:
- `Standard_LRS` + `Hot` is cheapest durable tier (~$0.018/GB/mo). No GRS needed.
- `publicAccess: Blob` allows anonymous GET without SAS — cheapest, no token rotation.
- CORS wildcard for `*.azurewebsites.net` covers any F1 site; tighten to exact `https://<your-app>.azurewebsites.net` after first deploy.
- CDN is REQUIRED (`cdnEnabled=true` default): F1 has no 5GB free — it has a hard 165 MB/day cap → 403 after one deep play; Blob direct egress is 27 GB/mo * $0.087 = $2.35/mo. With CDN, first fetch per PoP (~0.9G) hits origin, rest from edge → Azure egress ~$0 and per-user bandwidth leaves F1.

- [ ] **Step 3: Create infra/main.bicepparam — example (do not commit real names)**

```bicep
using 'main.bicep'
param storageAccountName = 'silksongassetsREPLACE' // must be globally unique, 3-24 lower alnum
param location = 'eastus' // cheapest US region
param containerName = 'game' // HK: 'hk'
param allowedOrigins = ['https://REPLACE_APP.azurewebsites.net']
param cdnEnabled = true
```

HK variant `infra/main.bicepparam` should use `containerName='hk'` or `containerName='game'` with destination prefix `hk/` so one storage account can serve both games if desired.

- [ ] **Step 4: Validate**

Run:
```bash
az bicep build --file infra/main.bicep
az deployment group validate --resource-group <rg> --template-file infra/main.bicep --parameters storageAccountName=silksongtest123
```
Expected: PASS (no errors). If `az` not logged in, `az bicep build` alone is enough for syntax.

- [ ] **Step 5: Commit**

```bash
git add infra/main.bicep infra/main.bicepparam
git commit -m "infra: add cheapest LRS Blob + optional CDN Bicep for StreamingAssets"
```

---

### Task 5: Deploy scripts for assets (SS + HK)

**Files:**
- Create: `C:\Users\hiept\silksong\silksong-game-quarter\scripts\deploy-assets.sh` (SS)
- Create: `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes\scripts\deploy-assets.sh` (HK)
- Test: `bash -n scripts/deploy-assets.sh` per game

**Interfaces:**
- Consumes: env `STORAGE_ACCOUNT`, `CONTAINER` (SS default `game`, HK default `hk`), local asset paths
- Produces: SS blobs at `<container>/StreamingAssets/**`; HK blobs at `<container>/Build/*.part*`, `<container>/audio/*.ogg`, `<container>/cutscenes/*.mp4`

- [ ] **Step 1a: SS — Write script — must handle headers correctly (no Content-Encoding)**

```bash
#!/usr/bin/env bash
# scripts/deploy-assets.sh (SS) — upload StreamingAssets to Blob with correct headers
set -euo pipefail
STORAGE_ACCOUNT="${1:-${STORAGE_ACCOUNT:-}}"
CONTAINER="${2:-${CONTAINER:-game}}"
if [[ -z "$STORAGE_ACCOUNT" ]]; then echo "usage: $0 <storageAccount> [container]"; exit 1; fi
HERE="$(cd "$(dirname "$0")/.." && pwd)"

echo ">> Uploading StreamingAssets/ -> abfs://$CONTAINER/StreamingAssets/"
az storage blob upload-batch \
  --account-name "$STORAGE_ACCOUNT" \
  --destination "$CONTAINER" \
  --source "$HERE/StreamingAssets" \
  --destination-path "StreamingAssets" \
  --overwrite \
  --content-cache-control "public, max-age=31536000, immutable" \
  --no-progress 2>&1 | tail -20

echo ">> Fixing .bundle Content-Type -> application/octet-stream"
az storage blob upload-batch \
  --account-name "$STORAGE_ACCOUNT" \
  --destination "$CONTAINER" \
  --source "$HERE/StreamingAssets" \
  --destination-path "StreamingAssets" \
  --pattern "*.bundle" \
  --content-type "application/octet-stream" \
  --content-cache-control "public, max-age=31536000, immutable" \
  --overwrite --no-progress 2>&1 | tail -20

echo ">> Fixing .webm Content-Type -> video/webm"
az storage blob upload-batch \
  --account-name "$STORAGE_ACCOUNT" \
  --destination "$CONTAINER" \
  --source "$HERE/StreamingAssets" \
  --destination-path "StreamingAssets" \
  --pattern "*.webm" \
  --content-type "video/webm" \
  --content-cache-control "public, max-age=86400" \
  --overwrite --no-progress 2>&1 | tail -20

for f in "aa/catalog.bin" "aa/catalog.hash" "aa/settings.json"; do
  if [[ -f "$HERE/StreamingAssets/$f" ]]; then
    echo ">> Setting no-cache for $f"
    az storage blob update --account-name "$STORAGE_ACCOUNT" --container-name "$CONTAINER" --name "StreamingAssets/$f" --content-cache-control "no-cache" >/dev/null
  fi
done

echo ">> Done. StreamingAssets at: https://$STORAGE_ACCOUNT.blob.core.windows.net/$CONTAINER/StreamingAssets/"
```

Key headers SS:
- `.bundle` -> `application/octet-stream`, `immutable` (hash in filename, safe to cache long at CDN — slashes origin egress).
- `.webm` -> `video/webm`
- `catalog.bin/hash/settings.json` -> `no-cache`

- [ ] **Step 1b: HK — Write script — Build parts + audio + cutscenes**

```bash
#!/usr/bin/env bash
# scripts/deploy-assets.sh (HK) — upload bulk assets to Blob
set -euo pipefail
STORAGE_ACCOUNT="${1:-${STORAGE_ACCOUNT:-}}"
CONTAINER="${2:-${CONTAINER:-hk}}"
if [[ -z "$STORAGE_ACCOUNT" ]]; then echo "usage: $0 <storageAccount> [container]"; exit 1; fi
HERE="$(cd "$(dirname "$0")/.." && pwd)"

echo ">> Uploading Build/*.part* -> abfs://$CONTAINER/Build/"
az storage blob upload-batch --account-name "$STORAGE_ACCOUNT" --destination "$CONTAINER" --source "$HERE/Build" --destination-path "Build" --pattern "*.part*" --content-type "application/octet-stream" --content-cache-control "public, max-age=31536000, immutable" --overwrite --no-progress 2>&1 | tail -20

echo ">> Uploading audio/*.ogg -> abfs://$CONTAINER/audio/"
az storage blob upload-batch --account-name "$STORAGE_ACCOUNT" --destination "$CONTAINER" --source "$HERE/audio" --destination-path "audio" --content-type "audio/ogg" --content-cache-control "public, max-age=31536000, immutable" --overwrite --no-progress 2>&1 | tail -20

echo ">> Uploading cutscenes/*.mp4 -> abfs://$CONTAINER/cutscenes/"
az storage blob upload-batch --account-name "$STORAGE_ACCOUNT" --destination "$CONTAINER" --source "$HERE/cutscenes" --destination-path "cutscenes" --content-type "video/mp4" --content-cache-control "public, max-age=31536000, immutable" --overwrite --no-progress 2>&1 | tail -20

# Also ship audio-index.json so the shim can resolve it without F1 fetch
if [[ -f "$HERE/audio-index.json" ]]; then
  az storage blob upload --account-name "$STORAGE_ACCOUNT" --container-name "$CONTAINER" --name "audio-index.json" --file "$HERE/audio-index.json" --content-type "application/json" --cache-control "no-cache" --overwrite >/dev/null
fi

echo ">> Done. HK assets at: https://$STORAGE_ACCOUNT.blob.core.windows.net/$CONTAINER/"
echo ">> Optional: fetch audio-index.json via CDN: https://<cdn>/audio-index.json — set audio-index fetch to ASSET_BASE + 'audio-index.json'"
```

Note: After CDN is live, `asset-shim.js` should fetch `ASSET_BASE + "audio-index.json"` not `"/audio-index.json"`, and `cutscene-shim` already handled via `ASSET_BASE`. The `.part` files use `application/octet-stream`, `immutable` — after first PoP fetch, CDN serves the rest and never hits Blob again at 1 user/day.

- [ ] **Step 2: Syntax check**

Run: `bash -n scripts/deploy-assets.sh`
Expected: PASS (no output)

- [ ] **Step 3: Document usage in script header (already done) and make executable**

Run: `chmod +x scripts/deploy-assets.sh`

- [ ] **Step 4: Commit**

```bash
git add scripts/deploy-assets.sh
git commit -m "feat: add Blob deploy script for StreamingAssets with correct headers"
```

---

### Task 6: Deploy shells (F1 per game, excludes bulk assets)

**Files:**
- Create: `C:\Users\hiept\silksong\silksong-game-quarter\scripts\deploy-shell.sh` (SS — excludes StreamingAssets)
- Create: `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes\scripts\deploy-shell.sh` (HK — excludes Build/*.part*, audio/, cutscenes/)
- Test: `bash -n scripts/deploy-shell.sh` per game, dry-run zip lists

**Interfaces:**
- Consumes: env `RESOURCE_GROUP`, `WEBAPP_NAME`; local shell files per game
- Produces: per-game shell zips (< 50 MB SS, < 5 MB HK), deployed via `az webapp deploy`, verified to contain no bulk paths

- [ ] **Step 1a: SS — Create scripts/deploy-shell.sh — must EXCLUDE StreamingAssets**

```bash
#!/usr/bin/env bash
# scripts/deploy-shell.sh (SS) — zip + deploy shell to F1 (excludes StreamingAssets)
set -euo pipefail
RESOURCE_GROUP="${1:-${RESOURCE_GROUP:-}}"
WEBAPP_NAME="${2:-${WEBAPP_NAME:-}}"
if [[ -z "$RESOURCE_GROUP" || -z "$WEBAPP_NAME" ]]; then echo "usage: $0 <resourceGroup> <webappName>"; exit 1; fi
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="$HERE/deploy-shell.zip"
rm -f "$ZIP"
echo ">> Zipping SS shell (excluding StreamingAssets/)..."
if command -v zip >/dev/null 2>&1; then
  (cd "$HERE" && zip -r "$ZIP" index.html Build/ TemplateData/ 2>/dev/null || true)
  (cd "$HERE" && zip -r "$ZIP" crashtrack.js anim-trace.js save-tools.js save-ui.js ss-save-autocopy.js pause-on-blur.js 2>/dev/null || true)
else
  powershell -Command "Compress-Archive -Path '$HERE/index.html','$HERE/Build','$HERE/TemplateData' -DestinationPath '$ZIP' -Force"
fi
echo ">> Zip size: $(du -h "$ZIP" | cut -f1) (must be < 1 GB)"
unzip -l "$ZIP" | head -n 30
if unzip -l "$ZIP" | grep -q "StreamingAssets"; then echo "ERROR: StreamingAssets leaked!" >&2; exit 1; fi
echo ">> Deploying to $WEBAPP_NAME ($RESOURCE_GROUP)..."
az webapp deploy --resource-group "$RESOURCE_GROUP" --name "$WEBAPP_NAME" --src-path "$ZIP" --type zip
echo ">> Done: https://$WEBAPP_NAME.azurewebsites.net/"
```

- [ ] **Step 1b: HK — Create scripts/deploy-shell.sh — must EXCLUDE Build/*.part*, audio/, cutscenes/**

```bash
#!/usr/bin/env bash
# scripts/deploy-shell.sh (HK) — zip + deploy shell to F1
set -euo pipefail
RESOURCE_GROUP="${1:-${RESOURCE_GROUP:-}}"
WEBAPP_NAME="${2:-${WEBAPP_NAME:-}}"
if [[ -z "$RESOURCE_GROUP" || -z "$WEBAPP_NAME" ]]; then echo "usage: $0 <resourceGroup> <webappName>"; exit 1; fi
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="$HERE/deploy-shell.zip"
rm -f "$ZIP"
echo ">> Zipping HK shell (excluding Build/*.part*, audio/, cutscenes/)..."
if command -v zip >/dev/null 2>&1; then
  # Only keep loader + framework in Build; everything else on CDN
  (cd "$HERE" && zip -r "$ZIP" index.html asset-shim.js cutscene-shim.js crypto-js.min.js hk-save-autocopy.js hk-save-ui.js pause-on-blur.js Build/hktruffled.loader.js Build/hktruffled.framework.js 2>/dev/null || true)
else
  powershell -Command "Compress-Archive -Path '$HERE/index.html','$HERE/asset-shim.js','$HERE/cutscene-shim.js' -DestinationPath '$ZIP' -Force"
fi
echo ">> Zip size: $(du -h "$ZIP" | cut -f1) (must be < 1 GB, expect < 5 MB)"
unzip -l "$ZIP" | head -n 30
if unzip -l "$ZIP" | grep -qE "audio/|cutscenes/|hktruffled\.data\.part|hktruffled\.wasm\.part"; then echo "ERROR: bulk leaked into HK shell!" >&2; exit 1; fi
az webapp deploy --resource-group "$RESOURCE_GROUP" --name "$WEBAPP_NAME" --src-path "$ZIP" --type zip
echo ">> Done: https://$WEBAPP_NAME.azurewebsites.net/"
```

- [ ] **Step 2: Syntax + dry-run zip per game**

Run: `bash -n scripts/deploy-shell.sh` per repo; `unzip -l deploy-shell.zip | head -n 20` per zip — must show NO bulk paths, sizes ~35 MB SS zip / ~1-2 MB HK zip.

- [ ] **Step 3: Make executable and commit per repo**

```bash
# SS repo
chmod +x scripts/deploy-shell.sh; git add scripts/deploy-shell.sh; git commit -m "feat: add F1 shell deploy script (SS, excludes StreamingAssets)"
# HK repo
chmod +x scripts/deploy-shell.sh; git add scripts/deploy-shell.sh; git commit -m "feat: add F1 shell deploy script (HK, excludes parts/audio/cutscenes)"
```

---

### Task 7: Local verification harnesses (SS + HK, simulate CDN with ss.py)

**Files:**
- Create: `C:\Users\hiept\silksong\silksong-game-quarter\tests\verify-split.sh` (SS)
- Create: `C:\Users\hiept\hkwebport\hollow-knight-example-build-with-cutscenes\tests\verify-split.sh` (HK)

**Interfaces:**
- Consumes: per-game patched `index.html` + shims, `ss.py`
- Produces: PASS/FAIL curl smoke per game

- [ ] **Step 1a: SS — Write tests/verify-split.sh**

```bash
#!/usr/bin/env bash
# tests/verify-split.sh (SS) — local mock
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
python "$HERE/ss.py" 8251 & CDN_PID=$!; sleep 2
cp "$HERE/index.html" /tmp/index.html.bak
sed -i 's|https://REPLACE_STORAGE.*|http://127.0.0.1:8251/StreamingAssets"|' "$HERE/index.html" || true
if ! grep -q "127.0.0.1:8251" "$HERE/index.html"; then sed -i 's|streamingAssetsUrl: "StreamingAssets"|streamingAssetsUrl: "http://127.0.0.1:8251/StreamingAssets"|' "$HERE/index.html"; fi
python "$HERE/ss.py" 8250 & SHELL_PID=$!; sleep 2
echo ">> Smoke SS: GET /StreamingAssets/aa/catalog.hash"; curl -sf http://127.0.0.1:8251/StreamingAssets/aa/catalog.hash | head -c 100; echo " [OK]"
echo ">> Smoke SS: GET one .bundle"; curl -sf -I http://127.0.0.1:8251/StreamingAssets/aa/WebGL/packed-sprites-ui_assets_all_f9a8ef56ecdd0a4b95785438aefb0b1a.bundle | head -n 5
kill $CDN_PID $SHELL_PID 2>/dev/null || true
mv /tmp/index.html.bak "$HERE/index.html"
echo ">> PASS SS"
```

- [ ] **Step 1b: HK — Write tests/verify-split.sh**

HK mock CDN on :8251 serves repo root; shell on :8250 with `ASSET_BASE=http://127.0.0.1:8251/`.

```bash
#!/usr/bin/env bash
# tests/verify-split.sh (HK)
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
python -m http.server 8251 --directory "$HERE" & CDN_PID=$!; sleep 2
cp "$HERE/index.html" /tmp/hk-index.html.bak
sed -i 's|https://REPLACE_STORAGE.*|http://127.0.0.1:8251/|' "$HERE/index.html" || true
if ! grep -q "127.0.0.1:8251" "$HERE/index.html"; then sed -i 's|const ASSET_BASE = ""|const ASSET_BASE = "http://127.0.0.1:8251/"|' "$HERE/index.html"; fi
echo ">> Smoke HK: GET /Build/hktruffled.data.part1"; curl -sf -I http://127.0.0.1:8251/Build/hktruffled.data.part1 | head -n 5
echo ">> Smoke HK: GET /audio-index.json"; curl -sf http://127.0.0.1:8251/audio-index.json | head -c 80; echo " [OK]"
kill $CDN_PID 2>/dev/null || true
mv /tmp/hk-index.html.bak "$HERE/index.html"
echo ">> PASS HK"
```

- [ ] **Step 2: Run mocks per game**

Run per `tests/verify-split.sh` — expect both curls PASS.

- [ ] **Step 3: Manual visual test (optional)**

SS: open `http://127.0.0.1:8250/index.html` with SS mock → bundles to :8251. HK: open `http://127.0.0.1:8250/` with HK mock → `Build/*.part*` to :8251.

- [ ] **Step 4: Commit per repo**

```bash
git add tests/verify-split.sh; git commit -m "test: add local mock verification for CDN split"
```

---

### Task 8: Post-deploy verification checklists (Azure) — per game

**Files:**
- Create: `docs/POST_DEPLOY_CHECKLIST.md` per game (or one combined)
- Test: `curl -I` against live Blob/CDN + Web Apps

**Interfaces:**
- Consumes: live URLs `https://<app>.azurewebsites.net` and `https://<storage>.blob.core.windows.net/<container>/...` per game
- Produces: checklists with expected headers + quota + bandwidth verification

- [ ] **Step 1: Write checklist**

```markdown
# Post-deploy checklist — F1 + Blob + CDN (SS + HK)

## 1. Shell quota — per app (must be < 1 GB)
az webapp show --name <ss-app> --resource-group <rg> --query "{usage:usage, sku:sku}" # expect < 100 MB
az webapp show --name <hk-app> --resource-group <rg> --query "{usage:usage, sku:sku}" # expect < 5 MB
# Also check filesystem via Kudu: https://<app>.scm.azurewebsites.net/api/vfs/site/wwwroot/  must have NO StreamingAssets/ (SS) and NO Build/*.part* nor audio/ nor cutscenes/ (HK)

## 2. SS Blob/CDN headers
curl -I https://<storage>.blob.core.windows.net/game/StreamingAssets/aa/catalog.hash
# expect: Content-Type: application/octet-stream, Cache-Control: no-cache, Access-Control-Allow-Origin: https://<ss-app>.azurewebsites.net
curl -I https://<storage>.blob.core.windows.net/game/StreamingAssets/aa/WebGL/packed-sprites-ui_assets_all_f9a8ef56ecdd0a4b95785438aefb0b1a.bundle
# expect: Content-Type: application/octet-stream, Cache-Control: public, max-age=31536000, immutable, NO Content-Encoding
curl -I https://<storage>.blob.core.windows.net/game/StreamingAssets/aa/catalog.bin | head -n 10
# expect: no Content-Encoding, Cache-Control: no-cache

## 2b. HK Blob/CDN headers
curl -I https://<storage>.blob.core.windows.net/hk/Build/hktruffled.data.part1 | head -n 10
# expect: Content-Type: application/octet-stream, Cache-Control: public, max-age=31536000, immutable
curl -I https://<storage>.blob.core.windows.net/hk/audio/<sha>.ogg | head -n 10
# expect: Content-Type: audio/ogg, immutable
curl -I https://<storage>.blob.core.windows.net/hk/cutscenes/Intro.mp4 | head -n 10
# expect: Content-Type: video/mp4, immutable

## 3. Game loads
open https://<ss-app>.azurewebsites.net/    # Network tab: .bundle -> https://<cdn>/...
open https://<hk-app>.azurewebsites.net/    # Network tab: Build/*.part* + audio/*.ogg + cutscenes/*.mp4 -> https://<cdn>/...
# Both: no CORS errors (Console: no "CORS" or "Failed to fetch")

## 4. Throttling / bandwidth check
# After one full play session, check F1 isn't 403ing:
curl -I https://<ss-app>.azurewebsites.net/ | head -n 5  # must be 200, not 403 (would mean 165MB/day exceeded if bulk leaked to F1)
curl -I https://<hk-app>.azurewebsites.net/ | head -n 5
# Metrics: az monitor metrics list --resource <app-id> --metric Bandwidth --interval PT1H  (165MB/day cap is per-app; verify CDN moved bulk off F1)

## 5. Cost spot-check
# App Service F1: $0 each. Storage (SS 1.35GB + HK 1.32GB) ~$0.048/mo. CDN origin 0.9-1.8GB/mo at 1 user/day, rest from edge ~$0.05-0.50

## 6. Rollback
# CORS fails -> set allowedOrigins to ["*"] and re-deploy Bicep, then tighten to exact https://<app>.azurewebsites.net.
```

- [ ] **Step 2: Run live curl checks after first deploy**

Run the four `curl -I` commands above against your actual storage account.
Expected: correct `Content-Type` and `Cache-Control`, and `Access-Control-Allow-Origin` present (or `*` if you left wildcard).

- [ ] **Step 3: Verify no StreamingAssets on the Web App**

Run:
```bash
az webapp ssh --name <app> --resource-group <rg> --command "du -sh /home/site/wwwroot/StreamingAssets 2>&1 || echo 'no StreamingAssets (good)'"
# or: az webapp deploy --dry-run listing check via Kudu: https://<app>.scm.azurewebsites.net/api/vfs/site/wwwroot/
```

Expected: no StreamingAssets folder (or empty) on the Web App.

- [ ] **Step 4: Commit checklist**

```bash
git add docs/POST_DEPLOY_CHECKLIST.md
git commit -m "docs: add post-deploy checklist for F1+Blob split"
```

---

### Task 9: Cost & ops docs (final) — corrected for F1 throttling + both games

**Files:**
- Create: `docs/COST.md` (or update README cost section)
- Test: Pricing Calculator link verification

**Interfaces:**
- Consumes: sizes from Task 1, Azure pricing docs (Storage LRS Hot $0.018/GB, egress $0.087/GB, CDN Standard Microsoft ~$0.08/GB), F1 165MB/day hard cap (not metered)
- Produces: cost tables per setup + ops notes (CDN is required, not optional)

- [ ] **Step 1: Write docs/COST.md**

```markdown
# Cost — F1 Free + Blob + CDN (1 daily user)

F1 Free is NOT $0 at your scale — 1.3G > 1GB fails deploy, and 165 MB/day bandwidth 403s the app if you serve bulk from F1.
Hybrid is required. CDN is required for honest cost (Blob direct egress is $2.35/mo at 27 GB).

## Monthly (East US, LRS Hot, Pay-as-you-go) — SS alone

28-912 MB per cold load * 30 days = ~27 GB/mo egress if uncached. Expires 1d + immutable on .bundle/.part helps only on same-day reload or CDN edge hit.

| Item | $/mo |
|---|---|
| App Service Plan F1 (Free, 60 min/day, 1 GB, 165 MB/day) — shell ~40 MB | $0.00 |
| Storage LRS Hot 1.35 GB * $0.018 | $0.024 |
| Ops (GET ~1500/mo) | ~$0.001 |
| Blob direct egress 27 GB * $0.087 (NO CDN — the naive claim) | $2.35 |
| CDN origin first fetch per PoP ~0.9-1.8 GB + edge CDN ~$0.05-0.50 (WITH CDN) | $0.05-0.50 |

| Setup | Monthly | Work |
|---|---|---|
| F1 shell (40 MB) + Blob direct | **~$2.40** ($0 + $0.024 + $2.35) | Patch streamingAssetsUrl to Blob, CORS |
| F1 shell + Blob + CDN cache | **~$0.10-0.60** | Same + CDN long-cache for .bundle/.part; Azure egress ~$0 after first PoP |
| B1 Basic 10GB everything on F1 | **~$15.50** ($13.14 + $2.35 bandwidth at paid metered rate) | Zero code change — cheapest honest all-bytes-under-azurewebsites.net |

At 1 user/day, F1+CDN wins on cost but costs complexity (two deploys, CORS, cold start 10-30s each day, no SLA).

## Both games (SS + HK, ~2.67 GB assets)
- Storage: (1.35 + 1.32) GB * $0.018 = ~$0.048/mo
- + same CDN/egress calculus per game; at 1 user/game/day ~54 GB uncached worst-case if someone deep-plays both → CDN brings down similarly.

## Ops
- Update SS bundles: re-run `scripts/deploy-assets.sh <storage> game` (immutable, hash in filename).
- Update HK bulk: re-run `scripts/deploy-assets.sh <storage> hk`.
- Update shells: `scripts/deploy-shell.sh <rg> <app>` per game (SS Build stays on F1; HK Build parts stay off).
- CDN: already on via `cdnEnabled=true`; Cloudflare Free in front of Blob is equivalent/cheaper for egress at 1 user/day — either works.
- F1 sleep: cold start 10-30s every day. No Always On on F1, no SLA — acceptable at 1/day, but document it. F1 can be reclaimed.

## Honest cheapest that satisfies azurewebsites.net
- All bytes under `*.azurewebsites.net`: B1 @ ~$15.50/mo (per app) — no Free tier fits without work.
- Site URL is azurewebsites.net, assets cross-origin on Azure via CDN: hybrid ~$0.10-0.60/mo (SS) / ~$0.20-1.20 both games, with patch + CORS + two deploys.
```

- [ ] **Step 2: Verify pricing link**

Check `https://azure.microsoft.com/pricing/details/storage/blobs/` and `/app-service/` — confirm LRS Hot and egress numbers are current (update if drifted).

- [ ] **Step 3: Commit**

```bash
git add docs/COST.md
git commit -m "docs: add cost breakdown for F1+Blob split (~$0.03/mo at 1/day)"
```

---

## Self-Review

**Spec coverage:**
- Shell on F1 Free fits quota — Task 1 (measure) + Task 6 (exclude StreamingAssets) + Task 8 (quota verify).
- StreamingAssets offloaded to Blob+CDN — Task 4 (infra) + Task 5 (deploy-assets).
- Cheapest costs — Task 4 (LRS Hot, CDN optional off) + Task 9 (cost table).
- Stays on `azurewebsites.net` — Task 3 (index.html still served from Web App, only bundles offloaded) + Task 6 (shell deploy).
- 1 daily user cost quantified — Task 9.
- Correct Content-Type / no Content-Encoding contract — Task 5 + Task 8 curl checks.
- CORS — Task 4 (Bicep corsRules) + Task 7/8 verification.

**Placeholder scan:** No TBD/TODO/“handle edge cases” — all steps have concrete code, exact file paths, and runnable commands. No “similar to Task N”.

**Type consistency:** `streamingAssetsUrl` is a string URL — `index.html` const `STREAMING_ASSETS_URL: string`, `loader` checks `n.streamingAssetsUrl: string | undefined` via regex, Bicep outputs `streamingAssetsUrl: string`. `deploy-assets.sh` args `(storageAccount: string, container: string)` and `deploy-shell.sh` args `(resourceGroup: string, webappName: string)` are consistent across tasks.

**Fixes applied:** Loader patch is conditional on `^https?://` so `local.html` relative path still works — avoids breaking local dev.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md`. Two execution options:

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
