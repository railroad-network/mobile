# SEC.M9 — CI and release hardening; stale copy and docs

**Repo:** mobile (executes in `../mobile`; never edits Rust)
**Fixes:** RRN-M-029 (Low; includes August RRN-M-006), RRN-M-030 (Info).
**Crates / paths:** `.github/workflows/ci.yml`, `android/app/build.gradle`,
`android/app/proguard-rules.pro`, new `scripts/ci-release-smoke.sh`, `.yarnrc.yml`,
`package.json` (`resolutions`), `ios/RailroadMobile/Info.plist`,
`src/ledger/outbox.ts` (renamed), `src/ledger/{useLedger,index}.ts`,
`src/screens/main/{Home,Send,TransactionDetail,FactoryReset,History,Diagnostics}.tsx`,
`src/wallet/proposal.ts`, `src/network/pairedStation.ts`, `src/diagnostics/crashReport.ts`,
`SIDELOAD.md`, `README.md`, `SECURITY.md`, `docs/security/audit-2026-{08,10}.md`.
**Depends on:** SEC.M1–SEC.M8 merged (last mobile ticket: its final sweep checks
their doc fixes). No station change, no FFI change, no fixture change.
**Branch:** `fix/ci-release-hardening-and-stale-copy`
**PR title:** `fix(release): fail unsigned release builds, enable R8, gate advisories, and correct stale copy`

> **Provenance.** Traced by reading at `23db157`. `build.gradle:121` signs a
> release with the stock debug key when `RRN_UPLOAD_*` is unset; `:60`
> `enableProguardInReleaseBuilds = false` (August RRN-M-006); `ci.yml` has no
> advisory step, no `permissions:`, every action pinned by tag; `yarn npm audit`
> reports 54 advisories, three in the shipped bundle (`nanoid`,
> `decode-uri-component`, `text-encoding`). Pilot users get `app-release.apk`
> with nothing to check it against. The copy says an outbox exists (`Home.tsx:164`,
> `ledger/outbox.ts`, `Send.tsx:10-11`) — the app is online-only for signing —
> and `TransactionDetail.tsx` shows "✓ Verified" that nothing on the device verified.

## Goal

A release build either carries the maintainer's key or fails; R8 is on and a CI
smoke run proves the minified app launches and loads the Rust FFI; CI fails on a
moderate+ advisory in a shipped dependency; a member can check an APK's SHA-256
and signing-certificate fingerprint; every user-facing string and header comment
named in RRN-M-030 says what the code does; the README and SECURITY.md describe
the October review honestly.

## Pre-decisions (maintainer-recorded; implement as written)

1. **No debug-key fallback.** In `buildTypes.release` set `signingConfig
   signingConfigs.release` only when `hasReleaseSigning`; otherwise leave it unset
   and add, after the `android {}` block, a `gradle.taskGraph.whenReady` check that
   throws `GradleException("Release signing is not configured (RRN_UPLOAD_STORE_FILE
   and friends, see SIDELOAD.md). A release build never falls back to the debug key.")`
   when any task named `assembleRelease`, `bundleRelease`, `packageRelease` or
   `installRelease` is in the graph. No escape-hatch property. Rewrite the
   `:118-120` comment to match. Debug builds unchanged.
2. **R8 on:** `enableProguardInReleaseBuilds = true`; keep
   `getDefaultProguardFile("proguard-android.txt")` (AGP 8.12, the RN template's
   choice — do not switch to `-optimize` in this ticket). Notifee,
   background-fetch, svg, reanimated and worklets ship consumer rules; RN's AAR
   keeps `@DoNotStrip`/`@ReactModule`. Append to `android/app/proguard-rules.pro`
   (one comment line each, no model names):
   `-keep class com.railroadnetworkmobile.** { *; }` (JNI: `cpp-adapter.cpp`
   binds `Java_com_railroadnetworkmobile_RrnMobileFfiModule_*` by name),
   `-keep class com.margelo.nitro.** { *; }` (Nitro core, discovery, vision-camera,
   nitro-image: C++ resolves hybrid classes by name),
   `-keep class com.oblador.keychain.** { *; }`, `-keep class com.rncamerakit.** { *; }`
   (no consumer rules shipped), `-keep class org.railroadnetwork.mobile.** { *; }`
   (`BatteryOptimizationModule`). Conservative keeps over a smaller APK; narrowing is
   later work. Update `SIDELOAD.md:12` ("is **not** minified") accordingly.
