#!/usr/bin/env bash
set -uo pipefail
status=0
for mode in path screens; do
  python3 -I ci/e2e/core_path.py \
    --apk e2e.apk \
    --station ../station/target/release/station \
    --out "e2e-evidence/$mode" \
    $([ "$mode" = screens ] && echo --tour) || status=1
done
exit "$status"
