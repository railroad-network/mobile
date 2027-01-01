import os
import pathlib
import shutil
import subprocess
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "sign-release.sh"
COMMIT = "0123456789abcdef0123456789abcdef01234567"
KEY = "ab" * 32

FAKE_GH = r"""#!/usr/bin/env python3
import os, pathlib, sys
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as calls:
    calls.write("gh " + " ".join(args) + "\n")
if args[:2] == ["run", "download"]:
    (pathlib.Path(args[args.index("--dir") + 1]) / "app-release-unsigned.apk").write_text("unsigned")
elif args[:2] == ["attestation", "verify"]:
    sys.exit(int(os.environ["ATTESTATION_EXIT"]))
elif args[0] == "api" and "/actions/runs/" in args[1]:
    print(os.environ["COMMIT"])
elif args[0] == "api" and "/contents/version.json?ref=" in args[1]:
    print(os.environ["VERSION_JSON"])
elif args[0] == "api" and "/contents/.station-version?ref=" in args[1]:
    print("f" * 40)
elif args[0] == "api" and "/git/matching-refs/tags/" in args[1]:
    print(os.environ["TAGS_TAKEN"])
else:
    sys.exit(f"unexpected gh call: {args}")
"""

FAKE_APKSIGNER = r"""#!/usr/bin/env python3
import os, pathlib, sys
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as calls:
    calls.write("apksigner " + " ".join(args) + "\n")
if args[0] == "sign":
    pathlib.Path(args[args.index("--out") + 1]).write_text("signed")
else:
    print("Signer #1 certificate DN: CN=someone")
    print("Signer #1 certificate SHA-256 digest: " + os.environ["SIGNED_BY"])
    print("Source Stamp Signer certificate SHA-256 digest: " + "0" * 64)
"""


class SignRelease(unittest.TestCase):
    def sign(self, recorded=KEY, run="123", **scenario):
        tmp = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp)
        for directory in ("scripts", "android", "bin", "out"):
            (tmp / directory).mkdir()
        shutil.copy(SCRIPT, tmp / "scripts")
        for name, body in (("gh", FAKE_GH), ("apksigner", FAKE_APKSIGNER)):
            (tmp / "bin" / name).write_text(body)
            (tmp / "bin" / name).chmod(0o755)
        if recorded is not None:
            (tmp / "android" / "release-cert.sha256").write_text(recorded + "\n")
        calls = tmp / "calls"
        calls.touch()
        env = {
            "PATH": f"{tmp / 'bin'}{os.pathsep}{os.environ['PATH']}",
            "HOME": str(tmp),
            "TMPDIR": str(tmp / "out"),
            "CALLS": str(calls),
            "COMMIT": COMMIT,
            "SIGNED_BY": KEY,
            "ATTESTATION_EXIT": "0",
            "VERSION_JSON": textwrap.dedent('{\n  "versionCode": 7,\n  "versionName": "1.4"\n}'),
            "TAGS_TAKEN": "0",
            **scenario,
        }
        result = subprocess.run(
            ["bash", str(tmp / "scripts" / "sign-release.sh"), run],
            env=env,
            capture_output=True,
            text=True,
        )
        result.calls = calls.read_text().splitlines()
        result.signed = list((tmp / "out").glob("*/railroad-*.apk"))
        return result

    def assert_refused(self, result, says):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(says, result.stderr)
        self.assertNotIn("gh release create", result.stdout)
        self.assertEqual(result.signed, [])

    def signed_anything(self, result):
        return any(call.startswith("apksigner sign") for call in result.calls)

    def test_signs_and_prints_the_publish_command_without_running_it(self):
        result = self.sign()
        self.assertEqual(result.returncode, 0, result.stderr)
        for shown in ("1.4", "7", COMMIT, "f" * 40):
            self.assertIn(shown, result.stdout)
        self.assertEqual([path.name for path in result.signed], ["railroad-7.apk"])
        self.assertIn("gh release create android-7 ", result.stdout)
        self.assertIn(f"--target {COMMIT}", result.stdout)
        self.assertEqual([c for c in result.calls if c.startswith("gh release")], [])

    def test_accepts_only_the_release_workflow_on_main_for_the_runs_commit(self):
        result = self.sign()
        [verify] = [c for c in result.calls if c.startswith("gh attestation verify")]
        for policy in (
            "--repo railroad-network/mobile",
            "--signer-workflow railroad-network/mobile/.github/workflows/release.yml",
            "--source-ref refs/heads/main",
            f"--source-digest {COMMIT}",
            "--deny-self-hosted-runners",
        ):
            self.assertIn(policy, verify)

    def test_an_attestation_that_does_not_verify_is_not_signed(self):
        result = self.sign(ATTESTATION_EXIT="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.signed_anything(result))

    def test_a_published_version_code_is_not_signed(self):
        result = self.sign(TAGS_TAKEN="1")
        self.assert_refused(result, "7 is already published")
        self.assertFalse(self.signed_anything(result))

    def test_reads_the_repository_version_file(self):
        result = self.sign(VERSION_JSON=(SCRIPT.parents[1] / "version.json").read_text())
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_a_version_that_cannot_be_read_is_not_signed(self):
        for version in (
            "{}",
            '{\n  "versionCode": "7",\n  "versionName": "1.4"\n}',
            '{\n  "versionCode": 7\n}',
        ):
            with self.subTest(version):
                result = self.sign(VERSION_JSON=version)
                self.assert_refused(result, "version.json")
                self.assertFalse(self.signed_anything(result))

    def test_a_version_name_that_would_escape_the_publish_command_is_not_signed(self):
        result = self.sign(
            VERSION_JSON='{\n  "versionCode": 7,\n  "versionName": "1.4\'; echo hi; \'"\n}'
        )
        self.assert_refused(result, "version.json")
        self.assertFalse(self.signed_anything(result))

    def test_another_key_leaves_no_signed_apk(self):
        result = self.sign(SIGNED_BY="cd" * 32)
        self.assert_refused(result, "not the recorded key")

    def test_the_fingerprint_may_be_written_as_keytool_prints_it(self):
        keytool = ":".join(["AB"] * 32)
        self.assertEqual(self.sign(recorded=keytool).returncode, 0)

    def test_without_a_recorded_fingerprint_it_says_how_to_record_one(self):
        for recorded in (None, "", "SHA256: " + KEY):
            with self.subTest(recorded):
                result = self.sign(recorded=recorded)
                self.assert_refused(result, "android/release-cert.sha256")
                self.assertIn("apksigner verify --print-certs", result.stderr)
                self.assertIn("keytool -list -v", result.stderr)
                self.assertEqual(result.calls, [])

    def test_a_run_id_is_a_number(self):
        result = self.sign(run="123/../../other")
        self.assert_refused(result, "usage")
        self.assertEqual(result.calls, [])


if __name__ == "__main__":
    unittest.main()
