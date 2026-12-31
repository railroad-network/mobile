# SEC.M7 — Custody hardening: honest keystore gates, persisted biometric choice, a real lock, unpair clears credentials

**Repo:** mobile (executes in `../mobile`; never edits Rust)
**Fixes:** RRN-M-021 (Low), RRN-M-022 (Low), RRN-M-023 (Low), RRN-M-028 (Low).
**Crates / paths:** `src/crypto/{SecureStore,ffi,registerNativeFfi,constants}.ts`,
`src/network/{backgroundCredential,backgroundSync,stationNonce,stationCursor}.ts`, new
`src/network/unpair.ts`, `src/wallet/{Wallet,WalletSession,recoveryRequester,profile}.ts(x)`,
`src/screens/onboarding/GenerateWallet.tsx`, `src/screens/onboarding/RecoverFromCircle.tsx`,
`src/screens/main/{Settings,ChangePassphrase,FactoryReset,PairedStations}.tsx`, `SECURITY.md`,
`docs/security/audit-2026-10.md`, `__tests__/`.
**Depends on:** none. No FFI addition (`uniffiDestroy()` already exists on every generated
handle class, `src/generated/rrn_mobile_ffi.ts:3186,3391,4164`), no wire or fixture change.
One **(decision)** item (the Android background credential's locked-device behavior) — the
rest ships regardless; see "Needs maintainer decision". Coordinate with SEC.M2 (also edits
`GenerateWallet.tsx`) and SEC.M5 (owns nonce semantics) — rebase onto whichever merges first.
**Branch:** `fix/custody-hardening`
**PR title:** `fix(custody): honest keystore docs, persisted biometric choice, a lock that frees key handles, unpair clears credentials`

> **Provenance.** Traced by reading (mobile audit, `23db157`). `react-native-keychain` 10.0.0
> never reads `accessible` on Android (`Maps.ACCESSIBLE` is declared at `KeychainModule.kt:79`
> and used nowhere) and never calls `setUnlockedDeviceRequired`, so the background credential
> — a full signing wallet — opens with the phone locked; the "biometric" key is
> `AUTH_BIOMETRIC_STRONG | AUTH_DEVICE_CREDENTIAL`, 5 s validity (`CipherStorageKeystoreAesGcm.kt:160-178`),
> so the screen-lock PIN satisfies it. Onboarding never writes `biometricEnabled`, and Settings
> and `changePassphrase` default it to `true`. "Lock" is `setWallet(null)`
> (`WalletSession.tsx:101`): no handle is freed, and every `sign`/`open` mints a fresh
> `Keypair` handle that is never freed. Unpair calls none of `clearBackgroundCredential`,
> `clearCursor`, `clearNonce`, although three doc comments say it does.

## Goal
1. Every sentence about Android keystore protection (code comments, `SECURITY.md`) states the
   property the library actually provides; nothing claims "device-unlock" or "biometric-only"
   gating on Android.
2. The biometric choice made at onboarding is persisted; Settings shows the real gate;
   change-passphrase preserves the real gate and never adds one the user declined.
3. Lock, backgrounding, and factory reset free the native wallet handle (zeroize-on-drop runs
   now, not at GC); signing and sealed-box opening free their per-call `Keypair`; a recovery
   session is freed once it has rebuilt the key or is abandoned; factory reset also locks and
   empties the query cache.
4. Unpairing the last station deletes the background credential and turns background sync
   off; unpairing any station clears its event cursor. The request nonce is deliberately
   **not** cleared, and the comment saying it is gets corrected.

## Pre-decisions (maintainer-recorded; implement as written)
1. **Android gates: correct the docs; do not patch the library in this ticket.** Platform
   facts: minSdk is 24 (`android/build.gradle:4`), `setUnlockedDeviceRequired` is API 28+, and
   the library has no option for it. The "biometric" gate keeps
   `BIOMETRIC_STRONG | DEVICE_CREDENTIAL`: a strong-only gate would lock out users whose
   fingerprint stops reading, and the passphrase still guards the bytes. Copy changes:
   `SecureStore.ts` header (`:7-10`) and `androidOptions` comment (`:139-163`) say: "Android:
   Keystore AES-GCM. Without the opt-in gate an entry can be read whenever the app process
   runs, locked or not. With it, a strong biometric **or the device screen lock** unlocks the
   key for 5 seconds. The `accessible` option is ignored on Android." Delete
   `accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED` from `androidOptions` (`:146`), because it
   does nothing and misleads readers. Settings: under "Require biometrics to unlock"
   (`Settings.tsx:192-198`) on `Platform.OS === 'android'` only, add the helper text "On
   Android, your screen-lock PIN or pattern also passes this check."
2. **Background credential copy** (`backgroundCredential.ts:19-23`, `constants.ts:63-71`): "On
   iOS the pair is readable only while the device is unlocked. On Android it is readable
   whenever the app process runs, **including while the phone is locked**. It is a
   full-power signing wallet either way. Cleared when background sync is turned off, on
   factory reset, and when the last station is unpaired." The last clause becomes true in
   Step 5.
3. **Biometric flag persisted at onboarding, written before the wallet.** In `GenerateWallet.tsx`
   (`:101-110`), call `await saveProfile({biometricEnabled})` **before** `createWallet` /
   `persistWallet`, for both "Enable" and "Not now" (and the no-biometrics "Continue", which sets
   `false`). Writing the flag first means a failed wallet write leaves a correct flag that the
   retry overwrites. A failed flag write is a creation error, and the existing retry handles it.
4. **An absent flag means "not gated".** No API can ask whether a keychain entry is
   biometric-gated without prompting, so a legacy wallet (created before this fix) cannot be
   inspected. Every reader uses `biometricEnabled ?? false`: `Settings.tsx:54` (initial state)
   and `:81`, `Wallet.ts:262`. Rationale: under-claiming a convenience gate is safe (one tap in
   Settings re-adds it). Over-claiming one shows a false "on" and makes `changePassphrase` fail
   on a device without an enrolled biometric — the stuck-passphrase case in RRN-M-022.
   `changePassphrase` writes the flag it used back via `saveProfile`, so the state is explicit
   from then on. `SaveOptions.requireBiometric` and `CreateWalletOptions.requireBiometric` change
   default from `true` to `false` (`SecureStore.ts:69`, doc comments `:28-35`,
   `Wallet.ts:135-141`). Every caller already passes the flag, so this only removes a footgun.
5. **Handle release — seam-level `destroy()`.** Add `destroy(): void` to the `Keypair`,
   `WalletContents` and `RecoverySession` interfaces in `src/crypto/ffi.ts` (`:44-55`,
   `:68-78`, `:136-156`). Implement it in `registerNativeFfi.ts` wrappers (`:66-118`) as
   `(native as gen.WalletContents).uniffiDestroy()` (and likewise for the others). The
   generated method is idempotent, guarded by `destructorGuardSymbol`. `Wallet` (`Wallet.ts:38`)
   gains `destroy()` and a private `destroyed` flag. After `destroy()`, every method throws
   `new Error('This wallet is locked.')` rather than calling into a freed handle.
   `sign`/`open` (`:76-88`) become
   `const kp = this.contents.keypair(); try { return kp.sign(m); } finally { kp.destroy(); }`.
   `respondToRecovery` and `createRecoveryPackage` pass `this.contents` and need no change.
6. **Who destroys.** `WalletSession.lock` destroys the held wallet, then sets it to null
   (`useRef` to the current wallet so the AppState listener destroys the right one).
   `unlock` destroys any previously held wallet before replacing it. `adopt` does the same.
   `runBackgroundSync` destroys the credential wallet in a `finally` after its run
   (`backgroundSync.ts:69+`). `recoveryRequester.RecoverySession` gains `destroy()`
   delegating to the inner handle. `RecoverFromCircle` destroys the session after a
   `recovered` result (the rebuilt `Wallet` is a separate handle and is not destroyed), on
   "start over" before `begin` (`:120`), and on unmount. It then drops it from state
   (`setSession(null)`) and zeroes `responsesRef`. The onboarding tail's
   `createdWallet`/`recoveredWallet` handle passes to the session via `adopt`. Do not destroy
   it in onboarding.
7. **Factory reset locks and clears the cache.** `FactoryReset.reset` (`:33-45`) after
   `factoryReset()` succeeds: `lock()`, then `queryClient.clear()` (`useQueryClient`), then the
   existing overlay clears and `refresh()`.
8. **Unpair.** New `src/network/unpair.ts`:
   `unpairStation(address, store = getSecureStore()): Promise<void>` →
   `removePairedStation(address, store)`; `clearCursor(address, store)`; if
   `(await loadPairedStations(store)).length === 0` → `clearBackgroundCredential(store)` and
   `setBackgroundSyncEnabled(false, store)`. `PairedStations.unpair` (`:65-77`) calls it instead
   of `removePairedStation`. **The nonce is not cleared.** The station's `accept_nonce` takes
   any nonce greater than the stored mark (`station/crates/rrn-station/src/paired.rs:120-126`),
   and re-pair resets that mark to 0, so continuing the phone's counter across an unpair and
   re-pair is always accepted. It also means a reply recorded before the unpair can never
   match a later request's nonce — the phone-side half of the replay in RRN-M-018. Rewrite the
   `clearNonce` comment (`stationNonce.ts:104-107`): "Not called on unpair: the counter stays
   monotonic across re-pair so no pre-unpair reply can match a later request. Kept for tests
   and an explicit reset." Leave restore/recovery nonce behavior to SEC.M5.

## Needs maintainer decision
**Android background credential while locked.** This PR ships option B (honest docs, Pre-decisions
1–2). Open the PR as **draft** with this question in the body; implement A only if ratified:
- **A — patch the key spec** (`patch-package` on `react-native-keychain`): in
  `CipherStorageKeystoreAesGcm.getKeyGenSpecBuilder`, call `setUnlockedDeviceRequired(true)` on
  API ≥ 28 for no-auth keys. Existing aliases keep their old spec, so a one-time migration
  must re-key every no-auth entry (load → `resetGenericPassword`, which removes the key →
  save), gated by a profile flag. Consequence: background sync and notifications stop while
  the phone is locked, which is most of the time. Below API 28 nothing changes.
- **B — keep it, documented** (shipped here).
- **C — read-scoped background token**, the threat model's stated fix. It needs a station
  change (a token kind `/subscribe` accepts) that **no ticket on the board covers**. Choosing
  C means filing a station ticket. This ticket stays B.

## Read first
- Mobile audit RRN-M-021/022/023/028 and "Documentation that the code does not back";
  `SECURITY.md:45-49`; PROCESS.md "Mobile-repo tickets".
- `node_modules/react-native-keychain/android/.../KeychainModule.kt:79,318-342`,
  `cipherStorage/CipherStorageKeystoreAesGcm.kt:155-180` (confirm 10.0.0 still installed).
- `src/generated/rrn_mobile_ffi.ts` `uniffiDestroy` (`3186`, `3391`, `4164`); `*Like`
  interfaces omit it (`3093`, `3269`, `4031`), hence the cast.
- Tests to extend: `walletSession.test.tsx` (`lock drops…` `:113`, foreground `:126`),
  `factoryReset.test.tsx:69`, `pairedStationsScreen.test.tsx:128`, `settings.test.tsx:132`,
  `changePassphrase.test.tsx`, `onboarding.test.tsx` `GenerateWallet` (`:258-465`),
  `recoverIdentity.test.tsx:275`, `Wallet.test.ts` (fake `keypair()` `:143`),
  `SecureStore.test.ts:132`, `backgroundCredential.test.ts`, `backgroundSync.test.ts`.

## Design (implement exactly)
### Step 1 — Seam `destroy()`
Pre-decision 5. Run `yarn tsc --noEmit`: it lists every test fake (24 files register one) that
lacks `destroy`. Add a no-op to each, or a counting spy where a test asserts on it.
### Step 2 — Wallet and session release
Pre-decision 6, including `backgroundSync` and `RecoverFromCircle`. Check: `yarn test walletSession recoverIdentity backgroundSync Wallet`.
### Step 3 — Biometric flag
Pre-decisions 3–4. Check: `yarn test onboarding settings changePassphrase SecureStore`.
### Step 4 — Factory reset
Pre-decision 7.
### Step 5 — Unpair
Pre-decision 8 plus the `clearNonce` comment.
### Step 6 — Copy
Pre-decisions 1–2: the comments, `SECURITY.md`, the Settings helper text.

## Tests (must exist and pass)
- `walletSession`: **`lock destroys the held wallet handle`** (spy on `Wallet.destroy`; fails
  today). **`backgrounding destroys the wallet`**. **`unlocking again destroys the previous wallet`**.
- `Wallet.test.ts`: **`sign and open free their per-call keypair`** (fake counts
  `Keypair.destroy`). **`a destroyed wallet refuses to sign`** (throws "This wallet is locked.").
- `onboarding` GenerateWallet: **`"Not now" persists biometricEnabled false before the wallet write`**
  and **`enable persists true`** (call order asserted; fails today).
- `settings`: **`an absent biometric flag shows the toggle off`** (fails today).
- `Wallet.test.ts`/`changePassphrase`: **`changePassphrase with an absent flag saves ungated and records false`**;
  **`changePassphrase keeps an explicit true gate`**.
- `factoryReset`: **`reset locks the session and clears the query cache`** (fails today).
- New `unpair.test.ts`: **`unpairing the last station clears the background credential and turns background sync off`**
  (fails today against `removePairedStation`). **`unpairing one of two keeps the credential`**.
  **`unpair clears that station's cursor but never its nonce`**.
- `recoverIdentity`: **`a recovered ceremony destroys its session and drops it from state`**.
- `SecureStore.test.ts`: **`Android options carry no accessible key`**.

## Docs
- `SECURITY.md:45-49`: replace "the opt-in background-sync credential being a full-power
  signing wallet while the device is unlocked" with "the opt-in background-sync credential
  being a full-power signing wallet — readable only while the device is unlocked on iOS, but
  whenever the app runs on Android, including while the phone is locked".
- `docs/security/audit-2026-10.md` (mobile): an **"Update (<date>, PR #N)"** paragraph under
  RRN-M-021 (Android documentation corrected; option chosen for the background credential),
  RRN-M-022, RRN-M-023 and RRN-M-028 (state the deliberate nonce decision).
- The station threat model's mobile sections ("device-unlock accessible", "biometric-gated",
  keychain wipe on uninstall, biometric-first unlock) are corrected by **SEC.26**. Do not edit
  the station repo. Name these corrections in the PR body so SEC.26 picks them up.

