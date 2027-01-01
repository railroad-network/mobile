import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "ci" / "releaseSmoke.sh"
APP = "org.railroadnetwork.mobile"

FAKE_ADB = r"""
import json, os, pathlib, sys

APP = "org.railroadnetwork.mobile"
SCREENS = [
    ["Create my wallet"],
    ["Passphrase", "Confirm passphrase", "Continue"],
    ["Passphrase unlock", "Continue"],
    ["This is your address", "rrn1qqqqqqqqqqqqqqqqqqqqqqqqqqqq"],
]
CRASHES = {
    "java": "E AndroidRuntime: FATAL EXCEPTION: main\nE AndroidRuntime: Process: %s, PID: 4242",
    "native": "F DEBUG   : pid: 4242, tid: 4250, name: mqt_v_js  >>> %s <<<",
}
ONCE = {"shell rm": 1, "shell logcat -d": 1, "shell input keyevent": 1}
DROPS = {
    "adb_drops": ONCE,
    "adb_drops_no_text": {**ONCE, "shell pidof": 1},
    "adb_drops_a_tap": {"shell input tap": 1},
    "hang_after_address_drops_a_key": {"shell input keyevent": 1},
}
args = sys.argv[1:]
scenario = os.environ["SCENARIO"]
path = pathlib.Path(os.environ["STATE"])
state = json.loads(path.read_text()) if path.exists() else {
    "screen": 0, "alive": False, "dialog": scenario == "launcher_dialog", "log": [], "hidden": False,
}

def hierarchy(package, nodes):
    body = "".join(
        f'<node text="{text}" resource-id="{ident}" package="{package}" content-desc="" '
        f'bounds="[0,{row * 100}][100,{row * 100 + 100}]" />'
        for row, (text, ident) in enumerate(nodes)
    )
    return f"<hierarchy>{body}</hierarchy>"

def screen():
    if state["dialog"]:
        return hierarchy("android", [
            ("Pixel Launcher isn't responding", "android:id/alertTitle"),
            ("Close app", "android:id/aerr_close"),
            ("Wait", "android:id/aerr_wait"),
        ])
    if scenario == "covered":
        return hierarchy("com.android.permissioncontroller", [("Allow notifications?", "")])
    if not state["alive"]:
        return hierarchy("com.google.android.apps.nexuslauncher", [("Phone", "")])
    if scenario in ("no_text", "hang", "adb_drops_no_text"):
        return hierarchy(APP, [("", "")])
    return hierarchy(APP, [(text, "") for text in SCREENS[state["screen"]]])

def die(kind, package=APP):
    state["log"].append(CRASHES[kind] % package)
    if package == APP:
        state["alive"] = False

command = " ".join(args)
for name, calls in DROPS.get(scenario, {}).items():
    if command.startswith(name) and state.setdefault(name, 0) < calls:
        state[name] += 1
        path.write_text(json.dumps(state))
        sys.exit("error: device offline")
if scenario == "device_lost" and state["alive"] and not command.startswith("install"):
    # "adb logcat" waits for a device for ever; the other commands give up.
    if command.startswith("logcat"):
        os.execv("/bin/sleep", ["sleep", "600"])
    sys.exit("error: no devices/emulators found")
if command.startswith("shell am start"):
    state["alive"] = True
    if scenario in ("java_crash", "native_crash"):
        die(scenario.split("_")[0])
    if scenario == "other_app_crash":
        die("java", "com.google.android.apps.nexuslauncher")
elif command == "shell settings put global hide_error_dialogs 1":
    state["hidden"] = True
elif command.startswith("shell input tap"):
    row = int(args[-1]) // 100
    if state["dialog"]:
        if row == 1:
            state["dialog"] = False
    elif state["alive"] and SCREENS[state["screen"]][row] in ("Create my wallet", "Continue"):
        state["screen"] += 1
        if scenario == "crash_after_address" and state["screen"] == 3:
            die("java", APP + ":background")
            state["alive"] = True
elif command.startswith("shell input keyevent"):
    # Android reports a frozen app only once input waits on it.
    stuck = scenario == "hang" or (scenario == "hang_after_address_drops_a_key" and state["screen"] == 3)
    stuck = stuck or (scenario == "hang_after_address" and state["screen"] == 3)
    if stuck and state["alive"] and state["hidden"]:
        state["log"].append(f"E ActivityManager: ANR in {APP} ({APP}/.MainActivity)")
        state["alive"] = False
elif command.startswith("shell uiautomator dump"):
    state["dumped"] = screen()
elif command.startswith("shell rm"):
    state.pop("dumped", None)
elif command.startswith("exec-out cat"):
    print(state.get("dumped", "cat: /sdcard/screen.xml: No such file or directory"))
elif command.startswith("shell logcat -d"):
    print("\n".join(state["log"]))
elif command.startswith("shell pidof"):
    path.write_text(json.dumps(state))
    if not state["alive"]:
        print("gone" if "echo gone" in command else "")
    sys.exit(0 if state["alive"] or "echo gone" in command else 1)
path.write_text(json.dumps(state))
"""


