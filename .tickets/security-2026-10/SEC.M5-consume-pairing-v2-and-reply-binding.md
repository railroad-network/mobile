# SEC.M5 — Consume the commit-then-reveal pairing and the bound channel replies

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** RRN-M-016 (Medium — the code half; RRN-M-001 August), RRN-M-018 (Low;
supersedes RRN-M-009).
**Crates / paths:** `src/network/Pairing.ts`, `src/network/StationClient.ts`,
`src/network/stationNonce.ts`, `src/crypto/ffi.ts`, `src/crypto/registerNativeFfi.ts`,
`src/generated/*` (regenerated), `src/ledger/useLedger.ts` (error copy),
`src/screens/join/Pair.tsx`, `.station-version`, `README.md`, `SECURITY.md`;
`__tests__/` and two copied fixtures.
**Depends on:** **SEC.11 merged** (ratified ADR-0008 Clarification; v2 handshake, six FFI
functions, `cross_platform_pairing_v2.json`), **SEC.12 merged** (v2 envelope, reply
binding, nonce rule, `cross_platform_channel.json`), **SEC.M4 merged** (same files:
`Pairing.ts` host validation, Pair.tsx active-station step). Where the merged station
PRs or the ratified Clarification differ from the names below, **they win**; adapt and
list the divergence in the PR body. If the Clarification struck a part, stop and ask.
**Branch:** `fix/pairing-v2-and-bound-replies`
**PR title:** `fix(network): pair with the commit-then-reveal code and accept only replies bound to their request`

> **Provenance.** RRN-M-016 code half: the phone shows 8 hex characters of
> `blake3(tag ‖ station_pk ‖ mobile_pk)` (`Pairing.ts:43,194-200`) — static public
> inputs, no commitment — so a LAN party grinds ~2^32 keys for a matching code, or
> plants a second pending row the operator confirms by address; the confirm screen
> shows only the code, never the phone's own address (`Pair.tsx:240-283`). The header
> claims the comparison "catches" a man-in-the-middle (`Pairing.ts:12-13`). RRN-M-018:
> `openReply` checks seal, signature, version and the echoed nonce only
> (`StationClient.ts:981-1026`); the phone's counter restarts at 1 after a restore,
> circle recovery or factory reset (`stationNonce.ts:91-102`) while the station
> resets its mark on re-pair, so a reply recorded earlier verifies again for a new
> request at the same nonce, and write hooks then report success the station never
> saw. Station halves: RRN-A-023 (SEC.11), RRN-A-024 (SEC.12). Traced.

## Goal

The phone pairs only through the v2 handshake: it commits to its nonce before seeing
the station's, verifies the station's offer, sends the station-bound finish, and shows
the 10-character code (`XXXXX-XXXXX`) beside its own address for the operator to type.
Every channel request is envelope v2; a reply is accepted only if it is a v2 reply
naming this member and the hash of this exact request. The transport nonce never
restarts below a value the station has seen.

## Pre-decisions (maintainer-recorded; implement as written)

1. **No layout code in TypeScript for pairing.** Add the six SEC.11 FFI functions to the
   `RrnCryptoFfi` interface (`ffi.ts:186-268`) and `registerNativeFfi.ts`:
   `pairingNonce()`, `pairingCommitment(mobilePk, mobileNonce)`,
   `pairingStartSignedBytes(mobilePk, commitment, requestedAt)`,
   `pairingOfferSignedBytes(stationPk, mobilePk, commitment, stationNonce)`,
   `pairingFinishSignedBytes(stationPk, mobilePk, commitment, stationNonce, mobileNonce)`,
   `pairingCode(stationPk, mobilePk, mobileNonce, stationNonce)`. Bump `.station-version`
   to the commit carrying SEC.11 + SEC.12, run `yarn ubrn:android` and `yarn ubrn:ios`,
   commit the regenerated `src/generated/*`. Delete `requestSignedBytes`,
   `responseSignedBytes`, `confirmationCode`, `generateToken`, the v1 tags and
   `SAS_HEX_LEN` from `Pairing.ts`.
2. **`requestPairing` runs both rounds** (SEC.11 pre-decisions 1 and 3):
   (a) `mobileNonce = pairingNonce()`, `commitment`, sign the start bytes, `POST
   /pair/start` `{v: 2, mobile_address, commitment, requested_at, signature}`;
   (b) parse `{station_address, station_nonce, signature}`; if the `Station` carries a
   TXT `address` claim and it differs from `station_address` → failure
   `{ok: false, error: 'station-mismatch'}` (checked **before** the signature, as
   `rrn wallet` does); verify the offer signature with the parsed key → else
   `'unverified'`; (c) sign the finish bytes, `POST /pair/finish` `{v: 2, mobile_address,
   station_address, mobile_nonce, signature}`, expect `{status: 'awaiting-operator'}`
   (anything else → `'malformed'`); (d) `code = pairingCode(...)`. `PairingSuccess.sas`
   is renamed **`code`**. The nonce never leaves the function except inside the finish.
