# SEC.M6 — Recovery: new fingerprints, held-shard confirmation, refresh copy

**Repo:** mobile (`../mobile`; never edits Rust)
**Fixes:** RRN-M-017 (Medium), RRN-M-019 (Low), RRN-M-020 (Low).
**Crates / paths:** `src/screens/main/HeldShards.tsx`, `src/wallet/heldShards.ts`,
`src/crypto/ffi.ts`, `src/screens/recovery/RecoveryIntro.tsx`,
`src/screens/main/HelpRecover.tsx`, `src/screens/onboarding/RecoverFromCircle.tsx`,
`src/screens/onboarding/RecoverChoice.tsx`, `src/wallet/recoveryRequester.ts`;
Part B also `.station-version`, `src/generated/*`, `cpp/*`,
`__tests__/fixtures/recovery_fingerprint.json`.
**Depends on:** Part A (M-019, M-020, interim M-017 copy) — none. Part B (M-017
fingerprint) — **SEC.14 merged**. If SEC.14 is merged when the session starts, do
both parts in one PR; otherwise ship Part A and leave Part B for a later session
of this ticket (the board row stays open until both land).
**Branch:** `fix/recovery-held-shard-guard` (Part B alone: `fix/recovery-unified-fingerprint`)
**PR title:** `fix(recovery): confirm before replacing a held shard, check its holder, and correct the refresh copy`
(Part B alone: `fix(recovery): show the unified ceremony fingerprint from the core`)

> **Provenance.** Traced by reading at `23db157`. `saveHeldShard` does
> `shards[shard.originalAddress] = shard` (`heldShards.ts:69`) and
> `HeldShards.handleScan` calls it straight after `parseShardPayload`
> (`HeldShards.tsx:94-102`): any unauthenticated payload naming the same owner
> silently replaces the held piece, `holderAddress` is stored but never compared,
> and the notice never names the owner. N−K+1 holders scanning a fake "redo" code
> make the owner unrecoverable, discovered only at recovery. The refresh warning
> (`RecoveryIntro.tsx:63-70`) says old pieces "stop working"; a refresh is a fresh
> split of the same secret, so old pieces stay a valid K-of-N sharing. The
> fingerprint is 40 bits with no commitment and differs from the VMK console's
> algorithm (station RRN-A-029/030), yet the copy invites relayed ceremonies.

## Goal
1. A held shard is never replaced without an explicit, owner-naming confirmation,
   and the store itself refuses a silent replacement.
2. A payload whose `holderAddress` is not this wallet's key is refused (it could
   never be opened here anyway); held rows sealed to another identity are flagged.