3. **Release smoke in CI** (proves 1 and 2 without the real key): a step before the
   emulator runner generates a throwaway keystore with `keytool -genkeypair`
   (alias `ci-throwaway`, random passwords from `openssl rand -hex 16`) and exports
   `ORG_GRADLE_PROJECT_RRN_UPLOAD_{STORE_FILE,STORE_PASSWORD,KEY_ALIAS,KEY_PASSWORD}`
   via `$GITHUB_ENV`. The emulator-runner `script:` runs `bash scripts/ci-release-smoke.sh`
   after the existing `yarn android --no-packager` (the runner executes each script
   line in its own shell, so the logic lives in the script): `cd android &&
   ./gradlew assembleRelease -PreactNativeArchitectures=x86_64`, `adb install -r`
   the APK, `adb logcat -c`, `adb shell am start -W -n
   org.railroadnetwork.mobile/.MainActivity`, wait 20 s, then fail if `adb shell
   pidof org.railroadnetwork.mobile` is empty or `adb logcat -d` contains `FATAL
   EXCEPTION` or `UnsatisfiedLinkError` or `ClassNotFoundException`. A second step
   asserts the missing-key failure: `./gradlew assembleRelease` with the env vars
   unset exits non-zero and prints "never falls back to the debug key". (If the
   debug install already left the app installed, `adb uninstall` first — debug and
   release signatures differ.)
4. **Advisory gate** (Yarn 4.17.1, `yarn npm audit`): new job `audit` in `ci.yml`
   runs `yarn npm audit --recursive --environment production --severity moderate`
   (blocking) and `yarn npm audit --all --recursive --severity high` with
   `continue-on-error: true` (report-only; build tooling). For the three bundled
   advisories: run `yarn npm audit --recursive --environment production --json` and
   `yarn why <pkg>`; where a patched version satisfies the parent's range, add it
   under `package.json` `resolutions` and confirm with `yarn install` + tests;
   where none exists, add the advisory id to `npmAuditIgnoreAdvisories` in
   `.yarnrc.yml` with a comment (package, why it is unreachable, "review by
   2027-01-31") and list it in a new SECURITY.md "Accepted advisories" table with
   the same expiry. Do not change `npmMinimalAgeGate` or `enableScripts`.
5. **Workflow token and pins:** top-level `permissions: { contents: read }`; every
   `uses:` pinned to a full 40-character commit SHA with a trailing `# vN.N.N`
   comment (`actions/checkout`, `setup-node`, `cache`, `setup-java`,
   `android-actions/setup-android`, `ruby/setup-ruby`,
   `reactivecircus/android-emulator-runner`). Resolve each SHA with
   `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereference annotated tags).
   Add `.github/dependabot.yml` (`github-actions` and `npm`, weekly). The
   duplicate push+pull_request trigger is left alone.
6. **APK verification for recipients.** SIDELOAD.md "Every release" gains: `shasum
   -a 256 app-release.apk` and `apksigner verify --print-certs` (record the
   `Signer #1 certificate SHA-256 digest`), published together in the GitHub release
   notes for each APK, with the certificate fingerprint also pinned in SIDELOAD.md
   under a new "Release signing certificate" heading as `SHA-256: <to be filled by
   the maintainer from rrn-release.keystore>` — the session leaves that placeholder;
   filling it is a human step. The pilot-user half gains a "Check the file before
   installing" step: compare the checksum (`certutil`/`shasum`/a phone checksum
   app) to the release notes, and, after install, that an update installs over the
   existing app (Android refuses a different signer).
