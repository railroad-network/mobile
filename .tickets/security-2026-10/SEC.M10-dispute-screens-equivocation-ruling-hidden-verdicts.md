# SEC.M10 — Dispute screens: equivocation case ruling and re-seat; live juror verdicts hidden until close

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** the mobile halves of RRN-A-042 (Low; Part A) and RRN-A-040 / SEC.20 C2
(Low; Part B). Part A also extends RRN-M-015's rule to two new signed kinds.
**Crates / paths:** Part A: `src/wallet/dispute.ts`, `src/wallet/verifiedRecord.ts`
(created by SEC.M3), `src/network/StationClient.ts`, `src/ledger/useLedger.ts` and
`src/ledger/index.ts`, new `src/screens/main/EquivocationCases.tsx` and
`EquivocationCase.tsx`, `src/navigation/types.ts`, `RootNavigator.tsx`,
`src/screens/main/Community.tsx`, `src/crypto/ffi.ts` + `registerNativeFfi.ts` +
`src/generated/*` (only if the variant below is new at `.station-version`), a copied
fixture, `__tests__/`. Part B: `src/screens/main/DisputeDetail.tsx`,
`StationClient.ts` types.
**Depends on:** **SEC.23 merged** (the four channel methods). **SEC.M3 Part B merged**
(`signedRecordOpen`, `verifiedRecord.ts`, the fail-closed banner). Part A's signing also
needs the `rrn.credit.equivocation` arm of `signed_record` / `signed_record_open`,
which **SEC.23 pre-decision 10** adds (see pre-decision 1 here). Part B needs **SEC.20 PR-1 with C2 ratified**. If a dependency is missing,
ship what is unblocked, mark the board row `PR open (#N) — <part> blocked on <SEC id>`,
and stop.
**Branch:** `fix/equivocation-ruling-screens`
**PR title:** `fix(disputes): rule on and re-seat equivocation cases from verified records; hide live juror votes`

> **Provenance.** RRN-A-042: no route outside tests reaches an equivocation ballot or
> re-seat, so every case lapses and its penalty (both reputation dimensions zeroed,
> certificates blocked, ADR-0025 §4–§5) cannot be overturned. That holds even for a
> good-faith fork from a restored wallet, which is ADR-0025's canonical overturn
> (`0025-equivocation-dispute-cases.md:177-178`). SEC.23 adds the channel surface; the
> app has no screen. A ballot signs `{kind, equivocation_id, juror, round, decision,
> cast_at}` (`rrn-dispute/src/equivocation.rs:137-147`). Its `equivocation_id` is the
> content id of the station-signed `rrn.credit.equivocation` record
> (`rrn-ledger/src/escrow.rs:468`, `:602-646`), and its meaning (subject, basis,
> evidence) would otherwise come from station JSON. That is RRN-M-015's pattern again.
> RRN-A-040: `DisputeDetail.tsx:198-226` shows every juror's live verdict and the
> uphold/reject tally. Traced.

## Goal
**Part A:** a member can list equivocation cases and open one. A seated juror casts
confirm or overturn, and a non-subject member re-seats a lapsed case. Both are signed
only over a case id whose record the phone fetched as signed bytes and opened through
the FFI. The screen shows that record's subject, basis and evidence, never the
station's JSON. **Part B:** the dispute screen renders the ratified C2 policy, and
infers no tally from hidden verdicts.

> **Update (2026-12-12), from station PR #109 and its two reviews. Read before the pre-decisions.**
> - `signed_record_open` takes a `station_key` argument (the community station key) and refuses
>   `SignerNotStation` / `BadEvidence`. It now also runs the replica's evidence check, so an opened record
>   proves the conflict, except that a `cert_overspend` record's cap cannot be checked without the
>   certificate: the screen must not say the cap was crossed unless it has the certificate.
> - Basis strings are `cert_overspend`, `cert_return`, `outbox_fork` (pre-decision 8 updated).
> - Outbox-fork evidence items carry `record_kind` and `record_signer`. A fork entry can carry a spend
>   naming the subject as sender that another member signed; the evidence row must show `record_signer`
>   when it differs from the subject.
> - Ruling needs two of three ballots; the operator CLI casts only the station wallet's. Until this ticket
>   ships, cases still lapse in practice, so this ticket is what actually closes the RRN-A-042 pilot gate.
> - Optional follow-up (station): hand the opener the certificate so the within-cap case closes
>   (`cert_id` hashes the certificate bytes, cap included).