3. **New failures and copy** (`Pair.tsx` `failureMessage`): `'station-mismatch'` →
   `A different station answered than the one you chose. Don’t pair — check the
   network and try again.`; HTTP 404 from `/pair/start` → `'station-outdated'` →
   `This station needs updating before it can pair with this app.` The 400 bodies keep
   flowing through SEC.M8's fixed-copy mapping if it has merged; otherwise as today.
4. **Confirm screen shows the code and the phone's address.** Code rendered
   `XXXXX-XXXXX` (as returned), `accessibilityLabel` spells each character. Under it,
   `Your phone` with `shortAddress(wallet.address)` in large mono and the full address
   as a selectable caption. Copy replaces "reads out a code. It should match this one
   exactly" with: `Show the operator this code and your phone’s address. They find your
   address in the station’s list and type the code; the station checks it against its
   own.` Keep `Codes match — pair` / `They don’t match` as the two actions; the
   info Banner keeps "Only pair if they match".
5. **Envelope v2 on every request.** `ENVELOPE_VERSION = 2` (`StationClient.ts:42-43`);
   the request map is otherwise unchanged. Keep the exact `payload` bytes built by
   `buildPayload` for the hash: `requestHash = Hash.of(concat(utf8("rrn-channel-request-v2"),
   payload))`.
6. **`openReply` check order** (SEC.12 pre-decision 8): seal opens → signature over
   `concat(utf8("rrn-channel-resp-v2"), payloadJsonBytes)` → `v === 2` → `nonce ===
   sent` → `recipient === hex(own public key)` → `request_hash === hex(requestHash)`.
   The first four failures keep today's kinds; a wrong/missing `recipient` or
   `request_hash`, or a v1 reply, throws a new `StationErrorKind` **`'request-mismatch'`**
   (`station reply does not answer this request`). `openReply` takes `{nonce,
   requestHash}`. `/subscribe` replies (including heartbeats) go through the same check.
   Write hooks surface it as: `The station’s reply didn’t match this request, so nothing
   is confirmed. Try again.`
7. **Nonce rule** (SEC.12 pre-decision 7): `nextNonce(address, store, now = Date.now)`
   returns `max(last + 1, now())`, persisted before use under the existing lock. With
   SEC.M7's decision, unpairing never clears it; a device that lost its counter jumps
   above the station's retained mark on its first request. `Number.isSafeInteger` is
   asserted on the result.
8. **Fixtures, copied byte-for-byte** (never regenerated here):
   `station/crates/rrn-identity/tests/fixtures/cross_platform_pairing_v2.json` →
   `__tests__/fixtures/cross_platform_pairing_v2.json`;
   `station/crates/rrn-station/tests/fixtures/cross_platform_channel.json` →
   `__tests__/fixtures/cross_platform_channel.json`. Delete
   `__tests__/fixtures/cross_platform_pairing.json` and `pairingCrossPlatform.test.ts`
   (the station deleted the v1 fixture).
9. **No v1 fallback anywhere.** The phone never sends a v1 envelope or calls `/pair`;
   a v1 reply is a `request-mismatch`.

## Read first

- `station/docs/adr/0008-mobile-station-transport.md` — the dated Clarification SEC.11
  added (Parts A and B); `station/docs/spec/pairing.md`; the SEC.11 and SEC.12 PR bodies'
  mobile handoff sections; `.tickets/security-2026-10/SEC.11-*.md`, `SEC.12-*.md`.
- `../mobile/README.md` (`:50-52` pairing claim), `CONTRIBUTING.md` (DCO: `git commit -s`),
  `SECURITY.md` (`:44-48`), `docs/security/audit-2026-10.md` RRN-M-016, RRN-M-018;
  PROCESS.md "Mobile-repo tickets".
- `src/network/Pairing.ts` (whole); `src/screens/join/Pair.tsx:44-60,90-170,238-283`;
  `src/network/StationClient.ts:42-56,68-82,840-930,981-1026,1843-1848`;
  `src/network/stationNonce.ts:85-120`; `src/crypto/ffi.ts:186-280`,
  `src/crypto/registerNativeFfi.ts`.
- Tests: `__tests__/pairing.test.ts`, `pairingCrossPlatform.test.ts` (pattern for a
  fixture-backed fake FFI), `pairingScreen.test.tsx`, `stationClient.test.ts`
  (`fakeFfi` `:200-216`; nonce/verify tests `:302-380`), `stationNonce.test.ts`,
  `stationSubscription.test.ts`, `backgroundSync.test.ts`.

## Design (implement exactly)

### Step 1 — FFI surface
Bump `.station-version`, regenerate, wire the six functions (1). Check: `yarn tsc --noEmit`.

### Step 2 — handshake
Rewrite `requestPairing` (2–3); rewrite the `Pairing.ts` header: the code authenticates
both static keys and one fresh nonce per side, fixed before either is revealed (ADR-0008
Clarification); a key search cannot target it. Check: `yarn test pairing`.

### Step 3 — confirm screen (4). Check: `yarn test pairingScreen`.

### Step 4 — channel v2 and nonce (5–7). Check: `yarn test stationClient stationNonce
stationSubscription backgroundSync`.

### Step 5 — fixtures, docs, full gate (8).

## Tests (must exist and pass)

- **`pairingV2CrossPlatform.test.ts` › `emits the fixture's start and finish and derives
  its code`** — fake FFI backed by `cross_platform_pairing_v2.json` (each function
  asserts its inputs equal the fixture's and returns the fixture's output); a stub
  station serves the fixture's offer: the two POST bodies equal the fixture's
  fields, and `result.code` equals the fixture code.
- `pairing.test.ts` › `a station whose address differs from the advertised one is
  refused before verification`; `› an offer signed over another commitment is
  unverified`; `› the finish is not sent when the offer fails`; `› 404 on /pair/start is
  station-outdated`; `› /pair is never called`.
- `pairingScreen.test.tsx` › `the confirm step shows the code and the phone's own
  address`.
- **`channelCrossPlatform.test.ts` › `a reply bound to another request is refused`** —
  regression for RRN-M-018, **fails today**: fake FFI backed by
  `cross_platform_channel.json`; the fixture's v2 `ok` reply verifies for the fixture
  request; its negative vector (different `request_hash`) throws `request-mismatch`.
  The PR body notes `main`'s `openReply` accepts the negative vector (nonce matches).
- `stationClient.test.ts` › `requests carry v: 2`; `› a v1 reply is a request-mismatch`;
  `› a reply naming another recipient is a request-mismatch`; `› a reply signed without
  the tag is unverified`; `› subscribe heartbeats are checked the same way`.
- **`stationNonce.test.ts` › `the nonce never restarts below the clock floor`** —
  regression, **fails today**: empty store, `now = () => 1_800_000_000_000` →
  `1_800_000_000_000`; a stored `5` with that clock → the clock value; a stored value
  above the clock → `last + 1`.

## Docs

- `../mobile/docs/security/audit-2026-10.md`: **Update (<date>, PR #N)** under RRN-M-016
  (code half closed: v2 commit-then-reveal, 50-bit station-bound code typed by the
  operator, own address shown; host half closed by SEC.M4's PR) and RRN-M-018 (v2
  replies bound to recipient and request hash, time-floored nonce). Under the August
  status table rows RRN-M-001 / RRN-M-009, nothing — SEC.M9 refreshes that table.
- `../mobile/README.md:50-52`: "an 8-character code compared aloud with the operator" →
  "a 10-character code the operator types into the station, which checks it".
- `../mobile/SECURITY.md:44-48`: "a TOFU pairing bond secured by the in-person code
  comparison" → "a TOFU pairing bond secured by a commit-then-reveal handshake and a
  10-character code the operator checks; channel replies are bound to the request they
  answer."
- The `Pairing.ts` header rewrite (the audit's "comparison catches it" mismatch).

## Acceptance

- `yarn lint && yarn tsc --noEmit && yarn test` green; the regression tests fail on
  `main` (or cannot be expressed there) and pass on the branch.
- `grep -rn "rrn-pair-req-v1\|SAS_HEX_LEN\|ENVELOPE_VERSION = 1\|'/pair'" src` is empty.
- `cmp` of both copied fixtures against the station tree at `.station-version` is clean.
- The Android debug build starts and pairs against a station at `.station-version`
  (manual; record it in the PR body — CI's android job builds it).
- PR body cites RRN-M-016, RRN-M-018, the ADR-0008 Clarification, and the SEC.11 / SEC.12
  station PRs it consumes.

## Out of scope

- Discovery conflicts, host validation, the active station — **SEC.M4** (prerequisite).
- Unpair clearing the credential/cursor; not clearing the nonce — **SEC.M7**.
- HTTP error-body copy, size caps, redirects — **SEC.M8**.
- The docs site's pairing page (`members/…`) — human / station **SEC.26** pass; name it in
  the PR body.
- Removing v1 from the station — station follow-up after this ships.

## Reviewer prompt must include

1. The phone's nonce is generated by the FFI, committed before the start is sent, and
   revealed only in the finish after the offer signature verified; no TypeScript
   reimplements a pairing layout or the code renderer.
2. The TXT-claim check runs before signature verification, and a manual station (no
   claim) still pairs.
3. `openReply` enforces all six checks in the stated order on `/rpc` and `/subscribe`;
   the request hash is over the exact payload bytes sent, with the tag.
4. `nextNonce` is time-floored, persisted before send, and never decreases.
5. Fixtures are byte-identical copies; DCO `Signed-off-by` on every commit; no ticket or
   model names in the diff.
