# SEC.M2 — Wallet-creation overwrite guard and Back protection

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** RRN-M-013 (Medium). Narrows RRN-M-004 (passphrase rules) for the empty case.
**Crates / paths:** `src/wallet/Wallet.ts`, `src/screens/onboarding/GenerateWallet.tsx`,
`src/screens/onboarding/passphraseStrength.ts`, `src/screens/onboarding/OnboardingContext.tsx`
(doc only), `src/navigation/RootNavigator.tsx` (doc only); `__tests__/Wallet.test.ts`,
`__tests__/onboarding.test.tsx`.
**Depends on:** none. No FFI, wire, or fixture change. The Rust-side empty-passphrase
refusal in `rrn-identity` `wallet.rs:173` is RRN-A-050 (**SEC.24**), not this ticket.
**Branch:** `fix/wallet-creation-overwrite-guard`
**PR title:** `fix(onboarding): never overwrite a stored wallet and keep Back from re-running creation`

> **Provenance.** After sealing, `GenerateWallet` wipes the context passphrase
> (`clearSecrets`, `OnboardingContext.tsx:71`) and `navigation.replace('WalletReady')`
> (`GenerateWallet.tsx:126-129`), leaving `[Welcome, Passphrase, BiometricSetup]`
> beneath. The only Back protection is `gestureEnabled: false`
> (`RootNavigator.tsx:94,99`), which `@react-navigation/native-stack` documents as
> iOS-only. On Android — the pilot platform — system Back lands on `BiometricSetup`;
> either choice navigates to a fresh `GenerateWallet` (`BiometricSetup.tsx:66-69`),
> which reads `passphrase === ''` and calls `createWallet` (new keypair) or
> `persistWallet` (recover path). `persistWallet` overwrites unconditionally
> (`Wallet.ts:167-177`). The identity just shown is gone, replaced by one sealed under
> the empty string; the lock screen disables unlock on an empty passphrase, so the
> member is locked out for good. Traced by reading; no reproduction.

## Goal

The storage layer refuses to (a) write a wallet over an existing one unless the caller
says so explicitly, and (b) seal a wallet under a passphrase shorter than the
onboarding minimum. Onboarding reaches `WalletReady` by a navigation **reset**, so
nothing beneath it can be revisited, and `GenerateWallet` cannot be left mid-seal or
re-entered with a wiped passphrase.

## Pre-decisions (maintainer-recorded; implement as written)

1. **The passphrase floor moves to the wallet layer.** Define
   `export const MIN_PASSPHRASE_LENGTH = 12` in `src/wallet/Wallet.ts`;
   `passphraseStrength.ts:10` re-exports it (`export {MIN_PASSPHRASE_LENGTH} from
   '../../wallet/Wallet'`) so the screen and storage share one constant and the wallet
   module never imports from `screens/`. Length is counted as today (`string.length`).
2. **`persistWallet` and `createWallet` fail closed.** `CreateWalletOptions` gains
   `overwrite?: boolean` (default `false`). Before any keygen or sealing:
   - `passphrase.length < MIN_PASSPHRASE_LENGTH` → throw `WeakPassphraseError`
     (new exported class, `name = 'WeakPassphraseError'`, message
     `passphrase is shorter than 12 characters; refusing to seal the wallet`);
   - `!options.overwrite && await store.has(SecureStoreKeys.WALLET_FILE)` → throw
     `WalletExistsError` (new, `name = 'WalletExistsError'`, message
     `a wallet already exists on this device; refusing to overwrite it`).
   `createWallet` checks both **before** `WalletContents.createNew()`. No production
   caller passes `overwrite: true` today; the option exists so a future "replace this
   identity" flow must say so in code review.
3. **`changePassphrase` gets the floor, not the guard.** Its `newPassphrase` must meet
   `MIN_PASSPHRASE_LENGTH` (`WeakPassphraseError`); it intentionally re-writes the same
   identity, so it does not take the overwrite guard. `setBiometricUnlock` re-stores the
   unchanged bytes and is untouched.
