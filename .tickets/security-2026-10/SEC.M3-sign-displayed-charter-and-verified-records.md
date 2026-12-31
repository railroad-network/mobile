# SEC.M3 — Sign the displayed charter; sign over station-returned record bytes the phone verifies

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** RRN-M-014 (Medium) — Part A; RRN-M-015 (Medium) — Part B.
**Crates / paths:** Part A: `src/screens/main/SignCharter.tsx`, `src/ledger/useLedger.ts`
(`useSignFoundingCharter`), `src/wallet/governance.ts` (doc). Part B: `src/crypto/ffi.ts`,
`src/crypto/registerNativeFfi.ts`, `src/generated/*` (regenerated), `.station-version`,
`src/network/StationClient.ts` (`signedRecord`), new `src/wallet/verifiedRecord.ts`,
`src/ledger/useLedger.ts` (confirm / verdict / ballot / vote / co-sign hooks), screens
`ConfirmReceived.tsx`, `DisputeDetail.tsx`, `GovProposalDetail.tsx`; `SECURITY.md`;
`__tests__/`.
**Depends on:** Part A — none. Part B — **SEC.19 merged** (channel read `signed_record`
and FFI `signed_record_open`). If SEC.19 is unmerged when the session starts, ship Part A
alone with the interim SECURITY.md sentence (Docs), mark the board row
`PR open (#N) — M-015 half blocked on SEC.19`, and stop; Part B is then a second PR on
the same branch name with a `-records` suffix. Part B builds on SEC.M1's `paymentRole`
(merge SEC.M1 first, or inline its four-role rule and say so).
**Branch:** `fix/sign-what-is-displayed`
**PR title:** `fix(signing): sign the charter on screen and only records the phone has verified`

> **Provenance.** RRN-M-014: `SignCharter` renders the pending charter, but on tap
> `useSignFoundingCharter` (`useLedger.ts:483-507`) discards it, re-fetches (`:497`),
> rebuilds the body from the *re-fetched* fields and checks it against the
> *re-fetched* `body_hex` (`governance.ts:217-259`) — self-consistent for whatever the
> station returns second. The ceremony read is polled while unpublished
> (`usePendingCharter`, `useLedger.ts:334-347`), so the body on screen can also change
> under the reader. Founders render truncated (`SignCharter.tsx:195`) while full keys
> are signed. RRN-M-015: a confirmation signs `{kind, proposal_id, confirmer,
> confirmed_at}` (`confirmation.ts:70-75`) where the id and everything the member
> approved (amount, counterparty, memo, tier) are fields of unverified station JSON;
> verdicts and escalation ballots (`useLedger.ts:628-651,695-718`) commit to the same
> transaction id with the juror shown no amount; votes and co-signs (`:446-470`,
> `:410-436`) commit to a governance proposal id. A hostile station shows "+5.00 from
> Maria" over the id of a −20.00 request. Both traced.

## Goal

**Part A:** the founder signs exactly the charter body on screen; if the station's body
changes while they read, the app says so and requires a re-read; founders are shown in
full. **Part B:** every confirmation, juror verdict, escalation ballot, vote and co-sign
is signed only over an id whose record the phone fetched as signed bytes and opened
through the FFI (id recomputed, signature and author checked), and the screen shows the
FFI's decoded fields — not the station's JSON. No verifiable record, no signature.

## Pre-decisions (maintainer-recorded; implement as written)

Part A:
1. **Snapshot what the founder reads.** `CeremonyBody` keeps `reviewed:
   StationPendingCharter` = the first loaded ceremony. A later poll whose `body_hex`
   differs does **not** replace it: a danger Banner `The charter changed while you were
   reading it` with a button `Read the new version` (replaces `reviewed`, clears the
   error); Sign is disabled until then. Progress fields (`signed_founders`, `threshold`,
   `published`) render from the live query — they are not signed.
