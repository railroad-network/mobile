#!/usr/bin/env bash
set -euo pipefail

node ci/probeServer.js > probe-server.log &
server=$!
trap 'kill "$server"' EXIT

adb logcat -G 16M
adb logcat -c
yarn android --no-packager

for _ in $(seq 120); do
  adb logcat -d > probe-device.log
  grep -q 'RRN_NET_PROBE DONE' probe-device.log && break
  sleep 1
done

fail() {
  echo "::error::$1"
  grep -E 'ReactNative|AndroidRuntime' probe-device.log | tail -n 80
  exit 1
}

grep -o 'RRN_NET_PROBE .*' probe-device.log || true
cat probe-server.log
grep -q 'RRN_NET_PROBE DONE' probe-device.log || fail 'the probe never finished'
! grep -q 'RRN_NET_PROBE FAIL' probe-device.log || fail 'a reply was not handled as it must be'
! grep -q 'REACHED' probe-server.log || fail 'a redirect was followed'
! grep -q 'COOKIE' probe-server.log || fail 'a cookie was stored and sent back'
! grep -q 'RRN_HOSTILE' probe-device.log || fail 'unsigned text reached the device log'
adb shell pidof org.railroadnetwork.mobile > /dev/null || fail 'the app is no longer running'
