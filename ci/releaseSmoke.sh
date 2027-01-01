#!/usr/bin/env bash
set -Eeuo pipefail
trap 'echo "::error::the check could not run: $BASH_COMMAND failed"' ERR

app=org.railroadnetwork.mobile
passphrase=throwaway-passphrase

fail() {
  echo "::error::$1"
  cat screen.xml 2>/dev/null || true
  adb shell logcat -d | grep -E 'ReactNative|AndroidRuntime|DEBUG|ANR in|Reason:' | tail -n 80 || true
  exit 1
}

# The logs are read whole before they are searched. With pipefail, a grep that
# stops early would fail the pipeline and hide what it found.
# Fails if the logs cannot be read, so that a look is not passed unchecked.
# Through "adb shell", which gives up on a lost device where "adb logcat" waits.
check_app() {
  local crashes log
  crashes=$(adb shell logcat -d -b crash) && log=$(adb shell logcat -d) || return 1
  ! grep -qE "Process: $app[,:]|>>> $app[ :]" <<<"$crashes" || fail 'the app crashed'
  ! grep -qE "ANR in $app\b" <<<"$log" || fail 'the app froze: Android reported that it was not responding'
}

read_screen() {
  # A dump that fails must not leave the last one to be read again.
  : >screen.xml
  adb shell rm -f /sdcard/screen.xml || return 0
  adb shell uiautomator dump /sdcard/screen.xml >/dev/null 2>&1 || true
  adb exec-out cat /sdcard/screen.xml >screen.xml || true
}

centre_of() {
  python3 -I - "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET

try:
    nodes = list(ET.parse("screen.xml").iter("node"))
except ET.ParseError:
    sys.exit(1)
for attribute in ("content-desc", "text", "resource-id"):
    for node in nodes:
        if node.get(attribute) == sys.argv[1]:
            left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
            print((left + right) // 2, (top + bottom) // 2)
            sys.exit(0)
sys.exit(1)
PY
}

foreign_window() {
  python3 -I - "$app" <<'PY'
import sys, xml.etree.ElementTree as ET

try:
    nodes = list(ET.parse("screen.xml").iter("node"))
except ET.ParseError:
    sys.exit(1)
if not nodes or any(node.get("package") == sys.argv[1] for node in nodes):
    sys.exit(1)
words = next((w for n in nodes if (w := n.get("text") or n.get("content-desc"))), "")
print(f"{nodes[0].get('package')}, '{words}'")
PY
}

tap_at() {
  local x y
  read -r x y <<<"$1"
  adb shell input tap "$x" "$y"
}

# Not by pidof's status, which adb also returns when it cannot ask.
app_is_gone() {
  [ "$(adb shell "pidof $app || echo gone")" = gone ]
}

close_earlier_dialog() {
  local button
  button=$(centre_of android:id/aerr_close) && tap_at "$button"
}

wait_for() {
  local look other
  for look in $(seq 60); do
    read_screen
    check_app && at=$(centre_of "$1") && return
    if ! close_earlier_dialog && [ "$look" -gt 10 ]; then
      # Android reports a frozen app only once input waits on it.
      adb shell input keyevent KEYCODE_SHIFT_LEFT || true
    fi
    sleep 2
  done
  check_app || fail 'the check could not run: the device stopped answering'
  ! app_is_gone || fail 'the app crashed: it is gone, with no crash report'
  other=$(foreign_window) && fail "something else covered the app: $other"
  fail "the text '$1' never came"
}

tap() {
  wait_for "$1"
  tap_at "$at"
}

# The emulator's own apps crash and stall, and Android's dialog about them covers
# ours. Hidden, no dialog is drawn: Android ends the app at fault and logs it.
adb shell settings put global hide_error_dialogs 1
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
adb shell input keyevent KEYCODE_SHIFT_LEFT || adb shell input keyevent KEYCODE_SHIFT_LEFT
wait_for 'This is your address'
! app_is_gone || fail 'the app crashed: it is gone, with no crash report'
echo 'the release build started and the library made an address'
