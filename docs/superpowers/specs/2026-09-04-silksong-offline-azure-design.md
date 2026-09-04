# Silksong offline-first Azure deployment

## Approved behavior

The first visit downloads the entire playable build before starting Unity.
The page shows download progress, checks that every required file is cached,
then displays **Ready offline** and starts the game. After that, the player
can disconnect, enter later areas, watch cutscenes, and reopen the same URL
in the same browser profile without internet while the cached data remains.

This document records the full-download approach approved in chat. It is a
design, not evidence that offline support or the Azure site has been built.

## Existing build and boundaries

- Source: `E:/silksong/silksong-game-quarter`.
- Measured Build directory: 35,703,359 bytes across four files.
- Measured StreamingAssets directory: 1,343,539,355 bytes across 196 files,
  including two backup files that must be excluded from deployment and caching.
- Runtime assets include Addressables catalogs, 165 bundles, and 26 WebM videos.
- `index.html` currently starts Unity immediately and disables its built-in
  IndexedDB download cache. There is no offline service worker.
- `local.html`, the local launcher, game saves, existing source modifications,
  HK, and the proxy are outside the change scope and must be preserved.

## Loading and storage

1. The HTTPS entry page registers a same-origin service worker and waits for
   it to control the page before starting game downloads or loading Unity.
2. A generated release manifest lists each required shell and runtime asset,
   its byte size, and its deployment URL. Its release identifier derives from
   the actual asset contents and deployment configuration, not a manual date.
3. A download coordinator checks available browser storage, requests persistent
   storage where supported, and downloads one large asset at a time. It shows
   completed bytes against the required total and provides a retry action.
   It must not buffer the complete game in JavaScript memory.
4. Only successful, readable responses of the expected length become completed
   cache entries. CORS failures, HTML error responses masquerading as assets,
   truncated downloads, and storage errors must not produce Ready offline.
5. Completed files survive an interrupted attempt. Retrying downloads missing
   or invalid files; it may restart an interrupted individual file. Resuming
   an individual file at a byte offset is not required.
6. Before launch, verify all manifest entries exist in the active release
   cache. A saved completion flag alone is insufficient. Missing entries block
   launch and show a recoverable message instead of starting a partial game.
7. Once ready, start the existing Unity initialization and retain a small
   offline-ready status. Do not add a second Unity download cache: the service
   worker is responsible for serving the cached files, including requests
   whose fetch cache mode is no-store.

If storage is insufficient or offline APIs are unavailable, explain the issue
and do not promise offline play or silently fall back to partial downloading.
Persistence is browser-controlled, not guaranteed. Clearing site data, using
another browser/profile, or eviction requires downloading again. Saves remain
in their existing storage and must never be deleted by asset-cache maintenance.

## Request handling and release consistency

- Cache the canonical clean entry URL, startup scripts, local styles, Build,
  catalog metadata, bundles, and videos. Resolve relative paths under the site
  directory so portable hosting and subdirectory hosting remain possible.
- Use an explicit manifest allowlist rather than caching arbitrary requests.
  Do not cache secret query URLs, unlock endpoints, redirects, error pages,
  server source, backups, diagnostics output, or unrelated applications.
- Cross-origin Blob downloads require readable CORS responses. Do not accept
  opaque responses as verified complete downloads.
- Serve video byte-range requests from complete cached videos, with correct
  partial-response headers. A complete cached file alone does not establish
  that offline video seeking works.
- Keep cached catalog, shell, and bundles from one release together. Do not
  activate a new worker over a running game or delete that game's release.
  A failed update must leave the previous complete release usable offline.
  Cache cleanup is confined to obsolete Silksong asset caches, never saves.
- Leave local.html requests and unrelated client pages outside offline handling.
- Replace the save panel's external font dependency with a local fallback and
  use CSS fallbacks for decorative template images absent from this build.
  These are dependency repairs, not a visual redesign.

## Azure deployment

- Create a separate Silksong app, preferring `project-ss` if the name is free.
  Verify subscription, name availability, existing resources, and F1 capacity
  before any cloud mutation. An unavailable name or free quota is a deployment
  blocker, not permission to rename another app or upgrade a shared plan.
- Keep only the allowlisted shell and approximately 36 MB Build on F1. Put
  runtime StreamingAssets in a separate Silksong Blob container/release prefix.
  Do not reuse, overwrite, or delete HK's container contents.
- Use direct Blob delivery with exact-origin CORS; preserve other applications'
  existing CORS rules when adding the new site's origin. No CDN or Front Door is
  required by this design. Browser caching serves the downloaded copy offline.
  Confirm current storage/transfer pricing before provisioning; do not claim
  the Blob portion is unconditionally free.
- Generate a staging copy with the Azure asset base and matching manifest.
  The working source retains relative asset URLs for other hosts. Validate
  archive paths and size before deployment; never zip the entire repository.
- Serve the worker with a valid JavaScript MIME type and update-friendly cache
  headers. Preserve Unity's existing raw .unityweb compression contract.
- Where cookie authentication is configured, require it for initial online
  enrollment and downloading. Never cache credentials or substitute a cached
  game for an explicit online authentication denial. Offline reopening uses
  the already downloaded local copy: access to that copy cannot be revoked
  while the device is disconnected. Existing HK/proxy authentication is unchanged.
- Use the existing authorized Azure session. Do not print credentials, enable
  basic publishing authentication, reset publishing passwords, add paid tiers,
  or alter the shared App Service plan to work around deployment failures.

## Verification and acceptance

Automated tests cover manifest allowlisting, backup exclusion, staging-only
URL injection, release consistency, byte validation, failed downloads, retries,
quota failures, incomplete-cache detection, and video range handling.

Browser verification must use a fresh profile and the real complete build:

1. Confirm Unity does not start while the asset cache is incomplete.
2. Interrupt the download and retry; completed files must not be redownloaded.
3. Finish downloading, disconnect the network, and start the game from cache.
4. Visit another area, play a cutscene, and reload the clean URL offline.
5. Remove one cached asset and verify readiness is withdrawn until repaired.
6. Confirm the local profiling page and save import/export still function.

Verify the new Azure shell, Blob CORS/MIME headers, and deployed manifest with
small HTTP checks. Keep repeated full-game tests local to avoid unnecessary
F1 traffic and transfer charges. If actual gameplay or offline cutscenes cannot
be exercised, report that limit explicitly rather than claiming full coverage.