7. **Stale copy (exact strings):**
   - `Home.tsx:164` → "Showing your last synced balance. Payments, confirmations and
     votes need the station — nothing is queued while you're offline."
   - `src/ledger/outbox.ts` → `git mv` to `src/ledger/recentlySubmitted.ts`; exports
     `getRecentlySubmitted`, `addRecentlySubmitted`, `clearRecentlySubmitted`; delete
     `outboxCount` and its `ledger/index.ts:30` re-export (no importers). New header:
     an in-memory display overlay of payments the station has **already accepted**
     (`useEnqueueTransaction` runs after `submitSignedRecord` resolves), kept only
     until the station's transaction view lists them; not persisted, not a queue.
     Rename `useEnqueueTransaction` → `useShowSubmittedTransaction`. Update importers:
     `useLedger.ts` (`:12`, `:65`, `:111-119`, `:797-813`), `FactoryReset.tsx:8,17,38`,
     `History.tsx:4`, `__tests__/useLedger.test.ts`.
   - `Send.tsx:1-20` header and `proposal.ts:25-30` ("What is NOT here"): describe the
     real flow — the proposal is submitted to the station before Send reports
     success; on failure nothing is queued. Drop legacy milestone/ticket codes in
     every header this ticket touches.
   - `TransactionDetail.tsx`: `SignatureRow` label "Verified" → "Recorded", the
     `✓` stays only when the station reports the signature present, and the caption
     under the rows reads "As reported by the station. This phone does not re-check
     these signatures." Remove the "View on station log" button, its `showLogNote`
     state and the placeholder text (`:9`, `:308-316`).
   - `pairedStation.ts:9-12`: delete the re-discovery claim; state that the host is
     a hint, and when it stops answering the member re-pairs or picks the station from
     discovery (reconcile with whatever SEC.M4 left in this header).
   - `crashReport.ts`: `formatCrashReport`/`formatCrashReports` prepend the line
     "This report may include addresses or your station's network name. Share it
     only with your community's organizer or the maintainer."; `Diagnostics.tsx`
     shows the same sentence above "Copy all".
   - `Info.plist`: add `NSFaceIDUsageDescription` = "Railroad Network uses Face ID
     to unlock your wallet key when you turn on biometric unlock."
8. **Network metadata (M-030 first bullet) is documented, not changed:** SECURITY.md
   gains a residual: the app contacts its stored station host on every network it
   joins (≤30 s while unlocked, ~15 min in background when enabled), and on iOS
   that means an mDNS query for the station's `.local.` name on foreign networks.
