# Silksong Web Port — Complete Project Summary

**Audit date:** 2026-09-20
**Author:** documentation-audit agent (read-only investigation; no gameplay/bundle/pipeline behavior changes)
**Supersedes:** outer `README.md` version 2026-07-19 and all pre-September assumptions
**Read next:** root `handoff.md` (2026-09-19 systemic orchestrator handoff, 42 KB) for the live debugging program; this file is the durable state record

---

## 1. Executive summary

This workspace is a browser-targeted port/reconstruction of Hollow Knight:
Silksong built on Unity WebGL (WASM + WebGPU/WebGL). The deployable artifact is
the **quarter-resolution build** in `silksong-game-quarter/` (165 Addressables
bundles, ~1.27 GB + 26 cutscene `.webm` + 36 MB shell), produced from a
full-resolution Web upstream in `fullres-source/` by a UnityPy + C# texture/
sprite downscale pipeline in `pipeline/` with per-bundle catalog CRC nulling.

**What runs (VERIFIED 2026-09-20):**

- `cd silksong-game-quarter; python ss.py` serves
  `http://127.0.0.1:8250/local.html` (stdlib only, no pip deps) on Chrome/Edge;
  raw-gzip `.unityweb` with no `Content-Encoding` (loader gunzips in JS).
- Full game boots; inventory, crest equip, bench saves, boss binds, arenas are
  playable with workarounds below.
- Offline/Azure split deployment exists (`index.html` shell + Blob
  `StreamingAssets`, `offline-core.js`/`sw.js`/`offline.js`, `scripts/`,
  `dist/silksong-shell.zip`; app `project-silksong`, storage `silksongassets42`).

**What does not (OBSERVED, cause unproven unless noted):**

- Red-tool equip → persistent coral `#ec837a` world corruption under healthy HUD
  (Tools Pink; close-teardown bundle fix deployed but **uncommitted**, validation
  pending).
- Crest-bind ceremony and Silk Spool appear-chain can wedge on a dropped
  tk2d `FINISHED` callback (JS `FINISHED` nudges/watchdogs mitigate; root cause
  class promoted conceptually as ROOT A, no systemic production fix authorized).
- Arena wall (`Bone_01 Crumble Gate`) same shape (narrow watchdog validated
  2026-09-10).
- Save-time OOM near the wasm32 wall (256 MB `Serialization` alloc fails at
  ~3.58 GB used; no client-side ceiling raise possible).
- Act3-like dark/greyscale world in Shellwood/Choral Chambers (SURFACE-ordering
  defect real but killed as the area-wide cause; third mechanism unknown).
- Bell station unlock handoff fork (pre-write stall vs post-write lost
  broadcast; one human observation outstanding).
- White Prompt background (source proven black/correct; fault below
  C#/serialized layer), explosion yellow→blue (source clean; downstream
  runtime/GPU), ordinary-enemy animation stalls (5 sampled, Root-A shape).

