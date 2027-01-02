#!/usr/bin/env python3
"""The first-day path through the release build, on an emulator, against a station.

Elements are found by what uiautomator sees: an accessibility label, a text, or a
testID. Every string looked for is in strings.json, which a Jest test holds to
the app's source.
"""
import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

APP = "org.railroadnetwork.mobile"
PASSPHRASE = "throwaway-passphrase"
# The emulator's name for the machine it runs on.
HOST_FROM_EMULATOR = "10.0.2.2"
TABLE = json.loads((pathlib.Path(__file__).with_name("strings.json")).read_text())
TEXT = {**TABLE["shown"], **TABLE["computed"]}


class Failed(Exception):
    pass


def adb(*args, check=False, binary=False):
    done = subprocess.run(["adb", *args], capture_output=True, check=False)
    if check and done.returncode != 0:
        raise Failed(f"adb {' '.join(args)} failed: {done.stderr.decode(errors='replace')}")
    return done.stdout if binary else done.stdout.decode(errors="replace")


def nodes_of(xml):
    try:
        return list(ET.fromstring(xml).iter("node"))
    except ET.ParseError:
        return []


def find(nodes, label, prefix=False):
    """The first node that says `label`, by content description, text, then id."""
    for attribute in ("content-desc", "text", "resource-id"):
        for node in nodes:
            value = node.get(attribute) or ""
            if value == label or (prefix and value.startswith(label)):
                return node
    return None


def centre(node):
    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    return (left + right) // 2, (top + bottom) // 2


def said_after(node, prefix):
    """What follows `prefix` in the node's description."""
    return node.get("content-desc", "").removeprefix(prefix)


def read_screen():
    # A dump that fails must not leave the last one to be read again.
    adb("shell", "rm", "-f", "/sdcard/screen.xml")
    adb("shell", "uiautomator", "dump", "/sdcard/screen.xml")
    return adb("exec-out", "cat", "/sdcard/screen.xml")


def check_app():
    crashes = adb("shell", "logcat", "-d", "-b", "crash")
    log = adb("shell", "logcat", "-d")
    if re.search(rf"Process: {APP}[,:]|>>> {APP}[ :]", crashes):
        raise Failed("the app crashed")
    if re.search(rf"ANR in {APP}\b", log):
        raise Failed("the app froze: Android reported that it was not responding")


def wait_for(label, prefix=False, timeout=120):
    """The node saying `label`, scrolling down to it where it is off the screen."""
    deadline = time.monotonic() + timeout
    looks = 0
    while time.monotonic() < deadline:
        nodes = nodes_of(read_screen())
        check_app()
        node = find(nodes, label, prefix)
        if node is not None:
            return node
        dialog = find(nodes, "android:id/aerr_close")
        if dialog is not None:
            adb("shell", "input", "tap", *map(str, centre(dialog)))
        looks += 1
        if looks % 4 == 0:
            adb("shell", "input", "swipe", "500", "1600", "500", "700", "300")
        time.sleep(2)
    raise Failed(f"'{label}' never came")


def tap(label, **how):
    adb("shell", "input", "tap", *map(str, centre(wait_for(label, **how))), check=True)


def type_into(label, text):
    tap(label)
    adb("shell", "input", "text", text, check=True)


class Station:
    """A station of this run's own, in a directory that goes with it."""

    def __init__(self, binary, out):
        self.binary = binary
        self.data = pathlib.Path(tempfile.mkdtemp(prefix="e2e-station-"))
        self.log = (out / "station.log").open("w")
        self.env = {**os.environ, "RRN_PASSPHRASE": PASSPHRASE}
        self.process = None

    def run(self, *args):
        done = subprocess.run(
            [self.binary, "--data-dir", str(self.data), *args],
            capture_output=True,
            text=True,
            env=self.env,
            check=False,
        )
        if done.returncode != 0:
            raise Failed(f"station {' '.join(args)}: {done.stderr.strip()}")
        return done.stdout

    def start(self):
        self.run("init")
        self.process = subprocess.Popen(
            [self.binary, "--data-dir", str(self.data), "run"],
            stdout=self.log,
            stderr=subprocess.STDOUT,
            env=self.env,
        )
        for _ in range(60):
            if self.process.poll() is not None:
                raise Failed("the station stopped at start")
            if (self.data / "station.sock").exists():
                return
            time.sleep(1)
        raise Failed("the station never opened its socket")

    def stop(self):
        if self.process is not None:
            self.process.terminate()
            self.process.wait(timeout=30)


def install(apk):
    # The emulator's own apps crash and stall, and Android's dialog about them
    # covers ours. Hidden, no dialog is drawn.
    adb("shell", "settings", "put", "global", "hide_error_dialogs", "1", check=True)
    adb("install", apk, check=True)
    for keyboard in adb("shell", "ime", "list", "-s").split():
        adb("shell", "ime", "disable", keyboard)
    adb("logcat", "-c")
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity", check=True)


def create_wallet():
    tap(TEXT["createWallet"])
    type_into(TEXT["passphrase"], PASSPHRASE)
    type_into(TEXT["confirmPassphrase"], PASSPHRASE)
    tap(TEXT["continue"])
    wait_for(TEXT["noFingerprint"])
    tap(TEXT["continue"])
    wait_for(TEXT["yourAddress"])
    shown = wait_for(TEXT["addressPrefix"], prefix=True)
    address = said_after(shown, TEXT["addressPrefix"])
    if not re.fullmatch(r"rrn1[a-z0-9]{20,}", address):
        raise Failed(f"no address on screen: {address!r}")
    return address


def pair(station, address):
    tap(TEXT["join"])
    tap(TEXT["addByAddress"])
    type_into(TEXT["address"], HOST_FROM_EMULATOR)
    tap(TEXT["continue"])
    type_into(TEXT["walletPassphrase"], PASSPHRASE)
    tap(TEXT["contactStation"])
    wait_for(TEXT["checkCode"])
    shown = wait_for(TEXT["codePrefix"], prefix=True)
    code = said_after(shown, TEXT["codePrefix"]).replace(" ", "")
    # The station refuses a code that is not the one it worked out.
    station.run("pair-mobile", address, "--code", code)
    tap(TEXT["codesMatch"])
    tap(TEXT["enter"])


def see_empty_balance():
    wait_for(TEXT["balanceHeading"])
    wait_for(TEXT["zeroBalance"])


def keep_evidence(out):
    (out / "screen.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    (out / "screen.xml").write_text(read_screen())
    (out / "logcat.txt").write_text(adb("logcat", "-d"))
    # The app's own record of what went wrong, where the app can still be used.
    try:
        tap(TEXT["settingsTab"], timeout=10)
        tap(TEXT["diagnostics"], timeout=20)
        (out / "diagnostics.xml").write_text(read_screen())
        (out / "diagnostics.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    except Failed as unreachable:
        (out / "diagnostics.txt").write_text(f"the app's diagnostics could not be opened: {unreachable}\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apk", required=True)
    parser.add_argument("--station", required=True)
    parser.add_argument("--out", required=True, type=pathlib.Path)
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    station = Station(options.station, options.out)
    step = "start the station"
    try:
        station.start()
        step = "install the app"
        install(options.apk)
        step = "create a wallet"
        address = create_wallet()
        step = "pair"
        pair(station, address)
        step = "see an empty balance"
        see_empty_balance()
    except Exception as failure:
        print(f"::error::{step}: {failure}", flush=True)
        keep_evidence(options.out)
        return 1
    finally:
        station.stop()
    print("the core path passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
