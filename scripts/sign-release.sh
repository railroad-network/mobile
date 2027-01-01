#!/usr/bin/env bash
set -euo pipefail

repo=railroad-network/mobile
run=${1:-}
keystore=${RRN_KEYSTORE:-$HOME/.railroad/rrn-release.keystore}
recorded=$(dirname "$0")/../android/release-cert.sha256
die() { echo "$1" >&2; exit 1; }

[[ $run =~ ^[0-9]+$ ]] || die "usage: scripts/sign-release.sh RUN_ID"
want=$(tr -d ':[:space:]' 2>/dev/null <"$recorded" | tr 'A-F' 'a-f') || true
[[ $want =~ ^[0-9a-f]{64}$ ]] || die "android/release-cert.sha256 has no fingerprint. It records which key members' phones trust.
With an APK signed by that key:  apksigner verify --print-certs THAT.apk  (\"certificate SHA-256 digest\")
With the keystore:               keytool -list -v -keystore KEYSTORE     (\"SHA256:\")
For a first release, make the key as SIDELOAD.md says, then use the second.
Put that one value in the file, with or without colons, and merge it before signing."

out=$(mktemp -d "${TMPDIR:-/tmp}/rrn-release.XXXXXX")
commit=$(gh api "repos/$repo/actions/runs/$run" --jq .head_sha)
gh run download "$run" --repo "$repo" --name release-unsigned --dir "$out"
unsigned=$out/app-release-unsigned.apk
gh attestation verify "$unsigned" --repo "$repo" \
  --signer-workflow "$repo/.github/workflows/release.yml" \
  --source-ref refs/heads/main --source-digest "$commit" --deny-self-hosted-runners

at_commit() { gh api "repos/$repo/contents/$1?ref=$commit" -H 'Accept: application/vnd.github.raw+json'; }
version=$(at_commit version.json)
code=$(sed -n 's/^ *"versionCode": \([0-9]*\),*$/\1/p' <<<"$version")
name=$(sed -n 's/^ *"versionName": "\([^"]*\)",*$/\1/p' <<<"$version")
[[ $code =~ ^[0-9]+$ && $name =~ ^[0-9A-Za-z.+-]+$ ]] || die "cannot read version.json at $commit: versionCode is a number, versionName only letters, digits, . + and -"
tag=android-$code
taken=$(gh api "repos/$repo/git/matching-refs/tags/$tag" --jq "map(select(.ref == \"refs/tags/$tag\")) | length")
[ "$taken" = 0 ] || die "version code $code is already published as $tag. Raise it in version.json."

printf '\nAbout to sign\n  version       %s\n  version code  %s\n  commit        %s\n  station       %s\n  unsigned APK  %s\n\n' \
  "$name" "$code" "$commit" "$(at_commit .station-version)" "$(shasum -a 256 "$unsigned" | cut -d' ' -f1)"

signed=$out/railroad-$code.apk
apksigner sign --ks "$keystore" --v4-signing-enabled false --out "$signed" "$unsigned"
got=$(apksigner verify --print-certs "$signed" | sed -n 's/^Signer.*certificate SHA-256 digest: //p' | sort -u)
if [ "$got" != "$want" ]; then
  rm "$signed"
  die "that keystore is not the recorded key: it signed as $got"
fi

sha=$(shasum -a 256 "$signed" | cut -d' ' -f1)
cat >"$out/notes.md" <<EOF
SHA-256 of railroad-$code.apk: $sha
Signing certificate SHA-256: $got
Built from $commit by https://github.com/$repo/actions/runs/$run
EOF
echo "Signed $signed. Nothing is published. To publish it:"
echo "  gh release create $tag '$signed' --repo $repo --target $commit --title 'Android $name ($code)' --notes-file '$out/notes.md'"