2. **The signer takes the snapshot.** `useSignFoundingCharter()` returns
   `(reviewed: StationPendingCharter) => Promise<WriteResult<{pending}>>`. Order: fetch
   `client.pendingCharter()`; if `fresh.body_hex !== reviewed.body_hex` → return
   `{ok: false, error: 'charter-changed', message: 'The charter changed on the station —
   read the new version before signing.'}` **without signing**; else
   `createSignedCharterSignature(wallet, reviewed)` (still rebuilds and checks against
   `reviewed.body_hex`) and submit. Extend the `WriteResult` error union
   (`useLedger.ts:834-836`) with `'charter-changed'`; `signErrorMessage` maps it.
3. **Founders in full.** Each founder row shows the full `rrn1…` address (`variant="mono"`,
   wrapping, `selectable`), `(you)` kept; `shortAddress` leaves this screen.
4. **Doc truth.** Replace `SignCharter.tsx:13-15` with: "The founder signs the body shown
   on this screen: it is rebuilt and checked against the `body_hex` read when the screen
   loaded, and signing is refused if the station's current body differs." Replace the
   hook doc (`useLedger.ts:474-482`) and the comment at `:494-496` to match.

Part B (consumes SEC.19's **wire addition**; SEC.19's merged names win over these):
5. **Bindings.** Bump `.station-version` to the commit carrying SEC.19, run
   `yarn ubrn:android` and `yarn ubrn:ios`, commit `src/generated/*`. Add
   `signedRecordOpen(kind: string, body: Uint8Array, signer: Uint8Array, signature: Uint8Array, expectedId: Uint8Array): VerifiedRecord`
   (SEC.19 Pre-decision 8)
   to `RrnCryptoFfi` (`ffi.ts:186-268`) and `registerNativeFfi.ts`, with TypeScript
   types mirroring the UDL `VerifiedRecord` enum (`TransactionProposal {id, sender,
   receiver, amountCenti, memo?, listingId?, certId?, effectiveTier, nonce, proposedAt,
   expiresAt}` | `GovernanceProposal {id, author, title, body, kind, scope?,
   emergencyExpiresAt?, createdAt, votingEndsAt, implementationAt}`) and a `RecordError`
   wrapper. No TypeScript CBOR decoding: the FFI is the verifier.
6. **The read.** `StationClient.signedRecord(idHex)` → channel `signed_record {"id"}` →
   `{kind, body_hex, signer_hex, signature_hex, seq}` (SEC.19 Pre-decision 4). New query `useSignedRecord(idHex)` (key
   `[...ledgerKeys.root, 'signedRecord', idHex]`, `staleTime: Infinity` — content
   addressed), which hex-decodes the three fields and calls
   `signedRecordOpen(kind, body, signer, signature, hexToBytes(id))`.
7. **One verifier module.** `src/wallet/verifiedRecord.ts`:
   `openTransactionProposal(fetched, idHex)` and `openGovernanceProposal(fetched, idHex)`
   return the matching `VerifiedRecord` variant or throw `RecordUnverifiedError(reason)`
   with `reason` ∈ the FFI's `RecordError` names plus `'wrong-variant'` (a governance
   record where a transaction was expected, or vice versa). For a **confirmation**, also:
   `receiver !== ownAddress` → `'not-addressed-to-you'`; `now > expiresAt` →
   `'expired'` (mirrors SEC.19 pre-decision 7). Jurors and voters skip those two.
8. **Hooks take verified records, not ids.** `useConfirmProposal(v: VerifiedProposal)`,
   `useCastVerdict(v: VerifiedProposal, uphold)`, `useCastEscalationBallot(v, uphold)`,
   `useCastVote(v: VerifiedGovProposal, choice)`, `useCosignProposal(v)` sign over
   `v.id`. No exported hook accepts a bare id string for these five kinds.
