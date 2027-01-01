#!/usr/bin/env bash
# The app's Rust core is built from the commit this file names. GitHub hands out
# any commit by its id, a fork's or an unmerged branch's too, so ask main.
set -euo pipefail

file=${1:-.station-version}
station=${2:-https://github.com/railroad-network/station}
fail() { echo "::error::$1"; exit 1; }

pin=$(cat "$file")
[[ $pin =~ ^[0-9a-f]{40}$ ]] || fail ".station-version must hold one full commit id, not '$pin'"
clone=$(mktemp -d)
trap 'rm -rf "$clone"' EXIT
git clone --quiet --bare --filter=tree:0 --single-branch --branch main "$station" "$clone"
commits=$(git -C "$clone" rev-list main)
grep -qx "$pin" <<<"$commits" ||
  fail ".station-version names $pin, which is not on station's main. Merge the station change, then name the commit main got."
echo "station $pin is on main"
