#!/usr/bin/env python3
import argparse
import json
import os
import pathlib
import re
import shutil
import socket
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

PLAIN = (
    ("cmd", "uimode", "night", "no"),
    ("settings", "put", "system", "font_scale", "1.0"),
    ("wm", "size", "reset"),
    ("wm", "density", "reset"),
)
LOOKS = {
    "light": (),
    "dark": (("cmd", "uimode", "night", "yes"),),
    "largest-font": (("settings", "put", "system", "font_scale", "2.0"),),
    # 360 by 640 dp
    "small-screen": (("wm", "size", "720x1280"), ("wm", "density", "320")),
}

# The Community row for the member's standing is titled with the score itself.
STANDING = re.compile(rf"{re.escape(TEXT['standingUnknown'])}|.+ · \d+\.\d\d")

# Tab, the row to press on it, what shows the screen is up, the picture's name.
TOUR = (
    ("homeTab", None, "balanceHeading", "home"),
    ("homeTab", "request", "back", "request"),
    ("sendTab", None, "sendTitle", "send"),
    ("historyTab", None, "historyTitle", "history"),
    ("communityTab", None, "browseMarketplace", "community"),
    ("communityTab", STANDING, "back", "standing"),
    ("communityTab", "browseMarketplace", "back", "marketplace"),
    ("communityTab", "sell", "newListing", "new-listing"),
    ("communityTab", "myListings", "back", "my-listings"),
    ("communityTab", "inquiries", "back", "inquiries"),
    ("communityTab", "contracts", "back", "contracts"),
    ("communityTab", "governance", "back", "governance"),
    ("communityTab", "equivocationCases", "back", "equivocation-cases"),
    ("communityTab", "vouch", "back", "vouch"),
    ("communityTab", "vouchesMade", "back", "vouches-made"),
    ("communityTab", "vouchesReceived", "back", "vouches-received"),
    ("settingsTab", None, "changePassphrase", "settings"),
    ("settingsTab", "yourAddressRow", "back", "your-address"),
    ("settingsTab", "changePassphrase", "back", "change-passphrase"),
    ("settingsTab", "socialRecovery", "back", "social-recovery"),
    ("settingsTab", "shardsYouHold", "back", "shards-you-hold"),
    ("settingsTab", "stationPairing", "back", "paired-stations"),
    ("settingsTab", "notifications", "back", "notifications"),
    ("settingsTab", "exportWallet", "back", "export-wallet"),
    ("settingsTab", "diagnostics", "back", "diagnostics"),
    ("settingsTab", "factoryReset", "back", "factory-reset"),
)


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


def matches(value, label, prefix):
    if isinstance(label, re.Pattern):
        return label.fullmatch(value) is not None
    return value == label or (prefix and value.startswith(label))


def find(nodes, label, prefix=False, lowest=False):
    found = [
        node
        for attribute in ("content-desc", "text", "resource-id")
        for node in nodes
        if matches(node.get(attribute) or "", label, prefix)
    ]
    if not found:
        return None
    # A tab's name is often also a button or a heading higher up.
    return max(found, key=lambda node: centre(node)[1]) if lowest else found[0]


def centre(node):
    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    return (left + right) // 2, (top + bottom) // 2


def said_after(node, prefix):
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