## Acceptance
- `yarn tsc --noEmit && yarn lint && yarn test` green; the tests marked "fails today" fail
  on `main`.
- `grep -rn "biometricEnabled ?? true\|biometricEnabled = true" src` → nothing.
- `grep -rn "ACCESSIBLE.WHEN_UNLOCKED," src/crypto/SecureStore.ts` → nothing.
- `grep -rn "when the last station is unpaired" src` hits only lines Step 5 makes true.
- Commits signed off (`git commit -s`, CONTRIBUTING DCO). No ticket ids, finding ids, or
  model names in source or comments.

## Out of scope
- Error bodies, size caps, redirects, counterparty text: **SEC.M8**. Stale outbox copy, CI,
  and release signing: **SEC.M9**. Recovery fingerprints and held shards: **SEC.M6**.
- Nonce continuity after restore/recovery and reply binding: **SEC.M5** / SEC.12.
- Clipboard and secure-screen items (RRN-M-003): not on the board.

## Reviewer prompt must include
1. Every Android-protection sentence in `src/` and `SECURITY.md` matches library 10.0.0
   behavior; no code path still relies on `accessible` on Android.
2. No wallet handle is used after `destroy()`: check the AppState race (lock during an
   in-flight `sign`), the `adopt` hand-off, and that the rebuilt recovery wallet is not
   destroyed with its session.
3. The biometric flag is written before the wallet at both onboarding branches, and no reader
   defaults it to `true`.
4. `unpairStation` clears the credential only when no station remains, never clears the nonce,
   and `PairedStations` no longer calls `removePairedStation` directly.
5. The PR is a draft with the Android locked-credential question stated, and option A code is
   absent unless ratified.
