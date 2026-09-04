# Silksong Webport: Offline Architecture and Deployment Guide

## 1. Overview & Architecture

Silksong runs in modern web browsers via Unity WebGL (WebAssembly + WebGPU/WebGL). The game footprint comprises:
- **Shell**: Web runtime (~36 MB: HTML, JavaScript loaders, WebAssembly binary, WebGL shaders, CSS, telemetry, and gate handlers).
- **StreamingAssets**: Video cutscenes, level bundles, audio, catalog, and binary assets (~1.34 GB across 200+ files).

### Distribution Architecture

To accommodate Azure App Service Free Tier (F1: 1 GB filesystem quota) while keeping operational hosting costs at $0 for compute and pennies for blob storage:

```
[Browser Client]
       |
       +---> [Azure App Service: F1 Free Tier] (project-silksong.azurewebsites.net)
       |     Serves Shell (HTML, WASM, JS, gate_server.py, offline manifest)
       |
       +---> [Azure Blob Storage] (silksongassets42.blob.core.windows.net/silksong-assets/)
             Serves StreamingAssets (WebM cutscenes, AssetBundles) with 206 Range support
```

On first visit, the client downloads and caches all assets into the browser's `CacheStorage`. Once caching completes, the game runs completely offline without any internet connection.

---

## 2. Offline Architecture & Core Components

### 2.1 `offline-core.js` (Engine Core)
- **Zero Third-Party Dependencies**: Native ES Module and CommonJS compatible.
- **Atomic Cache Management**: Downloads assets using streaming byte counters (`TransformStream`), validates size/MIME/content, and writes to `CacheStorage`.
- **Durable Progress**: Distinguishes between network `downloadedBytes` and atomic `completedBytes` (committed to CacheStorage).
- **Video Range Slicing**: Generates `206 Partial Content` slices (`bytes=start-end` or open-ended `bytes=start-`) from cached video Blobs for smooth in-engine WebM playback without network.
- **Cache Integrity & Repair**: Detects missing or corrupted entries and repairs only damaged files.

### 2.2 `sw.js` (Service Worker)
- **Client Pinning**: Pins each client session to an active manifest version (`ss-offline-${version}`) and persists pin mappings in `ss-offline-meta` across worker restarts.
- **Cache Interception**: Intercepts all game asset requests, including `cache: 'no-store'` fetches initiated by the Unity engine.
- **Navigation Fallback**: Network-first navigation that falls back to the complete cached shell only on true offline network errors (preserving gate authentication rejections).
- **Security & Bypass**: Bypasses token queries (`token=`, `__auth=`, `sig=`) and `local.html` so auth gates and local profiling remain uncorrupted.

### 2.3 `offline.js` (Startup Coordinator)
- **Lifecycle Synchronization**: Coordinates Service Worker registration, storage persistence (`navigator.storage.persist()`), manifest loading, and download progress.
- **Startup Gate**: Exposes `window.ssOfflineReady`. Unity WebGL initialization is deferred until all assets are verified in cache and the Service Worker confirms release pinning.
- **Visual Feedback**: Displays downloading progress percentage and an on-screen status badge (`READY OFFLINE`).
- **Interactive Retry**: On network interruption during initial download, displays an interactive retry button to resume cleanly.

### 2.4 `scripts/prepare-offline.mjs` (Staging Pipeline)
- Generates `offline-manifest.json` with SHA-256 hashes, exact byte counts, and server-compatible MIME types.
- Supports two modes:
  1. **Portable Local Mode**: Keeps all URLs relative; outputs a self-contained offline directory.
  2. **Azure Split Mode**: Rewrites `STREAMING_ASSETS_URL` to point to Azure Blob Storage; separates shell files from `StreamingAssets/`.
- Strict allowlisting prevents backup files (`.orig`, `.pre_extrasafe`), source files, and secrets from entering the distribution.

### 2.5 `scripts/package-shell.mjs` (Packaging Pipeline)
- Packages the staged shell into `dist/silksong-shell.zip`.
- Guarantees strictly forward-slash archive entries for cross-platform compatibility with Linux App Service.
- Validates that the zip contains only allowlisted shell files and no bulky `StreamingAssets`.

---

## 3. Automated Test Suite

The project includes automated test coverage spanning unit, staging, packaging, and real browser integration tests:

| Test Suite | File | Tests | Purpose |
| :--- | :--- | :--- | :--- |
| **Offline Core** | `tests/offline-core.test.cjs` | 25 | Streaming cache writes, range requests, MIME checks, retry, quota handling |
| **Staging Pipeline** | `tests/prepare-offline.test.mjs` | 35 | Manifest generation, hashing, path sanitization, Azure asset rewriting |
| **Shell Packaging** | `tests/package-shell.test.mjs` | 4 | Forward-slash validation, allowlist enforcement, bulk rejection |
| **Browser Integration** | `tests/offline-browser.mjs` | 2 | Real Chromium/Edge CDP: first-launch delay, cache completion, 206 video range, secret bypass, repair, retry, and full offline reload |

### Running Tests

```bash
# Run all unit, staging, packaging, and browser tests
node --test tests/offline-core.test.cjs tests/prepare-offline.test.mjs tests/package-shell.test.mjs tests/offline-browser.mjs
```

---

## 4. Azure Deployment Instructions

### 4.1 Prerequisites
- Azure CLI (`az`) installed and authenticated (`az login`).
- Active subscription with resource group `rg-proxy` in `swedencentral`.
- App Service Plan `asp-proxy` (F1 Free tier).
- Storage account `silksongassets42`.

### 4.2 Isolation Guarantee
The deployment script enforces complete isolation from existing Hollow Knight resources:
- Dedicated Web App: `project-silksong` (does not touch `project-hk` or `router-a18255`).
- Dedicated Blob Container: `silksong-assets` (does not touch `hk-assets` or `hk-deploy`).

### 4.3 Preflight Check (Dry Run)
Validate all configuration, Azure resources, staging, and packaging without making any changes to Azure:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/deploy-azure.ps1 -PreflightOnly
```

### 4.4 Live Deployment

Deploy to Azure with combined Method 1 (Secret Token) and Method 2 (IP Allowlisting):

```powershell
# Deploy with Token and auto-detected IP for this device:
powershell -ExecutionPolicy Bypass -File scripts/deploy-azure.ps1 -GateToken "YOUR_SECRET_TOKEN" -AddCurrentIP

# Deploy with manual IP list:
powershell -ExecutionPolicy Bypass -File scripts/deploy-azure.ps1 -GateToken "YOUR_SECRET_TOKEN" -AllowedIPs "86.146.93.91,1.2.3.4"
```

### 4.5 Quick IP Gate Management (Instant updates on this device)

You can view, add, or remove allowed IPs on Azure at any time without redeploying the shell:

```powershell
# Interactive menu (detects current device IP, allows 1-click allowlisting):
powershell -ExecutionPolicy Bypass -File scripts/manage-ips.ps1

# Instant 1-liner to allow this device's current public IP:
powershell -ExecutionPolicy Bypass -File scripts/manage-ips.ps1 -AddCurrent

# Add specific IP:
powershell -ExecutionPolicy Bypass -File scripts/manage-ips.ps1 -Add "203.0.113.5"

# List current allowed IPs:
powershell -ExecutionPolicy Bypass -File scripts/manage-ips.ps1 -List

# Remove an IP:
powershell -ExecutionPolicy Bypass -File scripts/manage-ips.ps1 -Remove "203.0.113.5"
```

---

## 5. Storage, Quota & Browser Limitations

1. **Browser Cache Storage Quotas**:
   - Modern browsers allocate CacheStorage based on available free disk space (typically 10-20% of free disk).
   - Because Silksong requires ~1.38 GB, ensure the client device has at least 5 GB of free disk space.
   - `navigator.storage.persist()` is invoked during startup to request durable storage and prevent automatic browser cache eviction.

2. **Save Game Persistence**:
   - Save data is managed via IndexedDB (`/idbfs`) by Unity's filesystem layer.
   - `save-tools.js` and `save-ui.js` provide manual export/import and auto-clipboard backup so save states are preserved even if the browser clears site data.

3. **Gated Disguise Mode (Method 1 + Method 2)**:
   - When gated, unauthorized visitors receive an authentic Azure App Service 404 page (`404.html`), completely concealing the presence of the game.
   - **Allowed IPs (Method 2)**: Devices matching an allowed IP connect directly without needing tokens or cookies.
   - **Secret Token (Method 1)**: Users on dynamic/mobile IPs unlock full access by visiting `?token=YOUR_TOKEN` once.
   - **Gate Policy**: Defaults to `either` (flexible: allowed IP OR valid token). Can be set to `both` (strict: must be on allowed IP AND have token).