class ReleaseSmoke(unittest.TestCase):
    def smoke(self, scenario):
        tmp = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp)
        (tmp / "adb").write_text(f"#!{sys.executable} -IS\n{FAKE_ADB}")
        (tmp / "sleep").write_text("#!/bin/sh\n")
        # Fewer looks than the script asks for, and still past its first key press.
        (tmp / "seq").write_text("#!/bin/sh\necho 1 2 3 4 5 6 7 8 9 10 11 12\n")
        for stub in ("adb", "sleep", "seq"):
            (tmp / stub).chmod(0o755)
        env = {
            "PATH": f"{tmp}{os.pathsep}{os.environ['PATH']}",
            "SCENARIO": scenario,
            "STATE": str(tmp / "state"),
        }
        return subprocess.run(
            ["bash", str(SCRIPT), "app.apk"], cwd=tmp, env=env, capture_output=True, text=True,
            timeout=120,
        )

    def assert_passes(self, scenario):
        run = self.smoke(scenario)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    def assert_fails(self, scenario, says):
        run = self.smoke(scenario)
        self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
        errors = [line for line in run.stdout.splitlines() if line.startswith("::error::")]
        self.assertEqual(len(errors), 1, run.stdout + run.stderr)
        self.assertTrue(errors[0].startswith(f"::error::{says}"), errors[0])

    def test_a_healthy_release(self):
        self.assert_passes("healthy")

    def test_a_dialog_about_another_app_is_dismissed(self):
        self.assert_passes("launcher_dialog")

    def test_another_app_crashing_is_not_ours(self):
        self.assert_passes("other_app_crash")

    def test_the_app_crashes_at_start(self):
        for scenario in ("java_crash", "native_crash"):
            with self.subTest(scenario):
                self.assert_fails(scenario, "the app crashed")

    def test_a_crash_while_every_screen_still_shows(self):
        self.assert_fails("crash_after_address", "the app crashed")

    def test_the_app_freezes(self):
        self.assert_fails("hang", "the app froze")

    def test_the_app_freezes_on_the_last_screen(self):
        self.assert_fails("hang_after_address", "the app froze")
        self.assert_fails("hang_after_address_drops_a_key", "the app froze")

    def test_adb_dropping_a_call_is_not_the_apps_fault(self):
        self.assert_passes("adb_drops")
        self.assert_fails("adb_drops_no_text", "the text 'Create my wallet' never came")

    def test_an_emulator_that_fails_the_check_is_named(self):
        self.assert_fails("adb_drops_a_tap", "the check could not run: adb shell input tap")
        self.assert_fails("device_lost", "the check could not run: the device stopped answering")

    def test_something_else_covers_the_app(self):
        self.assert_fails(
            "covered",
            "something else covered the app: com.android.permissioncontroller, 'Allow notifications?'",
        )

    def test_the_text_never_comes(self):
        self.assert_fails("no_text", "the text 'Create my wallet' never came")


if __name__ == "__main__":
    unittest.main()
