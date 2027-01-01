#!/usr/bin/env python3
"""Fails unless yarn.lock takes every package from the npm registry by name and version.

Yarn's hardened mode accepts an entry that names a version and then says to
download it from somewhere else (`::__archiveUrl=`). This runs with nothing
installed, so a package swapped in that way cannot answer for the check.
"""
import pathlib
import re
import sys

NAME = r"(?:@[\w.-]+/)?[\w.-]+"
VERSION = r"[\w.+-]+"
FROM_THE_REGISTRY = (
    re.compile(rf"{NAME}@npm:{VERSION}"),
    # Yarn's own compatibility patches, applied to a registry version.
    re.compile(
        rf"([\w.-]+)@patch:\1@npm%3A{VERSION}#optional!builtin<compat/\1>"
        rf"::version={VERSION}&hash=[0-9a-f]+"
    ),
)
FROM_THIS_REPOSITORY = {
    "railroad-network-mobile@workspace:.",
    "rrn-discovery@portal:./modules/rrn-discovery::locator=railroad-network-mobile%40workspace%3A.",
}
# The only forms Yarn writes at these two depths. Anything else could hold a
# resolution that the line reading below would miss.
HEADER = re.compile(r'__metadata:|"[^"\\]+":')
KEY = re.compile(r"  [A-Za-z]+:(?: .*)?")
RESOLUTION = re.compile(r'  resolution: "([^"\\]+)"')


def entries(lines):
    header, body = None, []
    for line in lines:
        if not line or line.startswith("#"):
            continue
        if line.startswith(" "):
            body.append(line)
            continue
        if header:
            yield header, body
        header, body = line, []
    if header:
        yield header, body


def check(lock):
    # Not splitlines(), which also breaks lines where Yarn does not.
    for header, body in entries(lock.split("\n")):
        if not HEADER.fullmatch(header):
            yield f"{header}: not an entry Yarn would write"
        for line in body:
            if not line.startswith("    ") and not KEY.fullmatch(line):
                yield f"{header} has a line Yarn would not write: {line.strip()}"
        if header == "__metadata:":
            continue
        resolutions = [m[1] for line in body if (m := RESOLUTION.fullmatch(line))]
        if len(resolutions) != 1:
            yield f"{header} needs exactly one plain `resolution` line"
        # Yarn records no checksum for a package built for one platform.
        unverified = not any(
            line.startswith(("  checksum: ", "  conditions: ")) for line in body
        )
        for resolution in resolutions:
            if resolution in FROM_THIS_REPOSITORY:
                continue
            if not any(form.fullmatch(resolution) for form in FROM_THE_REGISTRY):
                yield f"not a registry package under its own name and version: {resolution}"
            elif unverified:
                yield f"{header} has no `checksum`, so its download would not be verified"


def main():
    default = pathlib.Path(__file__).resolve().parents[2] / "yarn.lock"
    path = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else default
    problems = list(check(path.read_text(encoding="utf-8")))
    print("\n".join(problems) or "lock ok")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
