#!/usr/bin/env bash
# The binding tool's package ships no Cargo.lock, so cargo would choose its crates
# again at every build. This lock is the one in the tool's repository at the tag
# of the installed version.
set -euo pipefail

tool=node_modules/uniffi-bindgen-react-native
lock=ci/uniffi-bindgen-react-native.Cargo.lock

cp "$lock" "$tool/Cargo.lock"
cargo fetch --locked --manifest-path "$tool/Cargo.toml" || {
  echo "::error::cargo could not use $lock. If the tool was updated, replace it with Cargo.lock from the tool's repository at the new version's tag."
  exit 1
}
