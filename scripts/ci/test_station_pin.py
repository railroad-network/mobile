import pathlib
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check-station-pin.sh"


class StationPin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = pathlib.Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.tmp)
        cls.station = cls.tmp / "station"
        cls.git("init", "--quiet", "--initial-branch=main", str(cls.station), at=cls.tmp)
        cls.git("config", "uploadpack.allowFilter", "true")
        cls.older = cls.commit("older")
        cls.newest = cls.commit("newest")
        cls.git("switch", "--quiet", "-c", "feature")
        cls.on_branch = cls.commit("on a branch")
        cls.git("switch", "--quiet", "main")

    @classmethod
    def git(cls, *args, at=None):
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false"]
        return subprocess.run(
            ["git", *identity, *args],
            cwd=at or cls.station,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()

    @classmethod
    def commit(cls, message):
        cls.git("commit", "--quiet", "--allow-empty", "-m", message)
        return cls.git("rev-parse", "HEAD")

    def check(self, pin):
        pin_file = self.tmp / "pin"
        pin_file.write_text(pin + "\n")
        return subprocess.run(
            ["bash", str(SCRIPT), str(pin_file), self.station.as_uri()],
            capture_output=True,
            text=True,
        )

    def assert_refused(self, pin, says):
        run = self.check(pin)
        self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
        self.assertIn(f"::error::{says}", run.stdout)

    def test_commits_on_main(self):
        for pin in (self.older, self.newest):
            with self.subTest(pin):
                run = self.check(pin)
                self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    def test_a_commit_only_on_a_branch(self):
        self.assert_refused(
            self.on_branch, f".station-version names {self.on_branch}, which is not on station's main"
        )

    def test_an_unknown_commit(self):
        self.assert_refused("0" * 40, f".station-version names {'0' * 40}, which is not on station's main")

    def test_anything_but_a_full_commit_id(self):
        for pin in ("main", "feature", self.newest[:12], ""):
            with self.subTest(pin):
                self.assert_refused(pin, ".station-version must hold one full commit id")


if __name__ == "__main__":
    unittest.main()
