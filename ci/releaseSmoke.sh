#!/usr/bin/env bash
set -euo pipefail

app=org.railroadnetwork.mobile
passphrase=throwaway-passphrase

fail() {
  echo "::error::$1"
  cat screen.xml 2>/dev/null || true
  adb logcat -d | grep -E 'ReactNative|AndroidRuntime|DEBUG' | tail -n 80
  exit 1
}

centre_of() {
  adb shell uiautomator dump /sdcard/screen.xml >/dev/null 2>&1 || return 1
  adb exec-out cat /sdcard/screen.xml >screen.xml
  python3 -I - "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET

nodes = list(ET.parse("screen.xml").iter("node"))
for attribute in ("content-desc", "text"):
    for node in nodes:
        if node.get(attribute) == sys.argv[1]:
            left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
            print((left + right) // 2, (top + bottom) // 2)
            sys.exit(0)
sys.exit(1)
PY
}

wait_for() {
  for _ in $(seq 60); do
    at=$(centre_of "$1") && return
    sleep 2
  done
  fail "the screen never showed '$1'"
}

tap() {
  wait_for "$1"
  read -r x y <<<"$at"
  adb shell input tap "$x" "$y"
}

adb install "$1"
for keyboard in $(adb shell ime list -s); do
  adb shell ime disable "$keyboard"
done
adb logcat -c
adb shell am start -W -n "$app/.MainActivity"

tap 'Create my wallet'
tap 'Passphrase'
adb shell input text "$passphrase"
tap 'Confirm passphrase'
adb shell input text "$passphrase"
tap 'Continue'
wait_for 'Passphrase unlock'
tap 'Continue'
wait_for 'This is your address'
grep -qE 'rrn1[a-z0-9]{20,}' screen.xml || fail 'no address on screen'
adb shell pidof "$app" >/dev/null || fail 'the app is no longer running'
echo 'the release build started and the library made an address'