**Main technical constraints:** wasm32 heap `getHeapMax() = 4278190080`
(4080 MiB), wasm mem section min 2048 / max 4080 MB growth-on (both VERIFIED);
IL2CPP/WASM (no C# rebuild, no practical method patching, wasm stripped);
Addressables catalog CRC enforcement (must null per modified bundle);
LFS-tracked `*.bundle`/`*.webm`; `.gitignore` currently hides `Build/` +
`StreamingAssets/` from git status (hazard, §22).

**Current investigation focus (per root `handoff.md` 2026-09-19):** ROOT A
serialized PlayMaker action-substitution safety test (Bone Goomba `Emerge`,
blocked on finite-clip proof + correct-gate review + isolation dry-run);
repaired one-run WebGPU Pink tracer (verifier-gated, do not duplicate in Root-A
sessions); Act3 third-branch (lights/overlay/fog/postprocess/persistent camera);
worktree reconciliation before any Azure deploy.

---

## 2. Repository status

- **Outer `D:\silksong` is NOT a git repo** (no `.git`; VERIFIED). Audit
  aggregates filesystem mtimes + the inner repos below.
- **Canonical repo:** `D:\silksong\silksong-game-quarter`
  branch `feature/silksong-widow-webport-rootcause`, HEAD `a53346c0301602a7cc99fa1fb0140a17f8ad741f`
  (2026-09-17 `chore: track silksong opencode agents, commands, skills`).
  Remote `origin https://github.com/NamNguyen2012/working-silk.git`.
- **Second worktree (same repo):** `D:\silksong\silksong-game-quarter-widow`
  branch `fix/widow-needolin-softlock` @ `4bd59577ffe4bb4b88944f1526d1c9e1a58cb59c`
  (2026-09-11). Historical/reference-only; Widow closed. Do not delete yet.
- **Third repo:** `D:\silksong\orig\Hollow-Knight-Silksong` on `master`
  `ea8eb71` (Mar 2026 placeholder commits). Upstream template only.
- **Canonical dirty state (2026-09-20, VERIFIED via `git status --short`):**
  Modified: `.gitignore`, `.opencode/agent/silksong-builder.md`,
  `.opencode/agent/silksong-lead.md`,
  `StreamingAssets/aa/WebGL/packed-scenes-menu_title_scenes_all_ca92c585bc287234740cb53ded3c68d5.bundle`
  (LFS oid `2c690ef…/8399796` → `c7a22c1…/8375328`, −24 KB: deployed Tools-Pink
  teardown patch, uncommitted), `anim-trace.js` (`?noarena=1` flag),
  `local.html` (+3 probe scripts + pinkdiag arm),
  `tests/anim-trace-watchdog.test.cjs`. Untracked: `AGENTS.md`, `HANDOFF.md`,
  `SILKSONG_ORCHESTRATOR_HANDOFF.md`, `crest-switch-guard.js`,
  `docs/superpowers/plans/2026-08-18-hybrid-free-tier-split.md`,
  `ss-act3-probe.js`, `ss-completion-probe.js`, `tests/crest-switch-teardown.test.cjs`,
  `tests/ss-act3-probe.test.cjs`, `tests/ss-completion-probe.test.cjs`,
  `tests/tool-pink-diag.test.cjs`, `tool-pink-diag.js`. `git diff --check` clean.
- **Widow worktree dirty:** `anim-trace.js`, `save-ui.js`,
  `tests/anim-trace-watchdog.test.cjs` modified; `.opencode/`, `AGENTS.md`,
  `WIDOW_HANDOFF.md`, `tests/gms-recovery-model.test.cjs`,
  `tests/widow-recovery-model.test.cjs` untracked.
- **Sizes (2026-09-20):** build-workspace ~10.2 GB, windows-exe ~9.8 GB,
  reference ~7.8 GB, fullres-source ~4.7 GB, quarter ~2.7 GB
  (Build ~0.03 GB, dist ~1.31 GB, StreamingAssets ~1.25 GB), widow ~2.7 GB,
  orig ~2.3 GB, archive ~0.3 GB, pipeline ~0.01 GB.
- **Newest files:** everything staged into quarter stamps
  2026-09-19 11:22:23 (worktree-copy time, not content-edit time); `.gitignore`
  2026-09-19 15:24:28; root `handoff.md` 2026-09-19 14:18:43 (newest doc);
  Tools-Pink pipeline trio 2026-09-16 17:36–17:37; `pristine-backup/`
  2026-09-16 17:37:38; azure-guard 2026-09-17 16:36:28.

---

## 3. Repository architecture

```text
D:\silksong\  (workspace root, NOT a git repo)
├─ silksong-game-quarter/        GIT REPO + worktree root. Deployable quarter build.
│   ├─ Build/                    w-pt.loader.js (118 KB, 2306 lines) + 3 gzip .unityweb
│   │                             data 15.3 MB / framework 104 KB / wasm 20.2 MB
│   ├─ StreamingAssets/aa/       WebGL/ 165×.bundle (1,274,826,166 B) + catalog.bin
│   │                             (4,171,048) + .orig + .pre_extrasafe + catalog.hash
│   │                             (4f32e261…) + settings.json (Addressables 2.4.6)
│   ├─ StreamingAssets/VideoClip/ 26×.webm (LFS)
│   ├─ local.html                local harness (probes + RENDER_SCALE=0.75 + heap overlay)
│   ├─ index.html                offline/Azure shell (ssOfflineReady-gated, no probes)
│   ├─ ss.py                     local dev server :8250, raw-gzip, no Content-Encoding
│   ├─ gate_server.py            Azure IP+cookie gate (:8000, /healthz exempt)
│   ├─ anim-trace.js (327)       console ring + FINISHED nudges + spool/arena watchdogs
│   ├─ crashtrack.js (285)       OOM telemetry (1 Hz + ~60 Hz, save-spike detector)
│   ├─ save-tools.js (482)       console ssSave.* AES-256-ECB + IDBFS syncfs
│   ├─ save-ui.js (357)          Weaver's Tools panel + Unstick→ssNudge
│   ├─ ss-save-autocopy.js (264) IDB put/add hook → clipboard JSON
│   ├─ pause-on-blur.js (147)    blur/visibility freeze (wraps preMainLoop+dynCall_vi)
│   ├─ ss-completion-probe.js (195) / ss-act3-probe.js (112) / tool-pink-diag.js (2281)
│   ├─ crest-switch-guard.js (468) Node-only lifecycle mirror (browser-inert)
│   ├─ offline-core.js / offline.js / sw.js   CacheStorage offline stack
│   ├─ scripts/                  prepare-offline.mjs, package-shell.mjs, deploy-azure.ps1, manage-ips.ps1
│   ├─ dist/                     azure-staging/ + silksong-shell.zip (~1.3 GB total dist)
│   ├─ tests/                    11 entries: 6 .test.cjs + 2 .test.mjs + offline-browser.mjs +
│   │                             test_gate.py (see §15)
│   └─ docs/ + .opencode/ + .superpowers/ + .claude/   OFFLINE.md, superpowers plans/specs,
│                                                     agent/skill/command workflow, execution traces
├─ silksong-game-quarter-widow/  GIT WORKTREE, fix/widow-needolin-softlock @4bd5957.
│                                WIDOW_HANDOFF.md (50 KB, closed ledger) + AGENTS.md. Reference-only.
├─ build-workspace/              PIPELINE STAGING/SCRATCH (~10 GB). originals/WebGL_prefix_backup
│                                (165, byte-equal to fullres live WebGL/); WebGL_fix/; WebGL_charhalf/
│                                (16); audio_live_backup/; audio_stripped_out/; extra_safe_*/;
│                                scenery_props_out/; scratch-bundles/ (5); _pre_charhalf*/;
│                                _pre_scenerevert_*/; pristine-backup/ (Pink deploy backup);
│                                azure-final-combined/ (stale doc copies); azure-guard/
│                                (guard-azure-shell.ps1, deployment markers ssWidowNudge/ssGmsNudge/…)
├─ pipeline/                     build/ 15 .py (downscale/uv/audio/scene-map) + catalog/ 5 .py
│                                (CRC/animator/pink trio) + validate/ 3 .py + SceneDownscale/
│                                (C# net10.0, AssetsTools.NET 3.0.4, BCnEncoder 2.2.1,
│                                ImageSharp 3.1.10; commands roundtrip/scan/downscale/applyjson/api)
├─ fullres-source/               FULL-RES WEB UPSTREAM. Build/ (3 .unityweb byte-identical to
│                                quarter; NO loader.js); StreamingAssets/aa/WebGL/ (165 + 1 .bak415,
│                                bundles 1,784,580,822 B) + AddressablesLink/ + catalog.bin (same size,
│                                different MD5) + settings.json (identical); WebGL_orig_full/ (165,
│                                2,735,464,706 B = pipeline ORIG); TemplateData/; local.html (no
│                                injected JS, base 127.0.0.1:8250); index.html (jsdelivr CDN + jszip +
│                                100-part WebGL.zip, Cache hksilksongcache-v2, hardcoded 1986.64 MB);
│                                run_game.py (same raw-gzip contract, port 8250)
├─ orig/Hollow-Knight-Silksong/  own git repo (master ea8eb71, Mar 2026). Build/ +
│                                StreamingAssets/ + TemplateData/ + index.html + jszip.js + generic
│                                README (clone + python -m http.server 8000). Template only.
├─ windows-exe/                  NATIVE REFERENCE (~9.8 GB). Hollow Knight Silksong.exe (672 KB,
│                                2026-03-25), UnityPlayer.dll (33.7 MB), UnityCrashHandler64.exe,
│                                D3D12/, MonoBleedingEdge/, _Data/{Managed,Plugins,Resources,
│                                StreamingAssets/{aa,BuildMetadata.json}}, _OST/ (FLAC+MP3 V2).
├─ reference/                    RECONSTRUCTED ONLY. decompiled-csharp/ExportedProject (AssetRipper
│                                export + Library/PackageCache Unity docs) + decompiled-src/ (5079 .cs:
│                                TeamCherry, HutongGames.PlayMaker[.Actions], InControl, TMProOld…).
├─ docs/                         crest-softlock-findings.md (HISTORICAL 2026-07-05 + audit header);
│                                handoff.md (SUPERSEDED 2026-07-06 + audit header);
│                                silksong-save-oom-report.md (CURRENT + audit header);
│                                PROJECT_SUMMARY_2026-09-20.md (this file, CURRENT)
├─ archive/                      SUPERSEDED HISTORY, kept. scripts/ (_flatten-cruft/ = junk),
│                                logs/, json/, parts/, images/, bundle_pngs/ (per-bundle size/scale
│                                labels e.g. 191MB__x0.25+lock__83MB__packed-sprites-scenery),
│                                diag_png/
├─ opencode/                     local OpenCode plugin/agent config (caveman scripts/compress).
├─ handoff.md                    CURRENT (2026-09-19) systemic orchestrator handoff. Read before deep work.
├─ README.md                     refreshed 2026-09-20 (this audit).
└─ silksong-game-quarter.zip     2026-07-20 snapshot (~1.15 GB). STALE.
```

Hidden/config notes: `.gitattributes` tracks `*.bundle`/`*.webm` via LFS
(bundle diffs show as LFS-pointer changes only); quarter `.gitignore` now adds
`StreamingAssets/` + `Build/` (hazard: new runtime files invisible to git);
quarter `.opencode/` workflow is project-local 1.x schema (lead/forensics/
render/reviewer/verifier + builder manual-only); `TemplateData/style.css`,
`404.html`, `deploy-s3.sh`, `package-shell.mjs` are shell/deploy adjuncts.

---

## 4. Authoritative data / source of truth

| Path | Verdict | Evidence |
|---|---|---|
| `fullres-source/StreamingAssets/aa/WebGL_orig_full/` | AUTHORITATIVE SOURCE (pipeline `ORIG`) | Every `pipeline/build/*.py` sets `ORIG_DIR` here; read-only convention |
| `silksong-game-quarter/StreamingAssets/aa/WebGL/` | ACTIVE RUNTIME | Only dir loader+catalog resolve; 165 bundles, no backup refs in runtime |
| `silksong-game-quarter/StreamingAssets/aa/catalog.bin` (+`.hash`, `settings.json`) | ACTIVE RUNTIME (generated, patched) | `.orig`/`.pre_extrasafe` backups alongside; CRCs nulled per modified bundle |
| `silksong-game-quarter/Build/` | GENERATED OUTPUT | 3 `.unityweb` MD5-identical to fullres-source; loader quarter-only |
| `build-workspace/originals/WebGL_prefix_backup/` | BACKUP (of fullres **live**, not of ORIG) | 165 files, total == fullres `WebGL/` bundles total (1,784,580,822 B) exactly |
| `build-workspace/WebGL_fix/`, `WebGL_charhalf/`, `*_out/`, `*_live_backup/`, `_pre_*`, `scratch-bundles/`, `audio_*` | ACTIVE PIPELINE STAGING / SCRATCH | Zero runtime references (scoped grep VERIFIED) |
| `build-workspace/pristine-backup/` | BACKUP (Pink deploy, 2026-09-16) | Written by `deploy_tools_pink_patch.py` |
| `build-workspace/azure-final-combined/`, `azure-guard/` | STAGING / DEPLOY GUARD | Doc copies (stale) + `guard-azure-shell.ps1` markers |
| `archive/` | ARCHIVE | Deliberately kept superseded history; never an input |
| `reference/decompiled-csharp/` + `decompiled-src/` | REFERENCE ONLY | AssetRipper/ILSpy-style reconstruction; never authoritative for behavior |
| `orig/Hollow-Knight-Silksong/` | REFERENCE ONLY | Template repo, Mar 2026, generic README |
| `windows-exe/` | REFERENCE ONLY (behavioral oracle) | Native exe + Data + OST; do not modify/redistribute |
| `silksong-game-quarter-widow/` | HISTORICAL worktree | Closed Widow ledger; reconcile deliberately |
| `silksong-game-quarter.zip` | OBSOLETE snapshot | 2026-07-20; predates offline, Root-A, Pink teardown |

**Open discrepancy (UNKNOWN):** `fullres WebGL/` (1.78 GB) vs `WebGL_orig_full/`
(2.74 GB) — no manifest explains the ~0.95 GB gap; `fullres WebGL/` also holds
`packed-scenes-….bundle.bak415` (415 MB) and `AddressablesLink/`. Do not call
either "pristine" without stating which one and why.

---

## 5. Current runtime

Server: `ss.py` (port 8250 default, `sys.argv[1]` override; binds 127.0.0.1;
`ThreadingTCPServer`; `/`→`/local.html`; path-traversal guard; quiet per-bundle
200s). MIME map: `.wasm.unityweb`→`application/wasm`,
`.js.unityweb`→`application/javascript`, `.data.unityweb`→`application/octet-stream`.
**No `Content-Encoding` anywhere** (`ss.py:39-47`, `gate_server.py` likewise);
`Cache-Control: no-store`. `gate_server.py` (port 8000/`PORT`/`WEBSITES_PORT`,
all-interfaces) is the Azure IP+cookie gate, not local dev.

HTML: `local.html` (`<base href="./">`, title "Silksong LOCAL profiling
harness") wires `buildUrl="Build"`, `dataUrl/frameworkUrl/codeUrl`,
`streamingAssetsUrl="StreamingAssets"`, company "EDUrocks Group, Truffled,
GN-Math". Loader resolves `StreamingAssets` against `<base>`
(`w-pt.loader.js:72`). `cacheControl: () => "no-store"`. `index.html` is the
offline variant (no probes; waits `ssOfflineReady`; `STREAMING_ASSETS_URL` can
point at Blob).

Unity loader: `Build/w-pt.loader.js` (118,546 B, 2306 lines,
`createUnityInstance`; `wasmFileSize: 82574276`; `cacheControl`
must-revalidate for data/bundles else no-store; `printErr` warns on wasm
`Content-Type`/`Content-Encoding` mismatch; inflate.js worker gunzips .unityweb
— 10 `decompress` hits, 0 `gunzip`; 9 `Content-Encoding` hits all
diagnostic/perf-hint, none setting the header). Capability probes for WebGPU
(`navigator.gpu`, 6 hits) and WebGL (17 hits). No `UnityVersion` string; only
`6000.0` docs URL and `hasWasm2023` feature flags. No
`INITIAL_MEMORY/MAXIMUM_MEMORY/ALLOW_MEMORY_GROWTH` constants in loader.

Framework/WASM/data: all three `.unityweb` are gzip (`1f 8b`); decompressed
data = 46,968,628 B (`UnityWebData1.0`), framework = 631,696 B
(`var unityFramework = …`). `wasmMemory` dynamically bound
(`Module["asm"]["Kk"]`, `updateMemoryViews`, `emscripten_realloc_buffer` /
`_emscripten_resize_heap`); **`getHeapMax(){ return 4278190080; }`** VERIFIED in
decompressed framework. `TOTAL_MEMORY/INITIAL_MEMORY/STACKSIZE`: 0 hits.

Catalog/bundles: `settings.json` (`m_buildTarget WebGL`, Addressables 2.4.6,
`m_IsLocalCatalogInBundle false`, `m_maxConcurrentWebRequests 3`);
`catalog.bin` 4,171,048 (quarter MD5 `36ba58cf…` ≠ fullres `b1eb088b…`);
`catalog.hash` 32 chars; `strings` on catalog: 70,618 ASCII strings, 330
`.bundle` refs / 330 unique, 0 `StreamingAssets` / 0 `aa/WebGL` hits →
**bare filenames resolved against `{RuntimePath}/WebGL`** VERIFIED.

Save layer: IDBFS (`Module.__unityIdbfsMount`, MEMFS walk, `syncfs` flush);
AES-256-ECB `ssSave.*` + Weaver's Tools panel + IDB autocopy hook (all
load-bearing tooling, §13).

Harness extras: `RENDER_SCALE=0.75` DPR clamp, 1 Hz wasm-heap/JS-heap/fps/
render-size overlay, `unityShowBanner`→`ssTrackBanner`, pinkdiag arm
(`window.__toolPinkDiag.arm(canvas)`), `pause-on-blur.js` (wraps
`Module.preMainLoop` + `dynCall_vi` setInterval driver).

---

## 6. Build configuration

- Unity version: UNKNOWN (no `UnityVersion` string in loader/framework; only
  docs URL `6000.0` + `hasWasm2023` flags). Do not cite a version.
- Backend: IL2CPP/WASM (evidence: `Module.print/printErr` routing, `dynCall_vi`,
  stripped wasm with no method-name mapping, reference `Assembly-CSharp.dll`
  decompile). No Unity project/csproj/toolchain in repo; full rebuild NOT
  available.
- Memory (VERIFIED, two independent sources): wasm memory section min 2048 MB /
  max 4080 MB, growth enabled (OOM report parsing `w-pt.wasm.unityweb`); shipped
  framework `getHeapMax() = 4278190080 B` = 4080 MiB; `crashtrack.js HEAP_MAX`
  identical; inner `GL_2GB_LIMIT = 2147483648` framework addressing gate.
  Wording rule: "configured max 4080 MiB address space; historically OOMs near
  ~3.58 GB used + 256 MB save alloc" — never "requires 4080 MB".
- Renderer: WebGPU primary (Pink tracer hooks `navigator.gpu`, pipe 12816
  capture), WebGL fallback probed. `preserveDrawingBuffer:false`,
  `powerPreference:2`.
- Compression: `.unityweb` gzip served raw; bundles LZ4 (`packer='lz4'` on
  every pipeline save); uncompressed scratch repack grew one bundle 69→297 MB
  (proves size delta ≠ corruption).
- `m_AddressablesVersion 2.4.6`, `m_maxConcurrentWebRequests 3`,
  `m_CatalogRequestsTimeout 0`.

---

## 7. Asset/bundle architecture

- Active: **165 `.bundle` in `StreamingAssets/aa/WebGL/`, 1,274,826,166 B**
  (VERIFIED by `os.listdir`+sizes). Top-10 (bytes): hornet_scenes 345,499,060;
  cinematics 228,270,727; collections 137,842,600; sprites-scenery 87,150,379;
  prefabs 69,272,522; animations-hornet 54,648,637; animations-props 49,597,896;
  fonts 38,290,513; sprites-hornet_bosses 26,083,673; sprites-hero 18,025,611.
- Fullres live `WebGL/`: 165 bundles (1,784,580,822 B) + 1 `.bak415`
  (415,057,003); same 165 names as quarter (set-diff: only-in-fullres =
  `[*.bak415]`, only-in-quarter = `[]`). `WebGL_orig_full/`: 165 bundles,
  2,735,464,706 B.
- Naming: `packed-<group>_assets_all_<hex>.bundle`; catalog uses bare names.
- Dependencies: scene bundles reference cross-bundle textures (C# downscaler
  loads sibling bundles for refs; Python passes exclude scene-referenced
  textures). No runtime backup refs.
- VideoClip: 26 `.webm` in quarter (LFS); fullres index template cites 100-part
  `WebGL.zip` + 1986.64 MB (CDN legacy, not the quarter path).
- Nesting invariant VERIFIED: game loads **only** `StreamingAssets/aa/WebGL/`;
  `catalog.bin` in `aa/` root; entries carry no directory prefix.

---

## 8. Build/downscale pipeline

No runner/manifest; order below is reconstructed from headers, comments, and the
Sept-16 produce→prove→deploy chain. All UnityPy builds share: threshold-select
→ Lanczos → mult-of-4 snap → format-preserving re-encode → sprite-rect co-scale
→ PPU/pivot untouched → scene-referenced exclusion guard.

| Script | Input → Output | Purpose | Destructive? | Validation |
|---|---|---|---|---|
| `build/build_char_half.py` | ORIG → `build-workspace/WebGL_charhalf` (18-bundle allowlist, 0.5x, thresh 1024) | hero/combat bundles | staged | `validate_charhalf.py` gates A/B/C |
| `build/build_collections_quarter_test.py` | ORIG → `scratch-bundles/collections_quarter_test.bundle` (0.25x) | DIAGNOSTIC: prove collections = playable Hornet | scratch | visual A/B |
| `build/build_extra_safe.py` | ORIG → `extra_safe_out` (cutscene/scenery/UI 0.25x, effects 0.5x, foreign fonts→4×4) | safe bulk | staged | none in-file |
| `build/build_scenery_props_quarter.py` | ORIG → `scenery_props_out` (2 bundles, 0.25x, thresh 2048; CRCs pre-zeroed) | scenery+props | staged | `validate_scenery_props.py` |
| `build/compress_bundle.py` | `<uncompressed>` → `<compressed>` argv | generic LZ4 repack | new file | prints size |
| `build/downscale_all_csharp.py` | ORIG → `WebGL_scenetex_test` via `dotnet run downscale 0.25 1024`, skip `scenes-/audio-`, then compress | orchestrator for non-scene bundles | test dir | rc-check only |
| `build/downscale_heavy_assets.py` | ORIG → `WebGL_fix` (`*bosses/*npc/*textures*`, 0.25x, thresh 4096) | heavy bundles | staged | none |
| `build/downscale_remaining_safe.py` | ORIG (+LIVE UI scan) → `WebGL_fix` (UI 1.0x / player-visible 0.5x / else 0.25x) | conservative remainder | staged | none |
| `build/find_ui_textures.py` | ORIG (+LIVE) → stdout | read-only UI classifier | read-only | N/A (survey) |
| `build/fix_all_uvtransforms.py` | LIVE+ORIG → `WebGL_fix` | co-scale FullMesh `uvTransform` to downscaled textures | staged | none |
| `build/fix_collections_quarter.py` | LIVE → `WebGL_fix` (4 PathIDs ×0.25 rect) | crest-icon rect fix | staged | prints FOUND |
| `build/generate_scene_map.py` + `map_scene_sprites.py` | ORIG+LIVE, argv bundle → argv JSON | per-texture scale maps for scenes | JSON only | none |
| `build/restore_all_ui_textures.py` | LIVE+ORIG → `WebGL_fix` (Phase1 textures, Phase2 sprites) | UI restore | staged | none |
| `build/strip_audio.py` | LIVE `packed-audio-*` → `audio_stripped_out` (zero Offset/Size, empty stream, LZ4; ~430 MB saved) | silence build | staged (caller swaps + nulls CRCs) | prints MB |
| `catalog/patch_catalog_quarter.py` | `WebGL_fix` vs ORIG diff → `aa/catalog.bin` **in place** (backup `.orig` once) | null LE CRC (`find(name)+68`, `<I 0`) | **destructive to live catalog** (idempotent) | warns on miss/bounds |
| `catalog/patch_crest_animator.py` | LIVE prefabs → `WebGL_fix/<basename>` (PathID 531520662743900665 `m_UpdateMode=2`) | crest one-shot fix | staged | ERROR if missing |
| `catalog/tools_pink_close_teardown_patch.py` (2026-09-16) | LIVE menu_title → `WebGL_fix/<basename>` (FSM MB 16592, 3 close states +1 `CallMethodProper StopSwitchingCrests(false)` on GO 992, EveryFrame=0) | REAL RUNTIME FIX, staged | staged (fail-fast, no write on doubt) | structural asserts |
| `catalog/verify_tools_pink_patch.py` | LIVE vs `WebGL_fix` → stdout+exit | Proves only MB 16592 changed, exact call, prefixes intact | read-only | IS the gate |
| `catalog/deploy_tools_pink_patch.py` | `WebGL_fix/<BUNDLE>` → LIVE + catalog in place (backups `pristine-backup/` + `.orig`; aborts if identical) | deploy staged Pink fix | **destructive to live bundle+catalog** (backed up) | sha256 + CRC paths |
| `validate/validate_charhalf.py` | `WebGL_charhalf` vs ORIG | gates: OOB rects / uv<1% / mult-of-4+format | read-only | gates |
| `validate/validate_scenery_props.py` | `scenery_props_out`+ORIG | textureRect in-bounds ±1px | read-only | OOB count |
| `validate/audit_collections_quarter.py` | LIVE vs ORIG | mismatch + FullMesh UV audit (motivated crest-icon fix) | read-only | report lists |
| `SceneDownscale/Program.cs` | scene bundles (`roundtrip/scan/downscale/applyjson/api`) | scene downscaler (UnityPy corrupts scenes; C# is faithful) | per-invocation | byte-faithful roundtrip proof |

Stale-path warning: older catalog scripts hardcode
`C:\Users\hiept\silksong\…`; the Sept-16 trio uses `D:\silksong\…`. Verify paths
before running anything.

```text
WebGL_orig_full (ORIG, pristine)
  ↓  build/*.py + SceneDownscale (+ uv-fix, strip-audio)
build-workspace/WebGL_fix/ (staged)
  ↓  patch_catalog_quarter.py / deploy_tools_pink_patch.py (CRC null)
quarter aa/{WebGL/,catalog.bin} (deployable)
  ↓  validate/*.py + playtest
done
```

---

## 9. Native/reference material

- `windows-exe/`: real native game (`Hollow Knight Silksong.exe` 2026-03-25,
  `UnityPlayer.dll`, `_Data/{Managed,Plugins,Resources,StreamingAssets}`,
  OST FLAC+MP3). Use as **behavioral oracle** for native-vs-Web divergence
  (e.g. crest works in exe, repros upstream in Web). Do not modify,
  redistribute, or treat its binaries as patch sources.
- `reference/decompiled-src/` (5079 `.cs`: TeamCherry, HutongGames.PlayMaker +
  Actions + Ecosystem, InControl, TMProOld…): ILSpy/dnSpy-style decompile of
  `Assembly-CSharp.dll`. Good for static FSM/C# logic (e.g. `DoEquipAnim`
  scaled-vs-realtime branch, `SilkSpool.DrawSpool` single-caller, crest
  `OnPaneEnd 303-327`). **Reconstructed, not original source**; absence in C#
  ≠ absence in serialized PlayMaker data.
- `reference/decompiled-csharp/ExportedProject` (AssetRipper export):
  serialized-asset + `Library/PackageCache` Unity-package docs (ignore the
  ~400 package `.md` in searches). Good for prefab/FSM/PPtr ground truth.
- `orig/Hollow-Knight-Silksong/`: upstream webport template (jsdelivr shape);
  useful only for boot/delivery archaeology, not gameplay logic.
- `C:\Users\hiept\hkwebport` (HK comparator, cited in root handoff): different
  engine/pipeline; Grimm intro wedge is a failure-family analogy only, not a
  same-pipeline control.

---

## 10. Runtime compatibility modifications

| Modification | Location | Purpose | Status | Root cause known? |
|---|---|---|---|---|
| Crest `FINISHED` nudge (`Crest Get Shrine`) | `anim-trace.js:193-234`, `save-ui.js` Unstick | advance dropped tk2d-completion `[Bind]` | manual workaround, active | NO (workaround; vulnerability confirmed, natural ordering unconfirmed) |
| Spool `FINISHED` watchdog 2 s (`Spool`) | `anim-trace.js:236-295` | self-heal `Appear Anim` wedge | auto, active, OOM-aware skip | NO (same class) |
| Arena wall watchdog 2 s (`Crumble Gate` ×2) | `anim-trace.js:297-316`, `?noarena=1` opt-out | recover dropped wall callback | validated 2026-09-10, active | PARTIAL (PFSM-COMPLETION-WINDOW JK confirmed for Bone_01) |
| Tools-Pink close teardown (+1 `StopSwitchingCrests(false)` ×3 states, MB 16592) | menu_title bundle (dirty, −24 KB) + `pipeline/catalog/tools_pink_*.py` | terminate stranded crest-switch writes at close | deployed, **uncommitted**, needs playtest verdict | STRONG (lifecycle race), runtime proof pending |
| Crest animator `m_UpdateMode=2` | packed-prefabs (PathID 531520662743900665) + `patch_crest_animator.py` | tick equip anim under `timeScale=0` | July bundle patch, active | YES (pause/clock-domain, ROOT B) |
| Catalog CRC nulling | `catalog.bin` + `.orig`/`.pre_extrasafe` | load modified bundles | load-bearing, active | YES (Addressables enforcement) |
| Audio strip (zero `AudioClip` streams, ~430 MB) | `packed-audio-*` via `strip_audio.py` | fit heap (FMOD errors DROP-filtered in traces) | active | YES (size) |
| Texture downscale + sprite/uv co-scale | all staged bundles | fit 4080 MiB wall | active | YES (size; §16 for quality cost) |
| `RENDER_SCALE=0.75` DPR clamp + heap overlay | `local.html:42-101` | GPU cost + observability | harness-only | N/A |
| Pause-on-blur freeze | `pause-on-blur.js` | avoid background progression | active | N/A |
| Save import/export + autocopy | `save-tools.js`, `save-ui.js`, `ss-save-autocopy.js` | recovery/safety tooling | active | N/A (tooling) |

Rejected/removed: `Tween Tool.Cancel()` pink watchdog (reverted 2026-09-11
after live fetch + repeated Cancel failed to clear coral).

---

## 11. Known bugs

### Tools / coral overlay (OPEN, highest JS-track priority)

**Observed:** exact persistent coral `#ec837a` after red-tool equip /
inventory close; world corrupt below healthy HUD/inventory; develops under open
inventory; stable; not DOM/CSS; renderer WebGPU (pipe 12816, n=12, blend
one/one-minus-src-alpha, coral quad 126.5625×132.8125 into world RT →
composite; prior capture lost buf44 bytes).
**Repro:** equip red tool, close inventory, observe world (delayed onset,
near-abrupt collapse over ~1 sampling interval per profiler trace).
**Verified:** 12 runtime facts in quarter `HANDOFF.md` §9; layering proof
(world→CORAL→HUD→canvas); ScreenFlash disproven (colors ≠ coral, auto-fades);
`Tween Tool` direct owner DEAD by geometry; post-pink Cancel ineffective.
**Hypotheses:** in-flight `ModeSwitchSequence` post-close writes (STRONG,
deployed teardown targets it); `EaseSpriteColor` in Hud Canvas MB
9056051900054135289 (UNPROVEN, A–E gated); RT/scaler fallback scan pending.
**Ruled out:** crest-owner, ToolHudIcon direct, DOM/CSS, context-loss, shared
material alias, `Shader.SetGlobalColor`, ScreenFlash holder.
**Workaround:** deployed close-teardown bundle patch (uncommitted) + pinkdiag
profiler/tracer suite.
**Evidence:** `tool-pink-diag.js`, `crest-switch-guard.js` + 308-line test,
`pipeline/catalog/tools_pink_*.py`, profiler trace (#03 transition at t=1551).
**Next:** playtest the deployed bundle verdict; repair tracer to verifier READY
(real readback + async drain + completeness + ordered first-coral +
classifier + mock session) then one human capture.

### Crest stall (MITIGATED, ROOT B separate)

**Observed:** crest equip animation loops, UI deadlocks with input alive.
**Verified:** `DoEquipAnim` scaled (`WaitForSeconds`) vs unscaled
(`WaitForSecondsRealtime`) branch + `timeScale=0` inventory pause = deadlock;
bundle patch `m_UpdateMode=2` + JS `FINISHED` nudge both exist (old README
"JS-only, no bundle edits" is OBSOLETE).
**Hypotheses:** none outstanding on mechanism; residual risk is only whether
both mitigations compose (no report they conflict).
**Next:** none unless regression; keep Unstick button.

### Grimm (ANALOGUE, no Silksong code evidence)

**Observed (HK webport):** Troupe Master Grimm intro wedge — present/hittable,
hidden/inert, expected completion chain stalled. **Verified:** failure shape
only. **Next:** use as Root-A design analogy; no Silksong Grimm bundle work
authorized (zero `Grimm`/`GODS_GLORY` code hits in quarter).

### Widow (CLOSED)

Bind ceremony loop/stall; owner `Spinner Boss`/`Control`; manual `Continue
Widow Bind` recovery works; user-validated (3 presses normal). Do not reopen;
use as Root-A control. Reconciliation of widow-worktree recovery buttons into
canonical tree still owed before deploy.

### GMS / Grand Mother Silk (RECOVERY EXISTS, reconcile pending)

Bind states 1–4 callback-only paths; Final Bind timed fallback = negative
control; historical `ssGmsNudge` implementation in widow worktree. Keep
recovery; do not remove until systemic fix validated.

### OOM (STRUCTURAL, §12)

Save-time 256 MB `Serialization` alloc fails at ~3.58 GB used. No loader/HTML
fix; needs steady-state heap < ~3 GB, wasm64/Memory64, or chunked
serialization (upstream asks).

### Save problems (TOOLING-MITIGATED, §13)

Failures are memory failures presenting as save failures (not IndexedDB);
import/export + autocopy + rollback discipline is the safety net. Prior
`shared.dat` overwrite + wrapper-import `NullReference` bugs fixed by
slot-safe rewrite.

### Act3-like dark/greyscale world (OPEN)

Most/all Shellwood (zone 4) + Choral Chambers (zone 6) dark while save UI
`Act3` (=`blackThreadWorld`) false. SURFACE/mapZone-39 ordering defect real
(BlackThread entry first-wins) but only two zone-39 CABs (Cradle) → killed as
area-wide cause. Zone 4 has no BlackThread entry at all; zone-6 deltas small.
`ss-act3-probe.js` insufficient for live mapZone (save `mapZone`/`respawnScene`
stale by design). Next: lights/overlay/fog/postprocess/persistent-camera
third branch; never use saved mapZone as live scene proof.

### Bell station (OPEN, one observation outstanding)

Static graph closed (`Inert→Prompt→RunFSM(payment)→FINISHED→Return Control`
with `SetPlayerDataBool(Unlocked…)` first; receiver waits `BELLWAY UNLOCKED`;
EventRegister fire-and-forget). Fork: A pre-write payment stall (flag false,
rosaries taken?) vs B post-write lost broadcast (flag true, reload heals) vs C
flag-true-still-broken. Next: human reports `FLAG / ROSARIES TAKEN? /
POST-RELOAD WORKS-BROKEN`.

### Silk Spool (PARKED, probe ready)

HUD spool invisible while app responsive; `ss-completion-probe.js` bounded
L3-vs-L6 test (`ssCompletionProbe×2` canvas-hash → `ssCompletionFinish`
exactly-once `FINISHED` to `Silk Spool UI` only). Parked until user naturally
hits a spool; do not manufacture encounters; stop spool watchdog for clean
window.

### White Prompt (OPEN, reuses Pink tracer later)

Yes/No box white, should be black. Source BC3 decodes black in playable +
pristine; UVs/tint/material/lifecycle correct → fault below C#/serialized
layer (upload/transcode/view/bind/sample/fallback). Do not build second tracer.

### Explosion VFX (SOURCE EXONERATED)

Blur = expected 0.5x-resample quality cost; yellow→blue downstream
(runtime tint/particle/shader/GPU), not sampled-source corruption (frame
channel-means clean, prefab/material/shader identity preserved). No blanket
asset restore; selective VFX-adjacent restoration only if quality demands.

---

## 12. Memory/OOM investigation

- WASM heap (VERIFIED): `getHeapMax 4278190080`; wasm section min 2048 / max
  4080 MB growth-on; failure log `ALLOC_DEFAULT used 3589522452 / peak
  3592318668 / reserved 3667077507`, `Trying to allocate 268435456B
  MemoryLabel: Serialization`. Telemetry: `crashtrack.js` 1 Hz + ~60 Hz rings,
  `idbPersistState` save-spike detector (`before→peak/delta/over4080`), crash
  banner + downloadable report; overlay shows wasmHeap/peak/jsUsed/fps/render.
- JS/browser memory (OBSERVED via `performance.memory.jsUsed`, overlay only):
  separate from wasm linear memory; no budget finding recorded.
- GPU/WebGPU memory (UNKNOWN): no allocation accounting; Pink/White/explosion
  faults localize downstream but no VRAM numbers exist.
- Asset residency (PARTIAL): ~45k live objects at failure; `Unloading 7690
  unused Assets` line precedes OOM; no per-bundle residency table.
- Temporary allocations (KNOWN): 256 MB contiguous save-serialization slab +
  LZ4/gzip decompression buffers (scratch repack 69→297 MB uncompressed) +
  `SendMessage` wasm marshaling (watchdogs skip ticks mid-save for this reason).
- Save-time allocations (§13): the 256 MB slab is the killer; fragmentation can
  refuse it even with paper headroom.
- Open questions: what retains memory pre-OOM (unload coverage?); are bundles
  ever unloaded (`Resources.UnloadUnusedAssets`/Addressables policy
  unmeasured); WebGPU allocation contribution; fragmentation vs absolute used;
  managed-vs-native split; GPU-side residency.

---

## 13. Saving architecture and problems

Lifecycle: game serializes save (256 MB slab) → writes MEMFS `/idbfs/userN.dat`
(AES-256-ECB: `[22-B header][varint][base64(AES(json))][0x0B]`, key
`UKu52ePUBwetZ9wNX88o54dnfKRu0T1l`, PKCS7) → `syncfs` flushes MEMFS→IndexedDB
(`idbPersistState` truthy during flush) → reload reads back. `shared.dat`,
`Restore_Points`, `*.bak` excluded from slot tools.

Tooling: `save-tools.js` (`ssSave.list/read/download/downloadRaw/import`,
slot+twin write, unwraps `{data}`/`{saveGameData}` → re-encrypts bare
`{playerData}`); `save-ui.js` Weaver's Tools (slot picker, file+drop+text
import, Unstick nudge, 2.5 s idle/corner trigger); `ss-save-autocopy.js` (IDB
hook → clipboard + paste-box + toast, 800 ms twin dedupe).

Problems, separated: **generation** (OOM in serializer, §12) vs **virtual FS**
(none found) vs **IndexedDB/sync** (none found; never the observed cause) vs
**flush behavior** (sub-second spike missed by 1 Hz sampler → v2 hires ring) vs
**import/export** (safety mechanism, slot-safe after two fixed bugs) vs
**rollback/corruption** (no verified corruption case; rollback = re-import
known-good JSON) vs **page-close** (clean `pagehide/beforeunload` sets
`endedReason`; absent = hard crash on next load) vs **quota** (Azure/offline
quota checks exist; no quota-attributed save failure recorded).

---

## 14. Diagnostics available

| Tool | File | Usage |
|---|---|---|
| Bind recorder + nudges + spool/arena watchdogs | `anim-trace.js` | console `ssAnimReport()/ssAnimClear()/ssNudge()/ssSpoolWatchdog(false)`; `?noarena=1` |
| OOM telemetry | `crashtrack.js` | automatic; banner + downloadable report after crash reload |
| Save console tools | `save-tools.js` | paste once → `ssSave.list/read/download/import` |
| Weaver's Tools panel | `save-ui.js` | corner/idle → Export/Import/Unstick |
| Save autocopy | `ss-save-autocopy.js` | automatic clipboard on bench/Save&Quit; `__ssAutoCopy` API |
| Pink census/sample/profiler/tracer | `tool-pink-diag.js` | `?pinkdiag=1` census+sample, `?pinkprof=1` (21 tries/16 s), `?pinktrace=1` (H/P) + `Tween Tool/Cancel` button |
| Spool L3-vs-L6 probe | `ss-completion-probe.js` | `ssCompletionProbe()×2 → ssCompletionFinish()/ssCompletionEvents()`; stop watchdog first |
| Act3 snapshot | `ss-act3-probe.js` | `ssAct3Snapshot()` while bug visible (save-side only) |
| Blur freeze | `pause-on-blur.js` | automatic |
| Lifecycle mirror | `crest-switch-guard.js` | Node import only (`createLifecycle({fixed})`, `pump()`) |
| Offline staging/packaging | `scripts/prepare-offline.mjs`, `package-shell.mjs` | manifest + `dist/silksong-shell.zip` |
| Azure deploy + guard + IPs | `scripts/deploy-azure.ps1`, `manage-ips.ps1`, `build-workspace/azure-guard/guard-azure-shell.ps1` | markers ssWidowNudge/ssGmsNudge/ssAnimReport/Continue binds |
| Gate server | `gate_server.py` + `tests/test_gate.py` | `GATE_TOKEN/ALLOWED_IPS/GATE_POLICY`, `/healthz` |
| Bundle validators | `pipeline/validate/*.py`, `pipeline/catalog/verify_tools_pink_patch.py` | stdout gates + exit codes |
| Existing logs | `archive/logs/`, `archive/json/`, `archive/parts/`, `archive/*png*/` | historical captures; do not treat as current |

---

## 15. Validation system

- `validate_charhalf.py`: gates A (textureRect in-bounds), B (FullMesh uv ==
  orig×factor <1% err), C (mult-of-4 + format unchanged) on `WebGL_charhalf`.
- `validate_scenery_props.py`: textureRect in-bounds ±1px for the 2 rebuilt
  bundles (cross-bundle dims from ORIG overridden by outputs).
- `audit_collections_quarter.py`: LIVE-vs-ORIG mismatch + UV audit (motivated
  `fix_collections_quarter.py`).
- `verify_tools_pink_patch.py`: fail-closed Pink gate (only MB 16592 changed,
  +1 action/state decoding to exact `StopSwitchingCrests(false)`, prefixes
  intact, re-parse; exit 0/1).
- `tests/anim-trace-watchdog.test.cjs` (82 lines, 4 pass): real `vm` run,
  exact bridge-call asserts incl. `?noarena=1` behavior (dirty, updated).
- `tests/crest-switch-teardown.test.cjs` (308): buggy-vs-fixed mirror,
  resurrection-write filter (untracked, new).
- `tests/tool-pink-diag.test.cjs` (1991 lines, 65 pass): census/sample/prof/
  trace incl. rejected `Tween Tool/Cancel`.
- `tests/ss-act3-probe.test.cjs` (140): inertness + forbidden-token scan.
- `tests/ss-completion-probe.test.cjs` (226): isolation/refusal/exactly-once;
  bans arena/Widow/Crest/Pink/storage tokens.
- `tests/offline-core.test.cjs` (472), `prepare-offline.test.mjs` (343),
  `package-shell.test.mjs` (117), `offline-browser.mjs` (505, CDP Edge/Chrome),
  `tests/test_gate.py` (90).

---

## 16. Important experiments already performed

- Collections quarter rebuild (single-bundle 0.25x): proved collections =
  playable-Hornet source (diagnostic, kept as script).
- Crest animator `m_UpdateMode=2` + equip playtest (ports 8260/8259): VERIFIED
  fix for pause deadlock (bundle patch stands).
- Crest `FINISHED` nudge from FSM dump (9 guessed names → real `Crest Get
  Shrine`): works; silently-advancing class established.
- Spool watchdog + arena (`Bone_01`) watchdog: user-confirmed 2026-09-09/10.
- `Tween Tool.Cancel()` pink watchdog: FAILED live test 2026-09-11, reverted
  (`4bd5957`); do not repeat.
- White Prompt BC3 source decode (playable + pristine both black): killed
  source-corruption theory.
- Explosion 7-texture sample: no repeatable downscale-corruption rule; blur =
  cost, blue = downstream.
- SURFACE ordering proof (2 zone-39 CABs) + zone census: killed as Shellwood/
  Choral cause; kept as latent bug.
- Saved-vs-live mapZone validity check: saved fields stale by design; killed
  as live-scene evidence.
- Scratch PlayMaker action-swap + insertion roundtrips: PASS (capability, not
  runtime correctness); validator ~30 checks PASS; census (519/401 PlayWE,
  156/136 Watch V1 finish-only; ≤9% transformable under strict rules).
- HK comparator sweep: different pipeline verdict; Grimm wedge kept as analogy.
- Offline split + PWA/manifest + branding purges (Sept 4–5 commits): shipped
  shell/Blob shape; Azure behind canonical tree (do not deploy pre-
  reconciliation).

---

## 17. Current evidence versus hypotheses

### Established / strongly verified

- Raw-gzip `.unityweb`, no `Content-Encoding` (server + loader + both HTML
  entries + fullres parity).
- 165 active bundles / 1,274,826,166 B; bare-filename catalog resolution;
  no runtime backup refs; Build identical quarter↔fullres, catalogs differ.
- `getHeapMax 4278190080` + wasm 2048/4080 growth-on + save-time 256 MB
  `Serialization` OOM signature.
- Crest pause/clock-domain mechanism + `m_UpdateMode=2` remedy (ROOT B).
- `FINISHED`-advances-stuck-FSM class (crest/spool/arena) + safety shape
  (unhandled in resting states); Bone_01 wall validation.
- Pink layering (world-corrupt/HUD-healthy), exact coral, delayed abrupt onset,
  WebGPU pipe-12816 first-capture facts; killed owners list (§11).
- Tools-Pink close-race lifecycle defect (three routines survive close,
  Update gated, Setup stops nothing) + staged teardown patch + verifier.
- Saved mapZone staleness; SURFACE defect reality + non-causality for current
  symptom; Bell static graph; spool static graph; decompile provenance limits.

### Unverified / working hypotheses

- ROOT A unsafe `=`-assignment callback ownership as the natural cause of live
  stalls (vulnerability + breadth STRONG; exact natural overwrite ordering in
  any single stalled enemy UNCONFIRMED; first serialized swap test =
  safety/equivalence, not causal proof).
- Tools-Pink teardown as the sufficient production fix (STRONG lifecycle case;
  runtime verdict pending playtest).
- `EaseSpriteColor` (MB 9056051900054135289) as Pink owner (UNPROVEN, A–E
  gated); RT/scaler fallback class (UNSCANNED).
- Act3 third mechanism (lights/overlay/fog/postprocess/persistent camera):
  UNKNOWN.
- Bell fork A/B/C: UNKNOWN until `FLAG / ROSARIES / POST-RELOAD` observation.
- Spool L3-vs-L6 split: probe cannot resolve delegate internals; targeted
  FINISHED→resume proves signal-path failure only.
- White Prompt upload/transcode stage; explosion tint path; per-scene Pink
  reachability beyond red tools.

---

## 18. Highest-priority unanswered questions

1. Is Bone Goomba `Emerge` finite/Once (tk2d library wrapMode)? Gates S4→S2.
2. Can one unsafe action be swapped for shipped coexist-safe
   `Tk2dPlayAnimationWait` with exact semantics + isolated delivery without
   touching canonical bundle/catalog/Azure?
3. Does the deployed Pink teardown clear coral in two clean red-tool repros
   with controls correct?
4. What retains memory pre-OOM; are bundles ever unloaded; WebGPU share?
5. Does any bug reproduce in fullres Web (`fullres-source` local)? **UNVERIFIED
   for every bug family** — the native→fullres-Web vs fullres→quarter split
   has never been run.
6. Does IL2CPP stripping alter PlayMaker/tk2d behavior vs native?
7. Where does native/Web execution first diverge per bug (needs paired traces)?
8. Are save failures ever persistence (not memory) failures? None observed yet.
9. Is WebGPU involved in the coral transition (tracer-gated)?
10. Bell: flag/­rosaries/­reload triple? Spool: L3 vs L6? Act3: which
    cross-scene mechanism? White: which upload stage?

---

## 19. Recommended investigation order

1. Narrow tk2d clip lookup for `Emerge` (read-only; §10 Root-A template in root
   handoff). If finite → correct-gate reviewer → Temp isolation dry-run
   (LZ4-correct recompress, hash, override method, catalog/canonical untouched
   proof) → one bounded builder safety/equivalence contract. If looping →
   next strict S4 candidate; never weaken validator.
2. Playtest deployed Pink bundle (two clean repros + controls); if clears →
   verifier + permanent-fix contract; if persists → kill teardown as
   sufficient cause, continue EaseSpriteColor A–E then RT/scaler scan.
3. Let separate Pink track repair tracer to READY; then one human capture.
4. Fullres-Web repro sweep for crest/spool/arena/pink/act3 (decides
   native→fullres vs fullres→quarter ownership for all future work).
5. Act3 third-branch read-only scan (lights/overlay/fog/postprocess/camera).
6. Collect Bell triple observation; run Spool probe on next natural encounter.
7. Read-only worktree reconciliation audit → bounded builder integration
   contract → verifier → only then Azure deploy (guard must enforce canonical
   root + branch + HEAD + markers + manifest hash + bundle origin).
8. No mass transforms, blanket Wait fallbacks, global FINISHED broadcasts,
   generic polling, or broad bundle rewrites at any step.

---

## 20. Historical timeline

- 2026-03-23–26: `orig/` template commits (placeholder messages) + native exe
  build 2026-03-25 (exe/Player timestamps).
- 2026-06-10: fullres `Build/` + `settings.json` + `catalog.hash` shipped;
  `silksong-save-oom-report.md` (save OOM root-caused to wasm32 wall; wasm
  2048/4080).
- 2026-06-13/18: fullres `local.html`/`run_game.py` harness.
- 2026-07-05/06: crest static diagnosis + bundle patch (`m_UpdateMode=2`) +
  `docs/handoff.md` asset-mod log (UV rescale, 0.25x bosses/npc/textures,
  CRC nulling; in-deploy `WebGL_fix/`, `C:\…` paths).
- 2026-07-07/08: `_pre_*` snapshots; `SceneDownscale/Program.cs` (C# canary).
- 2026-07-18/19: pipeline `.py` mtimes; `orig` README; outer README (now
  superseded); `silksong-game-quarter.zip` snapshot 2026-07-20.
- 2026-08-12: `7f5b1b6 Replace with working using Git LFS` (origin/main).
- 2026-08-18: hybrid free-tier split plan (SS+HK, now historical).
- 2026-08-20: workspace file-copy stamp (most outer dirs).
- 2026-09-04: offline-first design + streaming cache core + Azure split deploy
  + PWA/cookie/branding commits (11 commits).
- 2026-09-05: manifest purge.
- 2026-09-09: arena wall fix `9a77dc9` + Bone-01/PFSM specs + watchdog plan.
- 2026-09-10: arena playtest validation + pink-screen plan/spec.
- 2026-09-11: pink tween watchdog added `2c87751` then reverted `4bd5957`
  (live test failed).
- 2026-09-14–16: widow worktree docs; Tools-Pink teardown trio + pristine
  backup (2026-09-16 17:36–17:38).
- 2026-09-17: canonical HEAD `a53346c` (agent/skill tracking); azure-guard
  16:36.
- 2026-09-19: worktree-copy stamp across quarter; root `handoff.md` systemic
  promotion (ROOT A/D, Widow closed); `.gitignore` +Build/StreamingAssets
  15:24.
- 2026-09-20: this audit (no code changes; docs only).

---

## 21. Things future agents must not assume

- Do not assume the old (pre-2026-09-20) README was correct — it was ~2 months
  stale (JS-only crest claim, missing offline/Root-A/Pink-teardown/worktrees).
- Do not assume every backup is runtime-relevant — none are referenced.
- Do not assume `WebGL_orig_full/` == `originals/WebGL_prefix_backup/` —
  they differ by ~0.95 GB with no manifest.
- Do not assume visible pink = shader bug, every stall = timing, save failure
  = IndexedDB, or 4080 MiB = all usable (fragmentation + 256 MB contiguity).
- Do not assume decompiled C# is original source, or that C# absence disproves
  serialized PlayMaker presence.
- Do not assume quarter modifications caused any bug — fullres-Web repro has
  never been run for any family.
- Do not assume saved `mapZone`/`respawnScene` = live scene, or that a second
  inventory close caused (vs exposed) coral.
- Do not assume `Tween Tool`/crest-owner/ToolHudIcon/ScreenFlash theories are
  alive — all dead by evidence.
- Do not assume branch/HEAD/docs agree — verify `branch/show-current`,
  `rev-parse HEAD`, `status --short`, `diff --check` every session; quarter
  `HANDOFF.md`/`AGENTS.md` still cite `feature/silksong-offline @4bd5957`
  behind root `handoff.md` (`…-widow-webport-rootcause @a53346c`).
- Do not assume `E:\…`/`C:\Users\hiept\silksong\…` paths in old docs resolve —
  canonical is `D:\silksong\…` (WSL `/mnt/d/silksong/…`).
- Do not assume `docs/gemini-fix-plan.md` exists — cited by old README, absent.
- Do not assume the tree is clean — it is dirty by design; never
  reset/clean/stash/restore/checkout/add/commit/push unasked.

---

## 22. Safe starting point for next agent

1. Read root `handoff.md` §§0–4 + this summary §1 (incremental deltas only
   afterward; do not regenerate full summaries).
2. `cd silksong-game-quarter`; verify `git branch --show-current`
   (`feature/silksong-widow-webport-rootcause`), `git rev-parse HEAD`
   (`a53346c…`), `git status --short`, `git diff --check`; snapshot dirty tree
   as protected; remain read-only unless human switches to builder.
3. Run: `python ss.py` → `http://127.0.0.1:8250/local.html` (Chrome/Edge,
   WebGPU). Keep `?pinkdiag=1`/`?pinkprof=1`/`?pinktrace=1` off unless on the
   Pink track; use `?noarena=1` only for arena A/B.
4. Current tasks: (a) Root-A `Emerge` finite-proof → reviewer → isolation
   dry-run; (b) playtest deployed Pink bundle; (c) await Bell triple + natural
   Spool; (d) reconcile worktrees before any deploy.
5. Scratch in `/tmp` (or `C:\Users\hiept\AppData\Local\Temp\opencode`);
   never mutate bundles/catalog/saves/Build; never add `Content-Encoding`;
   never wholesale-copy worktrees; max two investigators + reviewer-gate for
   promotions/causal tests (Pink gates ≠ Root-A gates).

---

## Appendix A. Audit ledger (Phase 16)

- Docs found: outer `README.md`, root `handoff.md` (42 KB, CURRENT),
  `docs/{crest-softlock-findings,handoff,silksong-save-oom-report}.md`,
  quarter `AGENTS.md`/`HANDOFF.md`/`SILKSONG_ORCHESTRATOR_HANDOFF.md`,
  quarter `docs/OFFLINE.md` + 7 superpowers plans/specs, widow
  `WIDOW_HANDOFF.md`/`AGENTS.md`, `orig/` README, ~400 Unity-package `.md`
  (ignored), `azure-final-combined` doc copies (stale duplicates), `.opencode`
  agent/skill/command defs, `.superpowers` execution traces.
- Changed: outer `README.md` (rewritten), `docs/crest-softlock-findings.md`
  (+historical header), `docs/handoff.md` (+superseded header),
  `docs/silksong-save-oom-report.md` (+currency header),
  `docs/PROJECT_SUMMARY_2026-09-20.md` (created, this file).
- Left historical (intentional): `archive/` contents, `docs/handoff.md` body,
  crest body, widow worktree + docs, `azure-final-combined` copies,
  `orig/` README, quarter workflow files (owned by active workflow; branch
  lag noted, not edited).
- Contradictions corrected: crest "JS-only/no bundle edits" → both exist;
  bundle/source counts disambiguated (165 bundles vs 200+ files vs 210 assets);
  memory precision (4080 MiB max vs ~3.58 GB failure point); authoritative
  dirs (ORIG vs prefix_backup); stale `E:/`+`C:/` paths; branch/HEAD lag;
  Pink owner (Tween dead → teardown/EaseSpriteColor); missing
  `gemini-fix-plan.md` reference flagged; `.gitignore` Build/StreamingAssets
  hazard flagged; fullres-Web repro gap stated explicitly.
- Timestamp findings: outer copy-stamp 2026-08-20 vs content dates Jun–Sep;
  quarter 2026-09-19 11:22:23 is copy time; pipeline `.py` Jul 18 vs Pink trio
  Sep 16; root handoff Sep 19 newest; zip Jul 20 stale.
- Git findings: outer dir has no git; canonical repo + 2 worktrees confirmed;
  dirty bundle = deployed Pink fix (LFS −24 KB); `diff --check` clean;
  `.gitattributes` LFS explains opaque bundle diffs.
- Unresolved ambiguities: fullres `WebGL/` vs `WebGL_orig_full/` gap;
  `.bak415` + `AddressablesLink/` provenance; `.orig` vs `.pre_extrasafe`
  catalog-copy provenance; Unity editor version; Pink/White/explosion GPU
  stage; all §18 questions.

## Appendix B. Terms

ROOT A = tk2d/PlayMaker completion-ownership; ROOT B = pause/clock-domain;
ROOT D = render-output corruption; PFSM-COMPLETION-WINDOW = persisted-completion
+ dropped-transient-callback desync; FINISHED = PlayMaker completion event;
VERIFIED/OBSERVED/HYPOTHESIS/HISTORICAL/UNKNOWN per task wording rules —
causation claimed only with runtime-tied evidence.
