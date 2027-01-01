#!/usr/bin/env python3
import argparse
import json
import pathlib
import re
import sys

REPOSITORY = pathlib.Path(__file__).resolve().parents[2]
SELECTED_REFUSALS = "station_refusals.json"
READ_ONLY = "read-only station"
REASONS_COPY = REPOSITORY / "src/errors/stationReasons.ts"
REASONS_ORIGINAL = "docs/spec/rpc-error-reasons.json"
STRING_OUTSIDE_COMMENTS = re.compile(
    "|".join(
        [
            r"//[^\n]*",
            r"/\*.*?\*/",
            r'r"[^"]*"',
            r'r#".*?"#',
            r"'(?:\\.|[^\\'\n])'",
            r'''"((?:[^"\\]|\\.)*)"''',
        ]
    ),
    re.DOTALL,
)
PLACEHOLDER = re.compile(r"\{[^{}]*\}")
COMMENT_LINE = re.compile(r"(?m)^\s*//.*$")
CONTINUATION = re.compile(r"\\\n\s*")
ERROR_VARIANT = re.compile(
    r'#\[error\(\s*"((?:[^"\\]|\\.)*)"[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*([A-Z]\w*)', re.DOTALL
)
REASONS_BLOCK = re.compile(r'reasons!\s*\{\s*\w+\s*=\s*"([^"]+)";(.*?)\n\}', re.DOTALL)
CODED_VARIANT = re.compile(r'([A-Z]\w*)(?:\s*\{[^{}]*\})?\s*=>\s*"(\w+)"')
INTERNAL_VARIANTS = re.compile(r"\binternal\s*\{([^{}]*)\}")
READ_REPLICA_CODE = re.compile(r"pub const READ_REPLICA: i32 = (-?\d+);")
COPIED_REASONS = re.compile(r"export const STATION_REASONS = (\{.*\}) as const;", re.DOTALL)


def mostly_placeholders(fixed_parts, message):
    return 2 * len("".join(fixed_parts)) < len(message)


def says(template, message):
    fixed_parts = PLACEHOLDER.split(template)
    if mostly_placeholders(fixed_parts, message):
        return False
    return re.fullmatch(r"\S+".join(map(re.escape, fixed_parts)), message) is not None


def refusals_by_name(station):
    refusals, strings, read_only_reason = {}, set(), None
    for path in station.glob("crates/*/src/**/*.rs"):
        source = path.read_text(encoding="utf-8")
        code = COMMENT_LINE.sub("", source)
        coded = {}
        for prefix, body in REASONS_BLOCK.findall(code):
            for variant, name in CODED_VARIANT.findall(body):
                coded[variant] = f"{prefix}.{name}"
            for variants in INTERNAL_VARIANTS.findall(body):
                coded.update(dict.fromkeys(re.findall(r"\w+", variants), "station.internal"))
        read_only_reason = coded.get("ReadOnly", read_only_reason)
        for message, variant in ERROR_VARIANT.findall(code):
            message = CONTINUATION.sub("", message)
            refusals.setdefault(variant, []).append((message, coded.get(variant)))
        strings.update(CONTINUATION.sub("", literal) for literal in STRING_OUTSIDE_COMMENTS.findall(source))
    refusals[READ_ONLY] = [(string, read_only_reason) for string in strings]
    return refusals


def check_selected_refusals(path, station):
    refusals = refusals_by_name(station)
    rpc = (station / "crates/rrn-station/src/rpc.rs").read_text(encoding="utf-8")
    read_replica = int(READ_REPLICA_CODE.search(rpc)[1])
    for refusal in json.loads(path.read_text(encoding="utf-8")):
        name = f"{path.name}: {refusal['action']} {refusal['refusal']}"
        reasons = {
            reason
            for template, reason in refusals.get(refusal["refusal"], [])
            if says(template, refusal["message"])
        }
        if refusal["refusal"] == READ_ONLY and refusal["code"] != read_replica:
            yield f"{name}: the station's READ_REPLICA is {read_replica}, not {refusal['code']}"
        if not reasons:
            yield f"{name}: the station has no such refusal saying: {refusal['message']}"
        elif refusal["reason"] not in reasons:
            given = " or ".join(sorted(map(str, reasons)))
            yield f"{name}: the station gives it the reason {given}, not {refusal['reason']}"


def check(station, fixtures):
    originals = {}
    for path in station.glob("crates/*/tests/fixtures/*"):
        originals.setdefault(path.name, []).append(path)
    for path in sorted(fixtures.iterdir()):
        if path.name == SELECTED_REFUSALS:
            yield from check_selected_refusals(path, station)
            continue
        found = originals.get(path.name, [])
        if len(found) != 1:
            yield f"{path.name}: the station has {len(found)} fixtures of this name, not one"
        elif path.read_bytes() != found[0].read_bytes():
            yield f"{path.name}: differs from the station's {found[0].relative_to(station)}"


def check_reasons(copy, station):
    copied = COPIED_REASONS.search(copy.read_text(encoding="utf-8"))
    if not copied:
        yield f"{copy.name}: holds no STATION_REASONS object"
    elif copied[1] != (station / REASONS_ORIGINAL).read_text(encoding="utf-8").rstrip():
        yield f"{copy.name}: differs from the station's {REASONS_ORIGINAL}"


def main():
    parser = argparse.ArgumentParser(
        description="Fail unless the files copied from the station still match it."
    )
    parser.add_argument(
        "station", type=pathlib.Path, help="a checkout of the commit in .station-version"
    )
    parser.add_argument(
        "fixtures", type=pathlib.Path, nargs="?", default=REPOSITORY / "__tests__/fixtures"
    )
    parser.add_argument("--reasons", type=pathlib.Path, default=REASONS_COPY)
    arguments = parser.parse_args()
    problems = [
        *check(arguments.station, arguments.fixtures),
        *check_reasons(arguments.reasons, arguments.station),
    ]
    for problem in problems:
        print(f"::error::{problem}")
    if not problems:
        print("copied files match the station")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
