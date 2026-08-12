#!/usr/bin/env bash
# Upload the Silksong WebGL build to S3 OR Cloudflare R2 with the EXACT header
# contract that ss.py uses locally:  correct Content-Type, and NO Content-Encoding
# on the gzip .unityweb files (Unity's loader decompresses them itself in JS).
#
# --- AWS S3 ---
#   Prereqs: awscli + `aws configure`
#   Usage:   ./deploy-s3.sh <bucket-name>
#
# --- Cloudflare R2 (CHEAPEST: egress is free) ---
#   Prereqs: awscli + an R2 API token configured as a profile, e.g.
#     aws configure --profile r2      (paste R2 Access Key ID + Secret)
#   Usage:
#     export ENDPOINT="https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
#     export AWS_PROFILE=r2
#     ./deploy-s3.sh <bucket-name>
set -euo pipefail
BUCKET="${1:?usage: ./deploy-s3.sh <bucket-name>}"
S3="s3://$BUCKET"
# If ENDPOINT is set (R2), route every aws call through it. Empty for plain S3.
EP=(); [ -n "${ENDPOINT:-}" ] && EP=(--endpoint-url "$ENDPOINT")
aws() { command aws "${EP[@]}" "$@"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"

echo ">> Pass 1: everything EXCEPT .unityweb (normal files, let sync guess types)"
aws s3 sync . "$S3" \
  --exclude "*.unityweb" \
  --exclude "deploy-s3.sh" \
  --exclude "ss.py" \
  --exclude ".git/*" \
  --delete \
  --content-type-by-extension 2>/dev/null || \
aws s3 sync . "$S3" --exclude "*.unityweb" --exclude "deploy-s3.sh" --exclude "ss.py" --exclude ".git/*" --delete

echo ">> Pass 2: .wasm.unityweb  ->  Content-Type: application/wasm  (NO Content-Encoding)"
aws s3 cp Build/ "$S3/Build/" --recursive \
  --exclude "*" --include "*.wasm.unityweb" \
  --content-type "application/wasm" --metadata-directive REPLACE

echo ">> Pass 3: .js.unityweb  ->  application/javascript  (NO Content-Encoding)"
aws s3 cp Build/ "$S3/Build/" --recursive \
  --exclude "*" --include "*.js.unityweb" \
  --content-type "application/javascript" --metadata-directive REPLACE

echo ">> Pass 4: .data.unityweb  ->  application/octet-stream  (NO Content-Encoding)"
aws s3 cp Build/ "$S3/Build/" --recursive \
  --exclude "*" --include "*.data.unityweb" \
  --content-type "application/octet-stream" --metadata-directive REPLACE

echo ">> Done. Bundles under StreamingAssets/aa/WebGL/ are plain UnityFS (octet-stream is fine)."
echo ">> Point CloudFront's Default Root Object to: index.html"