## Pre-decisions (maintainer-recorded; implement as written)
Part A:
1. **Binding (SEC.23 pre-decision 10).** On its own, SEC.19's `signed_record` serves
   only `rrn.tx.proposal` and `rrn.gov.proposal`. Its FFI `signed_record_open` returns
   only `TransactionProposal | GovernanceProposal` (SEC.19 pre-decisions 4 and 8).
   Neither covers `rrn.credit.equivocation`; **SEC.23 pre-decision 10 grows both**:
   `signed_record` serves that kind by its id (the log content hash is the
   `EquivocationId`, which `equivocation_cases` already relies on at
   `equivocation.rs:349`), and `signed_record_open` gains an `EquivocationRecord`
   variant. The variant must check `Hash::of(body) == expected_id`, signer == the
   station key the phone passes in, and every evidence item's signature by the
   subject. It returns at least `{id, subject, basis, certId?, position?, recordedAt,
   evidence: [{signer, kind, amountCenti?, receiver?}]}`. If that is absent at the
   `.station-version` this session can pin, ship the **read-only** list and detail
   (no ballot or re-seat buttons, a muted note `Ruling from the app needs a station
   update.`) plus Part B, and stop with the board note. **No TypeScript CBOR
   decoding or signature checking** to fill the gap.
2. **Fixture.** `station/crates/rrn-dispute/tests/fixtures/cross_platform_equivocation_jury.json`
   exists (ballot: overturn, round 0; re-seat: round 1). **Mobile has no copy and no
   builders** (`grep -ri equivocation src __tests__` is empty at `23db157`). Copy it
   byte-for-byte to `__tests__/fixtures/`. It carries pubkeys, fields,
   `canonical_hex` and `signature_hex`, but no seed and no `payload` tree, so the jest
   FFI is a lookup: `canonicalBytes` returns `canonical_hex` only when the shipped tree
   deep-equals the tree the test writes from `equivocation.rs:137-147` / `:174-183`. No
   station fixture change.
3. **Builders** in `src/wallet/dispute.ts`, in the existing style:
   `createSignedEquivocationBallot(wallet, caseIdHex, round, decision: 'confirm' |
   'overturn', castAt)` → `{kind: 'rrn.dispute.equivocation_ballot', equivocation_id:
   bytes(32), juror: bytes(pk), round: int, decision: text, cast_at: int}`.
   `createSignedEquivocationReseat(wallet, caseIdHex, round, requestedAt)` →
   `{kind: 'rrn.dispute.equivocation_reseat', equivocation_id, requester: bytes(pk),
   round, requested_at}`. Each returns `{payloadBytes, signature, …}` like
   `SignedVerdict`.
4. **Client** (SEC.23 pre-decision 1; merged names win): `equivocationCases()` →
   `{cases}`, `equivocationCase(caseIdHex)`, `submitEquivocationBallot` (field
   `signed_ballot`), `submitEquivocationReseat` (field `signed_reseat`). Extend the
   `submitSignedRecord` unions (`StationClient.ts:222-262`). The `EquivocationCaseView`
   type mirrors SEC.23 pre-decision 5. Seat verdict is `'overturn' | 'confirm' |
   'awaiting'`, plus `'cast'` if Part B's policy is (a).
5. **Verification.** `openEquivocationRecord(fetched, caseIdHex, stationPk)` in
   `verifiedRecord.ts` follows SEC.M3 pre-decision 7, with `'wrong-variant'` as the
   reason when a different variant comes back. The read is SEC.M3's
   `useSignedRecord(case_id)`. Sign over `case_id` (the canonical opener id), never an
   `attached` id.
6. **Hooks** take verified records: `useCastEquivocationBallot()` →
   `(v: VerifiedEquivocation, round: number, decision) => Promise<WriteResult>` and
   `useReseatEquivocation()` → `(v, round)`. They invalidate the new keys
   `ledgerKeys.equivocationCases` / `equivocationCase`. Reads:
   `useEquivocationCases()` (`staleTime: 0`) and `useEquivocationCase(id)` (polls at
   `DISPUTE_POLL_MS`, `useLedger.ts:84`). Signing is online-only. Nothing is queued.
7. **`round` stays station-asserted.** It comes from the view (`round`,
   `next_reseat_round`). The gate counts a ballot only in a round where the juror holds
   a live seat at admission, and a re-seat only at current+1. A wrong round is refused,
   never misapplied. State this in the PR body as a residual.