9. **Screens render from the verified record and fail closed.** ConfirmReceived: amount,
   counterparty (`v.sender`), memo and tier come from the verified proposal; wording from
   SEC.M1's `paymentRole({direction: 'in', amountCenti: v.amountCenti})` (a request reads
   as one even if the station's row said otherwise). DisputeDetail: above the juror
   ruling and the escalation ballot, a card `What this dispute is about` with verified
   amount, payer, payee and memo (sign per `paymentRole` semantics: payer = sender when
   amount > 0, receiver when < 0). GovProposalDetail: title, body, kind and scope from the
   verified proposal; a `charter-amendment` says `This proposal replaces the charter.`
   (rendering the replacement is SEC.17's station work). While loading: buttons disabled.
   On `RecordUnverifiedError` or a failed read: no sign / ballot / vote / co-sign button
   and a warning Banner `This couldn’t be checked` — `Your station didn’t send a signed
   copy that matches what it’s asking you to sign, so the app won’t sign it. Ask your
   operator to update the station.` (`not-addressed-to-you` and `expired` get their own
   one-line copy). Extend `WriteResult` with `'record-unverified'`.
10. **An older station fails closed by design** (no `signed_record` → method error →
    banner). State it in the PR body; the pilot upgrades station and app together.

## Read first

- `../mobile/README.md`, `CONTRIBUTING.md` (DCO: `git commit -s`), `SECURITY.md`,
  `docs/security/audit-2026-10.md` RRN-M-014, RRN-M-015; PROCESS.md "Mobile-repo tickets".
- `.tickets/security-2026-10/SEC.19-*.md` (pre-decisions 4–6, "Mobile handoff") and its
  merged PR's handoff section (Part B).
- `src/screens/main/SignCharter.tsx` (whole); `src/ledger/useLedger.ts:330-347,410-507,
  628-651,695-718,834-836,979-1004,1065-1070`; `src/wallet/governance.ts:185-259`;
  `src/wallet/confirmation.ts:55-80`; `src/wallet/dispute.ts:177-195,277-295`;
  `src/crypto/ffi.ts:186-280`; `src/crypto/registerNativeFfi.ts`.
- `src/screens/main/ConfirmReceived.tsx`, `DisputeDetail.tsx` (verdict `:300`, ballot
  `:573`), `GovProposalDetail.tsx:128-330`.
- Station: `crates/rrn-ledger/src/transaction.rs:285-330` (id = blake3 of the canonical
  bytes); `crates/rrn-ledger/tests/fixtures/cross_platform_signed_payload.json` (already
  copied to `__tests__/fixtures/`; SEC.19 names it as the jest source).
- Tests to extend: `signCharterScreen.test.tsx` (mocks `../src/ledger` hooks `:19-31`),
  `charterSignature.test.ts`, `confirmReceived.test.tsx`, `disputeDetailScreen.test.tsx`,
  `govProposalDetailScreen.test.tsx`, `stationClient.test.ts`.

## Design (implement exactly)

### Step 1 — Part A
Pre-decisions 1–4. Check: `yarn test signCharterScreen charterSignature`.

### Step 2 — Part A docs; stop here if SEC.19 is unmerged (Depends on).

### Step 3 — bindings, read, verifier (Part B)
Pre-decisions 5–7. Check: `yarn tsc --noEmit`, `yarn test verifiedRecord stationClient`.

### Step 4 — hooks and screens (Part B)
Pre-decisions 8–10. Check: `yarn test confirmReceived disputeDetailScreen govProposalDetailScreen`.

### Step 5 — docs, full gate.

## Tests (must exist and pass)

Part A:
- **`signCharterScreen.test.tsx` › `a body that changes while reading is not signed`** —
  regression, **fails today**: render with body A; the query then returns body B: the
  changed-banner shows, Sign is disabled, and `mockSign` is not called on press.
- `signCharterScreen.test.tsx` › `signing passes the displayed snapshot to the signer`;
  `› founders are shown in full`.
- **`signFoundingCharter.test.ts` › `the signer refuses when the station's current body
  differs from the one shown`** — regression: `client.pendingCharter` resolves body B,
  called with snapshot A → `{ok: false, error: 'charter-changed'}`;
  `submitCharterSignature` and `wallet.sign` not called.
Part B:
- `verifiedRecord.test.ts`: a fake `signedRecordOpen` backed by the
  `cross_platform_signed_payload.json` vectors (returns the vector's fields for its
  envelope + blake3 id; throws `IdMismatch` / `BadSignature` otherwise) — each reason,
  `wrong-variant`, `not-addressed-to-you`, `expired`.
- **`confirmReceived.test.tsx` › `the screen shows the signed amount, not the station's
  JSON`** — regression, **fails today**: the activity row says `+500` from Maria while the
  verified record is `-2000`: the screen reads `… is asking you to pay`, `Pay 20.00`, and
  pressing it confirms `v.id`.
- **`confirmReceived.test.tsx` › `no verifiable record, no confirm button`** — the read
  rejects (or the FFI throws `IdMismatch`): the banner shows; the confirm hook is not
  called.
- `disputeDetailScreen.test.tsx` › `a juror sees the verified amount before ruling` and
  `› no verdict or ballot without a verified record`.
- `govProposalDetailScreen.test.tsx` › `vote and co-sign render from the verified proposal
  and refuse without it`.
- `stationClient.test.ts` › `signedRecord asks for the id and returns the envelope`.

## Docs

- `../mobile/docs/security/audit-2026-10.md`: **Update (<date>, PR #N)** under RRN-M-014
  (signs the snapshot; refuses on change; founders in full). Under RRN-M-015 either the
  closing Update (verified bytes through `signed_record` + `signed_record_open`, fields
  rendered from the record, fail-closed) or, if blocked, an Update saying Part B awaits
  SEC.19.
- `../mobile/SECURITY.md` "What is already public": while Part B is blocked, add "Until the
  station returns signed record bytes, a confirmation, verdict, ballot, vote or co-sign
  commits to an id whose displayed meaning comes from the station's reply; a member
  trusts their station operator at signing time." When Part B ships, replace it with "The
  phone signs only over records it has verified: it fetches the signed bytes, the Rust
  core recomputes the id and checks the author's signature, and the screen shows the
  decoded fields."
- The doc-comment corrections in pre-decision 4 (the audit lists `SignCharter.tsx:13-15`
  under "Documentation that the code does not back").

## Acceptance

- `yarn lint && yarn tsc --noEmit && yarn test` green; each regression fails on `main` and
  passes on the branch.
- `git diff --stat main -- __tests__/fixtures` is empty (no new fixture; SEC.19 adds none).
- Part B: none of the five hooks has a `string` id parameter
  (`grep -n "proposalId: string\|txId: string" src/ledger/useLedger.ts` shows only
  non-signing reads).
- PR body cites RRN-M-014 / RRN-M-015, ADR-0012 (charter ceremony), ADR-0018 (requests
  debit the receiver), the SEC.19 station PR it consumes, and the fail-closed behavior.

## Out of scope

- The station read, the FFI function, `rrn wallet confirm` — **SEC.19**. Rendering a
  charter amendment's replacement charter — **SEC.17**.
- Payment-request wording and sign display — **SEC.M1** (reused, not redone).
- Read scoping of `signed_record` — **SEC.20**.
- Re-verifying push events (`/subscribe`) — accepted in the threat model; nothing is signed.
- Counterparty text filtering — **SEC.M8**.

## Reviewer prompt must include

1. Part A: the signature is over `reviewed`'s bytes; no path re-derives the signed body
   from a later fetch; a body change disables Sign until an explicit re-read.
2. Part B: each of the five signing hooks takes a verified record type; the id signed is
   the FFI-returned `id`, which the FFI checked against the bytes.
3. The confirmation path refuses a record not addressed to the member or past expiry
   before any signing, and renders the signed (never absolute) amount.
4. Every failure (read error, `RecordError`, wrong variant) leaves no signing button.
5. DCO `Signed-off-by` on every commit; no ticket or model names in the diff.
