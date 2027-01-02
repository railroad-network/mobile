#!/usr/bin/env bash
# From a checkout to an emulator with a paired wallet and a balance of 0.00.
# Needs ANDROID_HOME, a JDK, node, python3, rustup, cargo-ndk and the station
# checkout at ../station, at the commit in .station-version. Builds both, boots
# the named emulator without a window and walks the path; if it passes, phone
# and station stay up until Ctrl-C. E2E_STOP=1 ends after the walk instead, and
# EMULATOR_FLAGS= shows a window. E2E_TOUR=1 photographs the screens an empty
# wallet reaches, in each look, and ends.
set -euo pipefail
cd "$(dirname "$0")/../.."

avd=${1:?usage: ci/e2e/local.sh AVD [PORT]}
port=${2:-5580}
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}"
export PATH="$ANDROID_HOME/platform-tools:$PATH" ANDROID_SERIAL="emulator-$port"

pin=$(cat .station-version)
{ [ "$(git -C ../station rev-parse HEAD)" = "$pin" ] && git -C ../station diff --quiet HEAD; } || {
  echo "../station is not the pinned commit $pin, unchanged" >&2
  exit 1
}
refuse_a_taken_port() {
  if adb get-state >/dev/null 2>&1; then
    echo "$ANDROID_SERIAL is already running; give another port" >&2
    exit 1
  fi
}
refuse_a_taken_port

case $(uname -m) in
  arm64 | aarch64) abi=arm64-v8a ;;
  *) abi=x86_64 ;;
esac
node "$(awk '/^yarnPath:/ {print $2}' .yarnrc.yml)" install --immutable
(cd ../station && cargo build --release --locked -p rrn-station)
bash ci/e2e/build.sh "$abi"

read -ra flags <<<"${EMULATOR_FLAGS--no-window}"
refuse_a_taken_port
"$ANDROID_HOME/emulator/emulator" -avd "$avd" -port "$port" \
  -no-audio -no-boot-anim -no-metrics -no-snapshot-save ${flags[@]+"${flags[@]}"} \
  >"${TMPDIR:-/tmp}/e2e-emulator-$port.log" 2>&1 &
emulator=$!
# By its own process id: whatever else answers on the port is not this script's.
stop_emulator() {
  kill "$emulator" 2>/dev/null || true
  wait "$emulator" 2>/dev/null || true
}
trap stop_emulator EXIT

deadline=$((SECONDS + 600))
until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do
  if ! kill -0 "$emulator" 2>/dev/null || [ "$SECONDS" -ge "$deadline" ]; then
    echo "the emulator did not start; see ${TMPDIR:-/tmp}/e2e-emulator-$port.log" >&2
    exit 1
  fi
  sleep 2
done
running=$(adb emu avd name | head -1 | tr -d '\r')
if ! kill -0 "$emulator" 2>/dev/null || [ "$running" != "$avd" ]; then
  echo "$ANDROID_SERIAL is not the emulator this script started" >&2
  exit 1
fi

out=e2e-evidence/path
args=(--keep)
[ -z "${E2E_STOP:-}" ] || args=()
if [ -n "${E2E_TOUR:-}" ]; then
  out=e2e-evidence/screens
  args=(--tour)
fi
rm -rf "$out"
python3 -I ci/e2e/core_path.py --apk e2e.apk --station ../station/target/release/station \
  --out "$out" ${args[@]+"${args[@]}"}