8. **Screens.** A `Community.tsx` group `Disputes` holds the row `Equivocation cases`
   ("Members who signed two conflicting commitments — rule on or re-seat a case"). The
   **list** row shows `shortAddress(subject)`, the basis label, `round <n>`, the
   resolution badge, and `Your ballot is awaited` when own seat is `awaiting`. The
   **detail** has a card `What this case is about` drawn from the verified record: the
   subject in full, the basis (`cert_overspend` → `Spent past a headroom certificate`,
   `cert_return` → `Spent past what a certificate return declared`,
   `outbox_fork` → `Signed two different entries at one position`; the underscored
   strings the station view and FFI emit, per station PR #109), the cert id or
   position, recorded time, and one row per evidence item (amount and receiver when
   present). Below it come the panel (seat badges `Overturn` / `Confirm` / `Awaiting`)
   and a `Countdown` to `round_closes_at`. The **juror action**, shown when own seat is
   `awaiting`: choose first, then cast on a second tap, as `DisputeDetail.tsx:300-330`
   does. `Confirm — the evidence holds; the penalty stands` / `Overturn — the evidence
   doesn't hold (for example a fork from a restored wallet); lift the penalty`.
   **Re-seat**: when `resolution === 'lapsed'`, `next_reseat_round` is present, and the
   member is not the subject, offer `Seat a new jury`. Eligibility (established member)
   is the station's call. While loading, buttons are disabled. On
   `RecordUnverifiedError`, show SEC.M3's banner and no action buttons.
9. **Error copy** (gate texts, `rrn-dispute/src/lib.rs:156-200`): `already voted` →
   `You've already cast your ballot.`; `live seat` → `You don't hold a seat on this
   round's panel.`; `cannot be re-seated` → `This case can't be re-seated right now —
   it may already have a new jury, or you aren't eligible.`; `no equivocation case` →
   `Your station doesn't know this case.`; anything else → `Couldn't send it: <message>`.

Part B (C2 as ratified in SEC.20 PR-1; the merged view shape wins):
10. **If (a) "hide until close":** add `'cast'` to `StationJurorVerdict`
    (`StationClient.ts:1379`) and to the equivocation seat type, with label `Voted` and
    variant `neutral`. The jury line renders whatever counts the view still carries,
    never uphold/reject computed from seats. `juryMajority` (`DisputeDetail.tsx:796-804`)
    returns `null` when any seat is `'cast'`, and `escalationResultBanner` falls back as
    it already does. Your own seat still reads `Uphold` / `Reject`. A caption under `The
    jury`: `How each juror voted stays hidden until the dispute closes.` Note that a
    dispute leaves the read once enacted (`useLedger.ts:527-535`), so the app never
    shows other jurors' votes. **A party in `awaiting_appeal` must still learn which way
    the jury ruled** (`The jury has ruled`, `:391`, has no direction today; parties read
    it off the badges). If the merged view exposes the direction, the appeal card says
    `The jury ruled to uphold the dispute` / `…to reject it`. If not, STOP Part B and
    report that SEC.20 needs a follow-up.
11. **If (b) "public":** no logic change. The same caption becomes `Each juror's verdict
    is visible to members as soon as it's cast.`, on both screens.

## Read first
- `../mobile/README.md`, `CONTRIBUTING.md` (DCO: `git commit -s`), `SECURITY.md`;
  PROCESS.md "Mobile-repo tickets"; `.tickets/security-2026-10/SEC.23-*.md`, `SEC.19-*.md`
  (pre-decisions 4 and 8, "Mobile handoff"), `SEC.M3-*.md`, `SEC.20-*.md` (C2), and the
  merged PRs' handoff sections.
- `station/docs/adr/0025-equivocation-dispute-cases.md:115-185`;
  `rrn-dispute/src/equivocation.rs:88-200`, `:243-266`; `rrn-ledger/src/escrow.rs:468-660`;
  the fixture and its generator `rrn-dispute/tests/it/cross_platform_equivocation_jury.rs`.
- Mobile: `src/wallet/dispute.ts` (whole); `src/screens/main/DisputeDetail.tsx:110-270`,
  `:290-560`, `:796-890`; `src/ledger/useLedger.ts:84`, `:125-145`, `:510-660`, `:834-836`,
  `:1065`; `src/network/StationClient.ts:222-262`, `:780-835`, `:1355-1480`;
  `src/screens/main/Community.tsx:40-120`; `src/navigation/types.ts:140-150`.
- Tests to copy from: `dispute.test.ts`, `vouchCrossPlatform.test.ts` (fixture-backed FFI),
  `disputeDetailScreen.test.tsx` (mocks `../src/ledger`), `communityScreen.test.tsx`.

## Design (implement exactly)
### Step 1 — fixture, builders (2–3). Check: `yarn test equivocationJuryCrossPlatform dispute`.
### Step 2 — client, verifier, hooks (1, 4–6); stop the signing half here if the binding is missing. Check: `yarn tsc --noEmit`.
### Step 3 — screens and navigation (7–9). Check: `yarn test equivocationCase communityScreen`.
### Step 4 — Part B (10 or 11). Check: `yarn test disputeDetailScreen`.
### Step 5 — docs, full gate.

## Tests (must exist and pass)
- **`equivocationJuryCrossPlatform.test.ts` › `ballot and re-seat match the station's
  bytes and signatures`**: a fixture-backed FFI (pre-decision 2). Both builders emit
  `canonical_hex`, and the wallet's signature equals `signature_hex`.
- **`equivocationCaseScreen.test.tsx` › `a juror rules on the verified case`**. Fails
  today (no screen). Own seat is `awaiting`. Overturn, then cast: the hook gets the
  verified record and `round` 0.
- **`… › the case shown is the signed record, not the station's JSON`**. The view says
  the subject is Alice; the verified record names Bob. The card shows Bob's address,
  and Alice's appears nowhere in the card.
- `… › no verified record, no ballot or re-seat` (the read rejects, or `IdMismatch`);
  `… › a lapsed case offers re-seat at next_reseat_round to a non-subject only`;
  `… › the subject sees no ballot or re-seat button`;
  `… › read-only when the station lacks the binding`.
- `stationClient.test.ts` › `equivocation reads and writes use the station's method
  and field names`.
- `communityScreen.test.tsx` › `the Disputes group opens equivocation cases`.
- Part B (a): **`disputeDetailScreen.test.tsx` › `other jurors' cast verdicts read Voted
  and no tally is inferred`**, which fails today because `verdictLabel` has no `'cast'`
  arm; `› awaiting_appeal names the jury's ruling`. (b): `› the caption says votes are
  public`.

## Docs
- `../mobile/docs/security/audit-2026-10.md`, under RRN-M-015: "**Update (<date>, PR
  #N)**: equivocation ballots and re-seats follow the same rule. The phone signs only
  over a case id whose station-signed record it fetched and opened through the FFI, and
  it shows that record's subject and evidence."
- `../mobile/README.md:65-66`: "rule as a seated juror, escalate and appeal" → "rule as
  a seated juror, escalate and appeal; rule on or re-seat an equivocation case". Keep
  the online-only statement (`:8`). Nothing here is queued.
- `../mobile/SECURITY.md`: add the C2 policy line from pre-decision 10 or 11.
- PR body (station follow-ups, not edited here): SEC.23's threat-model sentence "The
  phone app has no screen for them yet…" and an RRN-A-042 note in the station report
  ("mobile half shipped, mobile PR #N") go to SEC.26 or the human.

## Acceptance
- `yarn lint && yarn tsc --noEmit && yarn test` green. The regression tests fail on
  `main`.
- `cmp` of the copied fixture against the station tree at `.station-version` is clean.
- `grep -n "caseId: string\|case_id: string" src/ledger/useLedger.ts` shows no signing
  hook.
- PR body cites RRN-A-042, RRN-A-040, RRN-M-015, ADR-0025, and the SEC.23 / SEC.20 /
  SEC.M3 PRs. It states the round residual (7) and which C2 branch shipped.

## Out of scope
The station surfaces and binding (SEC.23, SEC.19). The C2 decision itself (SEC.20).
Notifications for a newly seated juror. Ordinary verdict and ballot verification
(SEC.M3). Counterparty text filtering (SEC.M8). Any offline queue.

## Reviewer prompt must include
1. Ballot and re-seat hooks accept only a verified equivocation record. The id signed is
   the FFI-checked `case_id`, and subject/basis/evidence render from the record.
2. No TypeScript decodes CBOR or checks signatures. Missing binding → read-only, no
   signing button.
3. Builders match `equivocation.rs` field-for-field (byte strings for id and key, text
   decision). The fixture is a byte-identical copy.
4. Part B infers no uphold/reject from hidden seats, and `awaiting_appeal` still tells a
   party the ruling.
5. DCO `Signed-off-by` on every commit. No ticket or model names in the diff.
