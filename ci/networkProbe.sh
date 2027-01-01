#!/usr/bin/env bash
set -euo pipefail

node ci/probeServer.js > probe-server.log &
server=$!
unlocker=
trap 'kill "$server" $unlocker' EXIT

wait_for_probe() {
  for _ in $(seq 120); do
    adb logcat -d > probe-device.log
    grep -q 'RRN_NET_PROBE DONE' probe-device.log && break
    sleep 1
  done
}

fail() {
  echo "::error::$1"
  grep -E 'ReactNative|AndroidRuntime' probe-device.log | tail -n 80
  exit 1
}

check_probe() {
  grep -o 'RRN_NET_PROBE .*' probe-device.log || true
  grep -q 'RRN_NET_PROBE DONE' probe-device.log || fail 'the probe never finished'
  ! grep -q 'RRN_NET_PROBE FAIL' probe-device.log || fail 'a probe case failed'
}

adb logcat -G 16M
adb logcat -c
yarn android --no-packager
wait_for_probe
check_probe

cat probe-server.log
! grep -q 'REACHED' probe-server.log || fail 'a redirect was followed'
! grep -q 'COOKIE' probe-server.log || fail 'a cookie was stored and sent back'
! grep -q 'RRN_HOSTILE' probe-device.log || fail 'unsigned text reached the device log'
adb shell pidof org.railroadnetwork.mobile > /dev/null || fail 'the app is no longer running'

# The same app again, on a phone that now has a screen lock. Entering the PIN
# authorizes the keystore for a few seconds, so it is entered over and over.
adb shell locksettings set-pin 1234
while true; do
  adb shell locksettings verify --old 1234 > /dev/null || true
  sleep 2
done &
unlocker=$!
adb shell am force-stop org.railroadnetwork.mobile
adb logcat -c
adb shell am start -n org.railroadnetwork.mobile/.MainActivity
wait_for_probe
check_probe
grep -q 'RRN_NET_PROBE WITH A SCREEN LOCK' probe-device.log || fail 'the screen lock was not seen'

# And a third time with the screen lock removed again, which destroys the keys of
# whatever was stored behind it.
kill "$unlocker"
wait "$unlocker" || true
unlocker=
adb shell am force-stop org.railroadnetwork.mobile
adb shell locksettings clear --old 1234
adb logcat -c
adb shell am start -n org.railroadnetwork.mobile/.MainActivity
wait_for_probe
check_probe
grep -q 'RRN_NET_PROBE WITH THE SCREEN LOCK REMOVED' probe-device.log || fail 'the removed screen lock was not seen'