3. The refresh copy tells the truth: old pieces keep working.
4. Until SEC.14 lands, ceremony copy is restricted to in-person scanning (the
   audit's interim recommendation). After SEC.14, the phone shows the unified
   fingerprint computed in Rust and the fixture copy matches the station's.

## Pre-decisions (maintainer-recorded; implement as written)
1. **Holder check compares key bytes, not strings.** New pure helper in
   `heldShards.ts`: `shardIsForKey(holderAddress: string, ownPublicKey: Uint8Array): boolean`
   — `parseAddress(holderAddress)` (`src/crypto/address.ts:30`); an error → `false`;
   else byte-equal `toBytes()` against `ownPublicKey`. Byte comparison sidesteps
   the non-canonical bech32m spellings (station RRN-A-050). `HeldShards` reads
   `useWalletSession().wallet` (the main stack only renders unlocked,
   `RootNavigator.tsx:203-206`); a `null` wallet refuses the scan.
2. **Mismatch is refused, not confirmed.** Notice (warning): title
   `This piece isn't addressed to you`, body `It was made for a different identity,
   so this device could never use it. Nothing was saved.` No store call.
3. **Store-level guard.** `saveHeldShard(shard, store = getSecureStore(), opts: {replace?: boolean} = {})`
   returns `Promise<'saved' | 'unchanged'>`: no entry → write, `'saved'`; entry with
   an identical `payload` string → no write, original `receivedAt` kept,
   `'unchanged'`; entry with a different payload and `opts.replace !== true` →
   throw `HeldShardExistsError` (new exported class, `existing: HeldShard`
   field); with `replace: true` → write, `'saved'`. Keep `store` the second
   parameter (existing tests pass it there).
4. **Screen flow for a different payload for a held owner:** a new in-screen mode
   `confirmReplace` (no new route). It shows the owner address **in full**
   (selectable `mono`, no ellipsis), the nickname from `loadVouchNicknames` if
   any, the held piece's received date and `K-of-N` beside the new one's, and:
   `You already hold a recovery piece for this person. Replace it only if they
   asked you, in person, to take a new one. Anyone can make a code that claims to
   be theirs — if this one is fake and you replace your piece, they may not be
   able to recover.` Buttons: `Keep my current piece` (primary, listed first,
   clears the mode, no write) and `Replace it` (secondary, danger colour; calls
   `saveHeldShard(…, {replace: true})`). Identical re-scan → info notice `You
   already hold this piece`.
5. **Success names the owner.** Title `Piece saved for <nickname or short address>`;
   body adds the full owner address before the existing threshold sentence.
6. **Rows sealed to another key** (`!shardIsForKey(row.holderAddress, own)`) get a
   warning caption `Sealed to a different identity — this device can't use it.`
   Never auto-deleted.
7. **Refresh copy** (`RecoveryIntro.tsx:64-69`), `variant="warning"`, title
   `Your old pieces still work`, body: `Updating hands out new pieces of the same
   key. The pieces you gave out before keep working — enough of your old holders
   together can still rebuild your key, and the app can't take a piece back. Ask
   anyone you remove to forget theirs (Settings → Shards you hold). If you no
   longer trust enough of your old holders, a new circle won't protect you — start
   a new identity instead.`
8. **Interim ceremony copy (Part A).** `HelpRecover.tsx:225-230` becomes: `Only
   contribute if they are with you in person and you scanned this request from
   their own screen. Read this code aloud together; it must match their screen
   exactly. A recovery request is only as trustworthy as the person showing it.`
   (keeps both strings the existing test asserts). `RecoverChoice.tsx:67-68`:
   `…You'll need enough of them with you in person.` `RecoverFromCircle.tsx:368-373`
   appends `Each holder scans this request from your screen, in person.`
9. **Part B: consume, never reimplement.** The fingerprint stays an FFI output
   (`RecoveryRequestInfo.fingerprint`, `RecoverySession.fingerprint()`, or whatever
   SEC.14 names). No hashing, encoding or formatting of the code in TypeScript.
   The fixture is copied byte-for-byte; regenerate bindings, never hand-edit.
   Ceremony copy after Part B takes its normative procedure (in person only, or
   relayed allowed) verbatim from the ADR-0016 text SEC.14 ratified.

## Needs maintainer decision
None in this ticket. Part B is blocked, not undecided: if SEC.14's landed design
adds a **new human step** (e.g. a commit-then-reveal exchange the holder screen
must drive) or a different code per ceremony kind, STOP after Part A and report
what UI the landed FFI needs — that is a new flow, not a display change.

## Read first
- `../mobile/docs/security/audit-2026-10.md` RRN-M-017/019/020 and "Documentation
  that the code does not back"; station `docs/security/audit-2026-10.md`
  RRN-A-029/030 and the RRN-A-050 shard bullet; ADR-0016 (+ SEC.14's Clarification).
- `src/screens/main/HeldShards.tsx:69-116` (scan), `:189-213` (rows);
  `src/wallet/heldShards.ts:59-71`; `src/crypto/ffi.ts:94-105` (`ShardInfo`,
  `:98-99` the false "receiver can check" claim), `:115-125`, `:139-141`.
- `src/screens/recovery/RecoveryIntro.tsx:59-70`, `RecoveryContext.tsx:86-104`.
- `src/screens/main/HelpRecover.tsx:213-231`, `:313`;
  `src/screens/onboarding/RecoverFromCircle.tsx:354-374`, `:441-447`;
  `src/crypto/registerNativeFfi.ts:111`, `:166`; `src/wallet/recoveryRequester.ts:65-69`.
- Tests to extend: `__tests__/HeldShardsScreen.test.tsx`, `heldShards.test.ts`
  (`:77-84` encodes today's silent replace), `HelpRecoverScreen.test.tsx:191-200`,
  `recoverIdentity.test.tsx:441-452`, `recovery.test.tsx`; FFI fake pattern in
  `address.test.ts`. Station: `crates/rrn-mobile-ffi/tests/fixtures/README.md`.

## Design (implement exactly)
### Step 1 — store guard + helper (Part A)
Pre-decisions 1 and 3 in `heldShards.ts`; rewrite the `saveHeldShard` doc (drop
"keying by originalAddress is intentional" as a replacement licence). Check:
`yarn test heldShards`.
### Step 2 — HeldShards screen (Part A)
Order in `handleScan`: decode → parse → holder check → `saveHeldShard` (no
replace) → on `HeldShardExistsError` enter `confirmReplace`. Pre-decisions 2, 4,
5, 6. Fix `ffi.ts:98-99`: `The address this shard claims to be sealed to.
Unauthenticated metadata: the holder app refuses a payload naming another
identity, but a forger can name this one, so the check stops mistakes, not
forgeries.` Check: `yarn test HeldShardsScreen`.
### Step 3 — copy (Part A)
Pre-decisions 7 and 8. Check: `yarn test recovery HelpRecoverScreen recoverIdentity`.
### Step 4 — unified fingerprint (Part B, only once SEC.14 is merged)
Set `.station-version` to the station `main` commit containing SEC.14; run
`yarn ubrn:android` and `yarn ubrn:ios`; commit the regenerated `src/generated/*`
and `cpp/*`. If SEC.14 renamed an FFI member, adapt `ffi.ts`,
`registerNativeFfi.ts` and `recoveryRequester.ts` only as a pass-through. Copy
`crates/rrn-mobile-ffi/tests/fixtures/recovery_fingerprint.json` (or the renamed
file) byte-for-byte to `__tests__/fixtures/`. Replace every `xxxxx-xxxxx` doc
mention (`ffi.ts:119`, `:139`, `recoveryRequester.ts:65`) with a description of
the new rendering that does not restate the algorithm. Layout: the code must
render whole at 320 dp width — remove nothing by ellipsis, let it wrap only at
group separators; `accessibilityLabel` joins groups with `, ` so a screen reader
reads them group by group. Apply pre-decision 9 to the copy from Step 3.

## Tests (must exist and pass)
- **`heldShards.test.ts › a different payload for a held owner is refused without replace`**
  — regression; fails on `main` (today it silently replaces). Asserts
  `HeldShardExistsError` and the stored entry unchanged.
- `heldShards.test.ts › replace:true replaces; identical payload is unchanged` —
  rewrite `:77-84` accordingly (`'unchanged'`, original `receivedAt` kept).
- `heldShards.test.ts › shardIsForKey` — matching key true; other key false;
  unparseable address false (FFI fake per `address.test.ts`).
- `HeldShardsScreen › a shard addressed to another identity is refused` — no
  save, notice shown (mock `useWalletSession`).
- `HeldShardsScreen › scanning a new piece for a held owner asks before replacing`
  — confirm mode shows the full owner address; `Keep my current piece` → no save;
  `Replace it` → `saveHeldShard` called with `{replace: true}`.
- `HeldShardsScreen › the saved notice names the owner`;
  `› a row sealed to another identity is flagged`.
- `recovery.test.tsx › refresh intro says old pieces still work` — asserts the
  new title and the absence of `stop working` / `useless`.
- `HelpRecoverScreen` / `recoverIdentity` — assert the in-person sentences.
- Part B: `recoverIdentity.test.tsx:441-452` pins the new fixture's shape (the
  format regex from the station fixture README); the value contract stays on the
  station side, as today.

## Docs
- `../mobile/docs/security/audit-2026-10.md`: an **"Update (<date>, PR #N)"**
  paragraph under RRN-M-019 (confirm-before-replace, store guard, holder key
  check; residual: an owner-signed shard is station work, RRN-A-050) and RRN-M-020
  (copy corrected). Under RRN-M-017: Part A adds an update saying the copy is
  restricted to in-person scanning pending the station change; Part B adds a
  second update saying the unified fingerprint shipped (name the station PR).
- In the report's "Documentation that the code does not back", nothing is edited
  (the update paragraphs carry the status).
- No source or test comment cites a finding id or ticket id (remove none that
  exist; add none).

## Acceptance
- `yarn tsc --noEmit && yarn lint && yarn test` green.
- `grep -rn "stop working\|becomes useless" src` → nothing.
- `grep -n "receiver can check" src/crypto/ffi.ts` → nothing.
- `grep -rn "on a call\|channel you" src` → nothing until Part B's copy says otherwise.
- Part B: `cmp` of the two fixture files succeeds; `git grep -nE "blake3|base32" src -- ':!src/generated'` adds no hit.

## Out of scope
- Clearing the recovery session from component state after a rebuild, handle
  destruction (RRN-M-023) — **SEC.M7** (also edits `RecoverFromCircle.tsx`; rebase).
- The fingerprint algorithm, fixture generation, VMK console, ADR-0016 text —
  **SEC.14**. Authenticated shard payloads — station RRN-A-050, **SEC.24**.
- Station threat-model "a planted shard is harmless" and the UDL comment
  claiming the holder app confirms addressing — **SEC.26**.
- The docs site (`members/keep-your-keys-safe.md:109-111` "Every old shard stops
  working", `:120-121` "only one addressed to you") makes the same claims; list
  them in the PR body as a site follow-up, do not edit that repo here.

## Reviewer prompt must include
1. No code path writes over a held shard with a different payload unless
   `replace: true` came from the confirm button; the store throws otherwise.
2. The holder check compares public-key bytes through the FFI and fails closed
   on a parse error or a missing wallet.
3. The confirm screen shows the owner address unellipsized and the default
   action keeps the current piece.
4. The refresh copy no longer claims old pieces stop working anywhere in `src`.
5. Part B: no fingerprint logic in TypeScript; fixture byte-identical to the
   station's; bindings regenerated from the pinned `.station-version`.