4. **`GenerateWallet` refuses to start without a passphrase.** At the top of the effect,
   `if (passphrase.length < MIN_PASSPHRASE_LENGTH)` → show the error state with message
   `Your passphrase is no longer in memory. Go back and choose it again.` and never call
   the wallet layer. Its retry button calls `navigation.reset({index: 0, routes:
   [{name: 'Welcome'}]})` (start over), not the effect.
5. **`WalletExistsError` in `GenerateWallet` is not retryable.** The screen also calls
   `hasWallet()` itself, right after the passphrase precondition and before *any* write
   (SEC.M7 adds a biometric-preference write to this screen; it must come after this
   check), and treats `true` exactly like the error below. Error state message
   `A wallet already exists on this device.` with one button, `Open it`, that calls
   `useWalletSession().refresh()` — the root navigator then routes to the lock screen
   (`RootNavigator.tsx:222-227`). No "Try again".
6. **Reset, not replace.** On success, `navigation.reset({index: 0, routes:
   [{name: 'WalletReady'}]})` replaces `navigation.replace('WalletReady')` (`:129`). The
   onboarding stack is then `[WalletReady]`; `Join` and `Recovery` still push on top of it
   (`WalletReady.tsx:51,58`) and come back to it. Android Back from `WalletReady` leaves
   the stack root (the OS backgrounds the app); on return, in-memory onboarding state is
   intact, and after a process kill `hasWallet` routes to the lock screen.
7. **Block leaving mid-seal.** `GenerateWallet` calls
   `usePreventRemove(!finished && error === null, () => {})` (already used in
   `RecoverFromCircle.tsx:26,81`) so Back during the seal is ignored; `finished` flips
   true just before the reset.
8. **Keep `gestureEnabled: false`** on the three screens (it still matters on iOS); fix
   its neighbouring comment only if one claims Android coverage (none does today).

## Read first

- `../mobile/README.md`, `CONTRIBUTING.md` (DCO: `git commit -s`), `SECURITY.md`,
  `docs/security/audit-2026-10.md` RRN-M-013 and "Documentation that the code does not
  back" (`GenerateWallet.tsx:8`); PROCESS.md "Mobile-repo tickets".
- `src/screens/onboarding/GenerateWallet.tsx:61-146` (effect, `startedRef`, `retry`);
  `OnboardingContext.tsx:46-74`; `BiometricSetup.tsx:66-69`; `Passphrase.tsx:35-37`;
  `passphraseStrength.ts:9-10`; `WalletReady.tsx:25-64`.
- `src/wallet/Wallet.ts:133-177` (`CreateWalletOptions`, `createWallet`,
  `persistWallet`), `:240-267` (`hasWallet`, `changePassphrase`), `:309-313`
  (`factoryReset` — deletes `WALLET_FILE`, so a reset device can onboard again).
- `src/navigation/RootNavigator.tsx:75-110,212-229`.
- `@react-navigation/core` `usePreventRemove` (installed, v7); the existing use in
  `RecoverFromCircle.tsx:78-90`.
- Tests: `__tests__/onboarding.test.tsx` (mocked `createWallet`/`persistWallet`, nav
  stand-in at `:96-98`; GenerateWallet tests `:258-465`), `__tests__/Wallet.test.ts:350-460`
  (in-memory store), `__tests__/changePassphrase.test.tsx`.

## Design (implement exactly)

### Step 1 — storage guards
`Wallet.ts`: constant, two error classes, `overwrite` option, checks in `persistWallet` /
`createWallet` / `changePassphrase` (pre-decisions 1–3). `Wallet.test.ts` currently seals
under `'pw'`, `'old-pass'`, `'new-pass'`: replace with a 12+ character constant
(`const PASS = 'correct horse battery'`) — mechanical, no behavior change.
Check: `yarn test Wallet changePassphrase backgroundCredential`.

### Step 2 — screen
`GenerateWallet.tsx`: passphrase precondition (4), `WalletExistsError` branch (5),
`reset` (6), `usePreventRemove` (7). Rewrite the header line 8 to: "The passphrase is
wiped from onboarding state once sealing succeeds, and the stack is reset to
WalletReady so the screens that held it are unmounted and cannot be revisited."
Update `OnboardingContext.tsx:8-9` likewise. Check: `yarn test onboarding`.