9. **README.** Status blurb (`:5-12`) and "Audit status" (`:147-171`): keep the
   August paragraph, add an October 2026 paragraph — internal AI-assisted review at
   `23db157`, **1 High, 6 Medium, 11 Low, 1 Info**, report at
   `docs/security/audit-2026-10.md`, with the remediation state at merge time stated
   per severity (no "all fixed" unless the report's Update paragraphs say so). Remove
   "found no High-severity issues" from the status blurb. Keep "online-only for
   signing" verbatim. `:47` → "passphrase unlock on every launch, with an optional
   biometric gate". SECURITY.md "What is already public" lists the October report.

## Read first

- `../mobile/docs/security/audit-2026-10.md` RRN-M-029/030 (`:418-463`) and
  "Documentation that the code does not back" (`:521-542`); `audit-2026-08.md:266`.
- `.github/workflows/ci.yml`; `android/app/build.gradle:60,91-131`;
  `android/rrn-ffi/build.gradle:1-12,110-114`; `android/rrn-ffi/cpp-adapter.cpp`;
  `SIDELOAD.md`; `.yarnrc.yml`; `src/ledger/useLedger.ts:797-960`.

## Tests (must exist and pass)

- `__tests__/home.test.tsx` — offline banner shows the new sentence and not "will send".
- `__tests__/useLedger.test.ts` — existing overlay tests ported to the renamed API.
- `__tests__/transactionDetail.test.tsx` — "Recorded" + the station-reported caption;
  no "Verified"; no "View on station log" button (replaces `:120-128`).
- `__tests__/diagnosticsScreen.test.tsx` / `crashLog.test.ts` — copied text begins
  with the identifiers line.
- `__tests__/staleCopy.test.ts` (new) — greps `src/` for `outbox`, `will send when
  you reconnect`, `re-discovers`, `Verified'` and fails on any hit (regression guard).
- CI: `android-build` release smoke and the missing-key assertion green; `audit` job
  green (blocking half).

## Docs

- `docs/security/audit-2026-10.md`: **Update (<date>, PR #N)** under RRN-M-029
  (signing fails closed, R8 on with CI launch smoke, advisory gate, read-only token +
  SHA pins + Dependabot, checksum/fingerprint publication; GitHub settings items listed
  as human follow-ups) and under RRN-M-030 (each bullet: fixed, or documented residual
  for network metadata); status-table row RRN-M-006 → "**Closed** (PR #N)".
- `docs/security/audit-2026-08.md` under RRN-M-006: **Update (<date>, PR #N)** — R8 enabled.
- SECURITY.md, SIDELOAD.md, README.md per pre-decisions 4, 6, 8, 9.

## Acceptance

- `yarn tsc --noEmit && yarn lint && yarn test` green; CI green including `audit`.
- `! grep -rn "outbox" src` and `! grep -rn "signingConfigs.debug" android/app/build.gradle | grep release`.
- `grep -c "uses: .*@[0-9a-f]\{40\}" .github/workflows/ci.yml` equals the count of `uses:` lines.
- **Final sweep:** for every bullet in the report's "Documentation that the code does
  not back", confirm the owning ticket fixed it in this repo (SECURITY.md keystore /
  biometric / background-credential lines and `backgroundCredential.ts`/`constants.ts`
  → SEC.M7; `SignCharter.tsx:13-15` → SEC.M3; `RecoveryIntro.tsx` → SEC.M6;
  `GenerateWallet.tsx:8` → SEC.M2; `Pairing.ts:253-254` → SEC.M8; `ffi.ts:98-99` →
  SEC.M6; README pairing-code length vs. what SEC.M5 shipped). Fix any straggler here
  and list it in the PR body; station threat-model lines are SEC.26's.
- PR body lists the human steps: branch protection on `main`, secret scanning,
  Dependabot alerts in repo settings, filling the certificate fingerprint, the
  docs-site "Install the app" page update, one manual install of the R8 build on the
  pilot phone (onboard, pair, send).

## Out of scope

- Keystore gates, biometric persistence, lock/destroy, unpair clearing — SEC.M7.
- Error bodies, redirects, counterparty text — SEC.M8. Recovery copy — SEC.M6.
- Any offline/outbox screen: the app stays online-only for signing.
- Station threat model and red-team checklist mobile sentences — SEC.26.

## Reviewer prompt must include

1. A release task without `RRN_UPLOAD_*` fails; debug builds and `yarn android` do
   not; no path assigns `signingConfigs.debug` to release.
2. The smoke script really exercises the minified APK (release variant installed,
   launched, FFI loaded) and fails on crash; keystore secrets never echoed.
3. Every `uses:` is SHA-pinned, `permissions` is read-only, and the blocking audit
   command covers transitive production dependencies.
4. No string in `src/` implies queuing, offline signing, or device-side signature
   verification; README keeps "online-only for signing" and the October counts match
   the report.
5. No AI model name in any committed file (the audit reports keep their own "Performed by" line); no ticket id or finding id in `src/`, scripts, Gradle or workflow
   comments.
