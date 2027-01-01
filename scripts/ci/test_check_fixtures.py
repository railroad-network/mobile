import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent

VECTORS = '{"_comment": "vectors", "canonical_hex": "a1"}\n'
SOURCE = r'''
/// A 5" screen: one quote, in a comment.
const QUOTE: char = '"';
pub enum Error {
    #[error("proposal {id} closed at {at}; it takes no more co-signatures")]
    WindowClosed { id: Id, at: i64 },
    #[error("signature verification failed")]
    BadSignature,
    #[error("{0}")]
    Other(String),
    #[error("storage failed")]
    Storage,
}
rrn_reason::reasons! {
    Error = "governance.proposal";
    coded {
        WindowClosed { at } => "window_closed",
    }
    internal { Storage }
    unassigned { BadSignature, Other }
}
rrn_reason::reasons! {
    StationReason = "station";
    coded {
        ReadOnly => "read_only",
    }
}
fn refuse() -> &'static str {
    let quote = '\\"'; // and a 5" screen after code
    let url = r#"
url = "https://example"
"#;
    "this station is a read-replica and does not admit records; \
     `{method}` is a write"
}
'''
REFUSAL = {
    "action": "cosign",
    "refusal": "WindowClosed",
    "code": -32602,
    "message": "proposal b3:ab12 closed at 7; it takes no more co-signatures",
    "reason": "governance.proposal.window_closed",
}
READ_ONLY = {
    "refusal": "read-only station",
    "code": -32010,
    "message": "this station is a read-replica and does not admit records; `vote` is a write",
    "reason": "station.read_only",
}
REASONS = '{\n  "reasons": [\n    {"reason": "dispute.too_few_voters"}\n  ]\n}\n'
COPY = "/** A copy. */\nexport const STATION_REASONS = " + REASONS.rstrip() + " as const;\n"


class CheckFixtures(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = pathlib.Path(directory.name)
        self.station, self.fixtures = root / "station", root / "fixtures"
        self.write(self.station / "crates/a/tests/fixtures/vectors.json", VECTORS)
        self.write(self.station / "crates/a/src/lib.rs", SOURCE)
        code = "pub const READ_REPLICA: i32 = -32010;\n"
        self.write(self.station / "crates/rrn-station/src/rpc.rs", code)
        self.write(self.fixtures / "vectors.json", VECTORS)
        self.reasons = root / "stationReasons.ts"
        self.write(self.station / "docs/spec/rpc-error-reasons.json", REASONS)
        self.write(self.reasons, COPY)

    def write(self, path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def check(self):
        return subprocess.run(
            [
                sys.executable,
                str(HERE / "check-fixtures.py"),
                str(self.station),
                str(self.fixtures),
                "--reasons",
                str(self.reasons),
            ],
            capture_output=True,
            text=True,
        )

    def refusals(self, **changes):
        self.write(self.fixtures / "station_refusals.json", json.dumps([{**REFUSAL, **changes}]))
        return self.check()

    def assert_fails(self, result, message):
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(message, result.stdout)

    def test_the_same_bytes_pass(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_a_changed_byte_fails(self):
        self.write(self.fixtures / "vectors.json", VECTORS.replace("a1", "a2"))
        self.assert_fails(self.check(), "vectors.json: differs")

    def test_a_file_the_station_lacks_fails(self):
        self.write(self.fixtures / "new.json", VECTORS)
        self.assert_fails(self.check(), "new.json: the station has 0 fixtures")

    def test_two_station_files_of_one_name_fail(self):
        self.write(self.station / "crates/b/tests/fixtures/vectors.json", VECTORS)
        self.assert_fails(self.check(), "vectors.json: the station has 2 fixtures")

    def assert_passes(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_a_refusal_the_station_has_passes(self):
        self.assert_passes(self.refusals())

    def test_a_refusal_with_no_reason_code_passes(self):
        self.assert_passes(
            self.refusals(
                refusal="BadSignature", message="signature verification failed", reason=None
            )
        )

    def test_a_message_continued_over_two_lines_passes(self):
        self.assert_passes(self.refusals(**READ_ONLY))

    def test_a_reworded_message_fails(self):
        result = self.refusals(message="proposal b3:ab12 closed at 7; it takes no co-signatures")
        self.assert_fails(result, "the station has no such refusal")

    def test_a_message_with_words_dropped_by_the_station_fails(self):
        message = "proposal b3:ab12 closed early at 7; it takes no more co-signatures"
        result = self.refusals(message=message)
        self.assert_fails(result, "the station has no such refusal")

    def test_an_internal_refusal_needs_the_internal_reason(self):
        changes = {"refusal": "Storage", "message": "storage failed"}
        self.assert_passes(self.refusals(**changes, reason="station.internal"))
        self.assert_fails(self.refusals(**changes, reason=None), "the reason station.internal")

    def test_a_read_only_refusal_with_another_number_fails(self):
        result = self.refusals(**{**READ_ONLY, "code": -32011})
        self.assert_fails(result, "READ_REPLICA is -32010, not -32011")

    def test_a_message_under_another_name_fails(self):
        result = self.refusals(refusal="BadSignature")
        self.assert_fails(result, "the station has no such refusal")

    def test_a_reason_the_station_does_not_give_fails(self):
        result = self.refusals(reason="governance.proposal.closed")
        self.assert_fails(result, "not governance.proposal.closed")

    def test_a_refusal_that_gained_a_reason_fails(self):
        self.assert_fails(self.refusals(reason=None), "not None")

    def test_a_read_only_refusal_with_another_reason_fails(self):
        result = self.refusals(**{**READ_ONLY, "reason": None})
        self.assert_fails(result, "the reason station.read_only, not None")

    def test_a_reason_the_copy_lacks_fails(self):
        self.write(self.reasons, COPY.replace("too_few_voters", "not_escalatable"))
        self.assert_fails(self.check(), "stationReasons.ts: differs from the station's")

    def test_a_copy_that_cannot_be_found_fails(self):
        self.write(self.reasons, "export const OTHER = 1;\n")
        self.assert_fails(self.check(), "stationReasons.ts: holds no STATION_REASONS")


if __name__ == "__main__":
    unittest.main()