def swipe(nodes, forward):
    if not nodes:
        return
    right, bottom = map(int, re.findall(r"\d+", nodes[0].get("bounds"))[2:])
    low, high = bottom * 7 // 10, bottom * 7 // 20
    start, end = (low, high) if forward else (high, low)
    x = str(right // 2)
    adb("shell", "input", "swipe", x, str(start), x, str(end), "500")


def bring_up(label, prefix=False, lowest=False, timeout=120):
    deadline = time.monotonic() + timeout
    looks, forward, swiped_from = 0, True, None
    while time.monotonic() < deadline:
        nodes = nodes_of(read_screen())
        check_app()
        node = find(nodes, label, prefix, lowest)
        if node is not None:
            return node
        dialog = find(nodes, "android:id/aerr_close")
        if dialog is not None:
            adb("shell", "input", "tap", *map(str, centre(dialog)))
        looks += 1
        if looks % 3 == 0:
            # The last swipe moved nothing: that end is reached, so turn back.
            here = [node.get("bounds") for node in nodes]
            if here == swiped_from:
                forward = not forward
            swiped_from = here
            swipe(nodes, forward)
        time.sleep(2)
    raise Failed(f"'{getattr(label, 'pattern', label)}' never came")


def tap(label, **how):
    adb("shell", "input", "tap", *map(str, centre(bring_up(label, **how))), check=True)


def press_back():
    adb("shell", "input", "keyevent", "KEYCODE_BACK", check=True)


def type_into(label, text, erase=0):
    tap(label)
    if erase:
        adb("shell", "input", "keyevent", "KEYCODE_MOVE_END", *["KEYCODE_DEL"] * erase, check=True)
    adb("shell", "input", "text", text, check=True)
    # A keyboard covers what is pressed next. Back closes it, and only it.
    time.sleep(1)
    if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
        press_back()


class Pictures:
    def __init__(self, folder, whole_screens=False):
        folder.mkdir(parents=True, exist_ok=True)
        self.folder = folder
        self.whole_screens = whole_screens
        self.count = 0
        self.step = "start"

    def save(self, name):
        (self.folder / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))

    def take(self, screen):
        time.sleep(1)
        self.count += 1
        name = f"{self.count:02}-{self.step}-{screen}"
        self.save(name)
        if not self.whole_screens:
            return
        seen = read_screen()
        swiped = 0
        for page in range(2, 6):
            swipe(nodes_of(seen), forward=True)
            swiped += 1
            time.sleep(1)
            now = read_screen()
            if now == seen:
                break
            seen = now
            self.save(f"{name}-page{page}")
        for _ in range(swiped):
            swipe(nodes_of(seen), forward=False)

    def see(self, label, screen, **how):
        node = bring_up(label, **how)
        self.take(screen)
        return node


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


class Station:
    def __init__(self, binary, out):
        self.binary = binary
        self.data = pathlib.Path(tempfile.mkdtemp(prefix="e2e-station-"))
        self.log = (out / "station.log").open("w")
        self.env = {**os.environ, "RRN_PASSPHRASE": PASSPHRASE}
        self.process = None
        self.port = None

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
        # Loopback, unannounced, and on ports nothing else has: other stations
        # may be running on this machine. The emulator reaches loopback.
        self.port = free_port()
        (self.data / "config.toml").write_text(
            f'[network]\nlisten = "127.0.0.1:{free_port()}"\n\n'
            f'[mobile]\nlisten = "127.0.0.1:{self.port}"\nadvertise = false\n'
        )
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
        self.log.close()
        shutil.rmtree(self.data, ignore_errors=True)


def install(apk):
    # The emulator's own apps crash and stall, and Android's dialog about them
    # covers ours. Hidden, no dialog is drawn.
    adb("shell", "settings", "put", "global", "hide_error_dialogs", "1", check=True)
    for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
        adb("shell", "settings", "put", "global", scale, "0", check=True)
    # A build signed with another key cannot be installed over this one.
    adb("uninstall", APP)
    adb("install", apk, check=True)


def look_like(look):
    for command in PLAIN + LOOKS[look]:
        adb("shell", *command, check=True)


def open_app():
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity", check=True)


def start_with_no_wallet():
    adb("shell", "pm", "clear", APP, check=True)
    adb("shell", "pm", "grant", APP, "android.permission.CAMERA", check=True)
    adb("logcat", "-c")
    open_app()


def create_wallet(pictures):
    pictures.step = "create-wallet"
    pictures.see(TEXT["createWallet"], "welcome")
    tap(TEXT["createWallet"])
    type_into(TEXT["passphrase"], PASSPHRASE)
    type_into(TEXT["confirmPassphrase"], PASSPHRASE)
    pictures.take("passphrase")
    tap(TEXT["continue"])
    pictures.see(TEXT["noFingerprint"], "unlock-method")
    tap(TEXT["continue"])
    pictures.see(TEXT["yourAddress"], "your-address")
    shown = bring_up(TEXT["addressPrefix"], prefix=True)
    address = said_after(shown, TEXT["addressPrefix"])
    if not re.fullmatch(r"rrn1[a-z0-9]{20,}", address):
        raise Failed(f"no address on screen: {address!r}")
    return address


def pair(station, address, pictures):
    pictures.step = "pair"
    tap(TEXT["join"])
    tap(TEXT["addByAddress"])
    type_into(TEXT["address"], HOST_FROM_EMULATOR)
    type_into(TEXT["port"], str(station.port), erase=5)
    pictures.take("find-station")
    tap(TEXT["continue"])
    type_into(TEXT["walletPassphrase"], PASSPHRASE)
    pictures.take("unlock-to-pair")
    tap(TEXT["contactStation"])
    pictures.see(TEXT["checkCode"], "check-code")
    shown = bring_up(TEXT["codePrefix"], prefix=True)
    code = said_after(shown, TEXT["codePrefix"]).replace(" ", "")
    # The station refuses a code that is not the one it worked out.
    station.run("pair-mobile", address, "--code", code)
    tap(TEXT["codesMatch"])
    pictures.see(TEXT["enter"], "paired")
    tap(TEXT["enter"])


