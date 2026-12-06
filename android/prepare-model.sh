#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

model=vosk-model-small-de-0.15
digest=b7e53c90b1f0a38456f4cd62b366ecd58803cd97cd42b06438e2c131713d5e43
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
archive="$work/$model.zip"

if [[ -n "${VOSK_MODEL_ARCHIVE:-}" ]]; then
  cp -- "$VOSK_MODEL_ARCHIVE" "$archive"
else
  curl --fail --location --silent --show-error --retry 3 --max-time 150 \
    "https://alphacephei.com/vosk/models/$model.zip" -o "$archive"
fi
printf '%s  %s\n' "$digest" "$archive" | sha256sum --check
unzip -q "$archive" -d "$work"
printf '%s\n' "$digest" > "$work/$model/uuid"
mkdir -p app/src/main/assets
rm -rf -- "app/src/main/assets/$model"
mv -- "$work/$model" app/src/main/assets/