### Step 3 — docs, then the full gate.

## Tests (must exist and pass)

- **`Wallet.test.ts` › `persistWallet refuses to overwrite an existing wallet`** —
  regression, **fails today**: `createWallet(PASS, store)`, then
  `persistWallet(other, PASS, store)` rejects `WalletExistsError` and `loadWallet(PASS)`
  still returns the first address.
- `Wallet.test.ts` › `createWallet refuses when a wallet exists, before minting a key` —
  spy `WalletContents.createNew` is not called.
- `Wallet.test.ts` › `overwrite: true is the only way to replace a wallet`.
- **`Wallet.test.ts` › `an empty or short passphrase is refused`** — `''` and 11 chars
  reject `WeakPassphraseError` for `createWallet`, `persistWallet`, and
  `changePassphrase(new)`; nothing is written (`store.has` stays as before).
- **`onboarding.test.tsx` › `GenerateWallet never runs with a wiped passphrase`** —
  regression for the Back path: `mockOnboarding.passphrase = ''`; render; advance
  timers; `mockCreateWallet` and `mockPersistWallet` were **not** called; the
  "no longer in memory" text shows.
- `onboarding.test.tsx` › `success resets the stack to WalletReady` — `nav.reset` called
  with `{index: 0, routes: [{name: 'WalletReady'}]}`; `nav.replace` not called. Update
  the existing `creates the wallet … and advances` and recover-path assertions from
  `replace` to `reset`; add `reset: jest.fn()` to the `nav()` stand-in.
- `onboarding.test.tsx` › `an existing wallet routes to the lock screen, no retry` —
  `mockCreateWallet` rejects a `WalletExistsError`; "Open it" calls `mockRefresh`; no
  "Try again" button.

## Docs

- `../mobile/docs/security/audit-2026-10.md` under RRN-M-013: **Update (<date>, PR #N)**
  — the wallet layer refuses to overwrite a stored wallet without an explicit flag and
  refuses a passphrase under 12 characters; onboarding resets the stack to WalletReady
  and blocks Back during the seal; the Rust `encrypt` empty-passphrase refusal remains
  open under RRN-A-050 (SEC.24). Under RRN-M-004 (August, via the status table) add
  nothing — SEC.M9 owns the status table refresh.
- `../mobile/SECURITY.md`: no change (it makes no claim about overwrite).

## Acceptance

- `yarn lint && yarn tsc --noEmit && yarn test` green; the three regression tests fail on
  `main` and pass on the branch.
- `grep -n "navigation.replace('WalletReady')" src` returns nothing.
- `grep -rn "store.save(SecureStoreKeys.WALLET_FILE" src` lists exactly three writers:
  `persistWallet` (guarded), `changePassphrase` and `setBiometricUnlock` (same identity).
- PR body cites RRN-M-013 and states no FFI/fixture change and the RRN-A-050 split.

## Out of scope

- Empty-passphrase refusal in Rust `EncryptedWallet::encrypt`, KDF clamps — RRN-A-050,
  **SEC.24**.
- Passphrase strength rules beyond the length floor, clipboard export (RRN-M-003/004) —
  not assigned to this ticket; leave.
- Biometric preference persistence at onboarding (RRN-M-022) — **SEC.M7**.
- Lock-screen behavior and key-handle destruction (RRN-M-023) — **SEC.M7**. SEC.M7 also
  edits `GenerateWallet.tsx` (persist the biometric choice before the wallet write):
  rebase onto whichever merges first; the existence check stays ahead of every write.

## Reviewer prompt must include

1. No path from any onboarding screen can call `createWallet`/`persistWallet` when a
   wallet exists or with a passphrase under 12 characters — check the storage guard, not
   only the screen guard, and that `createWallet` checks before minting a key.
2. Every `WALLET_FILE` writer is accounted for (three), and only `persistWallet` can
   introduce a *different* identity.
3. After success the onboarding stack holds only `WalletReady` (plus whatever it pushes);
   `Join`/`Recovery` from WalletReady still work and come back to it.
4. `usePreventRemove` is released on success and on error (no stuck screen).
5. DCO `Signed-off-by` on every commit; no ticket or model names in the diff.
