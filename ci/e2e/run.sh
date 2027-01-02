#!/usr/bin/env bash
set -euo pipefail
exec python3 -I ci/e2e/core_path.py \
  --apk e2e.apk \
  --station ../station/target/release/station \
  --out e2e-evidence