def see_empty_balance(pictures):
    pictures.step = "see-empty-balance"
    bring_up(TEXT["balanceHeading"])
    pictures.see(TEXT["zeroBalance"], "home")


def see_recovery_screens(pictures):
    pictures.step = "recover"
    tap(TEXT["recover"])
    pictures.see(TEXT["nobody"], "question")
    tap(TEXT["nobody"])
    pictures.see(TEXT["fromExport"], "ways")
    for way, name in (("fromExport", "from-export"), ("fromCircle", "from-circle")):
        tap(TEXT[way])
        pictures.see(TEXT["back"], name)
        press_back()
    bring_up(TEXT["fromExport"])
    press_back()


def shows_tab_bar(nodes):
    return all(find(nodes, TEXT[tab]) is not None for tab in ("historyTab", "communityTab", "settingsTab"))


def back_to_the_tabs():
    for _ in range(3):
        if shows_tab_bar(nodes_of(read_screen())):
            return
        press_back()
        time.sleep(1)
    # Back from the first screen leaves the app.
    open_app()


def visit(pictures, tab, row, shows, name):
    tap(TEXT[tab], lowest=True, timeout=30)
    nodes = nodes_of(read_screen())
    for _ in range(4):
        swipe(nodes, forward=False)
    if row is not None:
        tap(row if isinstance(row, re.Pattern) else TEXT[row], timeout=60)
    pictures.see(TEXT[shows], name, timeout=30)


def tour(station, pictures):
    start_with_no_wallet()
    see_recovery_screens(pictures)
    address = create_wallet(pictures)
    pair(station, address, pictures)
    see_empty_balance(pictures)
    pictures.step = "screen"
    missing = []
    for tab, row, shows, name in TOUR:
        try:
            visit(pictures, tab, row, shows, name)
        except Failed as failure:
            missing.append(f"{name}: {failure}")
            pictures.take(f"{name}-missing")
            # A crash or a freeze ends this look: what follows would not be it.
            check_app()
        back_to_the_tabs()
    adb("shell", "am", "force-stop", APP, check=True)
    open_app()
    pictures.see(TEXT["welcomeBack"], "locked")
    return missing


def only_an_emulator():
    serial = adb("get-serialno").strip()
    if not serial.startswith("emulator-"):
        raise Failed(f"this run erases the app's data, so it only runs on an emulator, not on {serial!r}")


def walk_core_path(station, out):
    pictures = Pictures(out)
    try:
        look_like("light")
        start_with_no_wallet()
        address = create_wallet(pictures)
        pair(station, address, pictures)
        see_empty_balance(pictures)
    except Exception as failure:
        print(f"::error::{pictures.step}: {failure}", flush=True)
        keep_evidence(out)
        return 1
    print("the core path passed")
    return 0


def photograph_screens(station, out):
    status = 0
    for look in LOOKS:
        pictures = Pictures(out / look, whole_screens=True)
        try:
            look_like(look)
            missing = tour(station, pictures)
        except Exception as failure:
            missing = [f"{pictures.step}: {failure}"]
            pictures.take("failed")
            (out / look / "logcat.txt").write_text(adb("logcat", "-d"))
        for screen in missing:
            print(f"::error::{look}: {screen}", flush=True)
            status = 1
        print(f"{look}: {pictures.count} screens photographed", flush=True)
    look_like("light")
    return status


def keep_evidence(out):
    (out / "screen.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    (out / "screen.xml").write_text(read_screen())
    (out / "logcat.txt").write_text(adb("logcat", "-d"))
    try:
        tap(TEXT["settingsTab"], lowest=True, timeout=10)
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
    parser.add_argument("--tour", action="store_true", help="photograph every screen in each look")
    parser.add_argument("--keep", action="store_true", help="leave the station up until Ctrl-C")
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    station = Station(options.station, options.out)
    try:
        only_an_emulator()
        station.start()
        install(options.apk)
        walk = photograph_screens if options.tour else walk_core_path
        status = walk(station, options.out)
        if status == 0 and options.keep:
            print(
                f"The phone is paired with a station on this machine's port {station.port}, "
                f"data in {station.data}. Ctrl-C ends both.",
                flush=True,
            )
            try:
                station.process.wait()
            except KeyboardInterrupt:
                pass
        return status
    except Failed as failure:
        print(f"::error::before the app ran: {failure}", flush=True)
        return 1
    finally:
        station.stop()


if __name__ == "__main__":
    sys.exit(main())
