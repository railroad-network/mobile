# SEC.M4 — Discovery: no silent host replacement, validated hosts, explicit active station

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** RRN-M-016 (Medium — the host-replacement half only), RRN-M-025 (Low),
RRN-M-026 (Low).
**Crates / paths:** `src/network/Discovery.ts`, `src/network/Pairing.ts`,
`src/network/resolveEndpoint.ts`, `src/network/pairedStation.ts`,
`src/network/useStation.ts`, `src/network/backgroundSync.ts`, `src/crypto/constants.ts`,
screens `join/Find.tsx`, `join/Pair.tsx`, `main/PairedStations.tsx`, `main/Home.tsx`;
`__tests__/`.
**Depends on:** none (not blocked on station work). No FFI, wire, or fixture change.
The pairing-code half of RRN-M-016 is **SEC.M5** (after SEC.11).
**Branch:** `fix/discovery-host-integrity-and-active-station`
**PR title:** `fix(network): keep discovered hosts from being swapped, validate them, and choose the active station explicitly`

> **Provenance.** Both native discovery modules re-deliver a re-announced instance
> name, and `Discovery.onFound` stores by name (`Discovery.ts:213`), so a spoofed
> advertisement carrying the real instance name replaces the genuine row's host and
> port — no ARP spoofing needed (RRN-M-016). A manual host must match
> `/^[A-Za-z0-9._-]+$/` (`:329`) but a discovered one is only checked non-empty
> (`:273-275`); iOS passes the SRV `hosttarget` verbatim
> (`HybridStationDiscovery.swift:316`) into `http://${host}:${port}/pair`
> (`Pairing.ts:225`) and, once paired, into every request (`resolveEndpoint.ts:64-65`)
> — RRN-M-025, *Plausible* (unescaped URL characters in `hosttarget` not exercised).
> The active station is `data[0]` of a list sorted by address (`useStation.ts:35-38`,
> `pairedStation.ts:61`; `backgroundSync.ts:94` likewise), so pairing a second station
> silently redirects every read, write and background sync — or does nothing —
> depending on how its address sorts (RRN-M-026). All traced.

## Goal

A discovered row's host/port can never be changed by a later advertisement; a
conflicting re-announcement is surfaced and blocks one-tap pairing to that row. Every
host — discovered, typed, stored, or about to be dialled — passes one validator. The
active station is a stored, explicit choice; with more than one paired station and no
choice, the app asks instead of guessing.

## Pre-decisions (maintainer-recorded; implement as written)

1. **First announcement wins; conflicts are flagged, not applied.** In `onFound`, if
   `found` already holds `name`: identical `host`, `port` and TXT `address` → refresh
   `version` only; any difference → keep the stored row unchanged and set
   `conflict: true` on it (new optional `Station.conflict?: boolean`). `onLost(name)`
   still deletes the row (a later fresh announcement is a new row). `start()` clears
   flags with the map, as today.
2. **A conflicted row cannot be one-tap paired.** `Find.tsx` `StationRow`: when
   `station.conflict`, render a `warning` Badge `Name in use twice` and a caption
   `Two devices are announcing this name. Ask the operator for the station’s address
   and enter it by hand.`; the row is not pressable (`disabled`, no `onPress`). Manual
   entry stays available.
3. **One host validator**, exported from `Discovery.ts` as
   `isValidStationHost(host: string, origin: StationOrigin): boolean`:
   - one optional trailing `.` is ignored; total length 1–253;
   - if every label is digits: must be a dotted quad, each octet `0`–`255` with no
     leading zero (except `0` itself), not `0.0.0.0`, not `255.255.255.255`, first
     octet not `224`–`239` (multicast); for `origin === 'discovered'` also not
     `127.*` (an mDNS answer pointing at loopback is never a LAN station);
   - otherwise each label matches `/^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$/`;
   - nothing else: no `:` (IPv6 stays unsupported, as for manual entry today), `/`,
     `?`, `#`, `@`, `%`, `[`, `]`, `\`, whitespace, or empty label.
   `validate()` (discovered) and `parseManualStation` (manual, replacing the regex at
   `:329`) both call it. Manual entry stays a superset-compatible check except for
   leading/trailing hyphens and over-long labels.
4. **Validate again before dialling and before storing.** `requestPairing` returns a new
   failure `{ok: false; error: 'invalid-host'}` without fetching when the station's
   host fails the validator (Pair.tsx copy: `That station address isn’t valid. Go back
   and choose the station again.`). `endpointFor` returns `{error: 'no-endpoint'}` for a
   stored host that fails it (covers a host stored before this ticket);
   `addPairedStation` and `updatePairedStationHost` throw / return `false` respectively
   on an invalid host. Stored hosts are validated with origin `'manual'` rules (the
   loopback rule applies only at discovery).
5. **Active station is stored.** New `SecureStoreKeys.ACTIVE_STATION =
   'rrn.station.active'` (bech32 address, plain UTF-8, no biometric gate — like
   `PAIRED_STATIONS`; `factoryReset` deletes it automatically as part of
   `SecureStoreKeys`). In `pairedStation.ts`: `getActiveStationAddress`,
   `setActiveStation(address)` (throws if not paired), and a pure
   `chooseActiveStation(stations, activeAddress): {station: PairedStation | null;
   needsChoice: boolean}`:
   - stored address present and paired → that station;
   - else exactly one paired → that one (`needsChoice: false`);
   - else zero → `null`, `needsChoice: false`; two or more → `null`, `needsChoice: true`.
   No lowest-address fallback anywhere. `loadPairedStations` keeps sorting for display.
6. **Who sets it.** `addPairedStation` sets the active station only when the device had
   **no** paired station before. `removePairedStation` of the active address clears the
   key. Pair.tsx's paired step, when another station is already active, shows two
   buttons: `Use {name} now` (calls `setActiveStation`) and `Keep using {current name}`;
   onboarding (first pair) needs no choice.
7. **Switching is explicit and cache-clean.** `useSetActiveStation()` hook in
   `useStation.ts`: `setActiveStation(address)` then `queryClient.clear()` (every cached
   query is station-scoped data) so no screen shows the previous station's ledger.
   `PairedStations.tsx` shows an `Active` badge on the active row and a `Use this
   station` button on the others.
8. **Consumers.** `useActiveStation()` returns `{station, isLoading, needsChoice}` from
   `chooseActiveStation` (new query key `stationKeys.active`). `Home.tsx` shows a
   warning Banner `Choose a station` → `PairedStations` when `needsChoice`.
   `backgroundSync.ts:94` uses `chooseActiveStation` and returns a new skip reason
   `'no-active-station'` when `needsChoice` (extend the `skipped` union at `:58`).
9. **Residual, stated not fixed:** discovery stays unauthenticated (ADR-0008) — an
   attacker who announces *first*, or after the genuine station is lost, still gets a
   row; the pairing code comparison remains the authority (and is SEC.M5's to
   strengthen). Android's resolver may yield an IPv6 address first
   (`HybridStationDiscovery.kt:226-234`); such rows are now dropped instead of failing
   at pairing — say so in the PR body.

## Read first

- `../mobile/README.md`, `CONTRIBUTING.md` (DCO: `git commit -s`), `SECURITY.md`,
  `docs/security/audit-2026-10.md` RRN-M-016, RRN-M-025, RRN-M-026, and RRN-M-030
  (`pairedStation.ts:9-12` "re-discovers … by address" — no such code exists).
- `src/network/Discovery.ts:33-66` (`Station`), `:167-246` (`start`/`onFound`/`onLost`),
  `:256-294` (`validate`), `:299-342` (`parseManualStation`).
- `modules/rrn-discovery/ios/HybridStationDiscovery.swift:300-320`;
  `modules/rrn-discovery/android/src/main/java/com/margelo/nitro/rrndiscovery/HybridStationDiscovery.kt:190-235`.
- `src/network/Pairing.ts:101-161,215-272`; `src/screens/join/Pair.tsx:44-60`
  (`failureMessage`), `:122-170` (confirm, paired step, `finish`); `Find.tsx:40-80,202-245`.
- `src/network/resolveEndpoint.ts:48-69`; `src/network/pairedStation.ts:1-140`;
  `src/network/useStation.ts:20-54`; `src/network/backgroundSync.ts:55-100`;
  `src/network/StationClient.ts:886-895` (host-hint refresh after a verified reply);
  `src/crypto/constants.ts:8-40`; `src/wallet/Wallet.ts` `factoryReset`.
- Tests: `__tests__/discovery.test.ts` (note `:139` **asserts the current replacement
  behavior** — it is inverted by this ticket), `discoveryScreen.test.tsx`,
  `pairing.test.ts`, `resolveEndpoint.test.ts`, `pairedStation.test.ts`,
  `pairedStationsScreen.test.tsx`, `backgroundSync.test.ts`, `home.test.tsx`.

## Design (implement exactly)

### Step 1 — validator
Add `isValidStationHost`; wire into `validate` and `parseManualStation`. Check:
`yarn test discovery`.

### Step 2 — no silent replacement
`onFound` conflict rule (pre-decision 1); `Find.tsx` row (2). Replace the test at
`discovery.test.ts:139` with its inverse (Tests). Check: `yarn test discovery discoveryScreen`.

### Step 3 — dial/store validation
`requestPairing` `invalid-host`, `endpointFor`, `addPairedStation`,
`updatePairedStationHost` (4); Pair.tsx copy. Check: `yarn test pairing resolveEndpoint pairedStation`.

### Step 4 — active station
Constant, functions, hooks, consumers (5–8). Correct `pairedStation.ts:9-12` to say the
host is a hint refreshed only after a verified reply from the same address, and that
there is no re-discovery by address. Rewrite `useStation.ts:9-11` ("Active is simply the
first paired station") to describe the stored choice. Check: `yarn test pairedStation
backgroundSync home pairedStationsScreen`.

### Step 5 — docs, then the full gate.

## Tests (must exist and pass)

- **`discovery.test.ts` › `a re-announcement under the same name never replaces the
  host`** — regression, **fails today** (replaces the `:139` test): found
  `{name:'Evening Ridge', host:'192.168.1.5'}`, then `{… host:'192.168.1.66'}`: the row
  still has `192.168.1.5` and `conflict: true`; an identical re-announcement with a new
  `version` updates only the version.
- **`discovery.test.ts` › `a discovered host with URL characters is dropped`** —
  regression, **fails today**: hosts `evil.com/x?`, `a@b`, `[::1]`, `fe80::1%wlan0`,
  `host name`, `127.0.0.1` (discovered) produce no row.
- `discovery.test.ts` › `isValidStationHost` table: accepts `station.local.`,
  `station.local`, `192.168.1.10`, `10.0.0.1`, `my_box`; rejects `''`, `.`, `-a.local`,
  `256.1.1.1`, `01.2.3.4`, `0.0.0.0`, `224.0.0.251`, a 64-char label, 254 chars total.
- `discoveryScreen.test.tsx` › `a conflicted station cannot be tapped to pair`.
- `pairing.test.ts` › `an invalid host is refused before any request` — `fetchImpl`
  not called; result `invalid-host`.
- `resolveEndpoint.test.ts` › `a stored host that fails validation is no-endpoint`.
- **`pairedStation.test.ts` › `the active station is the chosen one, not the lowest
  address`** — regression, **fails today** at the hook level: pair `rrn1zzz…` first
  (becomes active), then `rrn1aaa…`; `chooseActiveStation` returns `rrn1zzz…`.
- `pairedStation.test.ts` › `two paired, none chosen, needs a choice`;
  `› removing the active station clears the choice`; `› setActiveStation refuses an
  unpaired address`.
- `backgroundSync.test.ts` › `syncs the active station, and skips when a choice is
  needed`.
- `pairedStationsScreen.test.tsx` › `Use this station switches and clears the cache`.
- `home.test.tsx` › `asks for a choice when two stations are paired and none is active`.

## Docs

- `../mobile/docs/security/audit-2026-10.md`: **Update (<date>, PR #N)** under
  RRN-M-016 (host half: a re-announcement is flagged and blocks one-tap pairing, never
  applied; the code half remains open for SEC.M5), RRN-M-025 (one validator on discover,
  manual entry, store and dial), RRN-M-026 (stored explicit active station; asks when
  ambiguous; background sync follows it).
- `../mobile/SECURITY.md`: no change.
- In-code doc corrections listed in Step 4 (the `pairedStation.ts:9-12` mismatch the audit
  lists under RRN-M-030).

## Acceptance

- `yarn lint && yarn tsc --noEmit && yarn test` green; the three regression tests fail on
  `main` and pass on the branch.
- `grep -rn "stations\[0\]\|data\[0\]" src/network src/screens` returns nothing.
- `grep -n "A-Za-z0-9._-" src/network/Discovery.ts` returns nothing (the regex is gone;
  the validator replaces it).
- PR body cites RRN-M-016 (host half), RRN-M-025, RRN-M-026, ADR-0008 (discovery is a
  claim), and states no FFI/fixture change plus the residuals in pre-decision 9.

## Out of scope

- Pairing code length / commitment, showing the phone's address beside the code,
  response binding — RRN-M-016 code half and RRN-M-018, **SEC.M5** (after SEC.11/12).
- Unpairing clearing the background credential, nonce and cursor — RRN-M-028, **SEC.M7**.
  SEC.M7's new `unpairStation` wraps `removePairedStation`, so clearing the active key
  inside `removePairedStation` (pre-decision 6) covers both; rebase onto whichever merges
  first and keep that call order.
- Error-body rendering, response size caps, redirects — RRN-M-024, **SEC.M8**.
- Polling the stored host on foreign networks (RRN-M-030 first bullet) — **SEC.M9**.
- Preferring IPv4 in the Android resolver — not assigned; residual.

## Reviewer prompt must include

1. No code path lets a later `onFound` change a stored row's host or port; the conflict
   flag survives until `onLost` or `start()`.
2. `isValidStationHost` is called at all four points (discover, manual, store, dial) and
   rejects every URL-significant character; check the table test against the spec.
3. No remaining "first/lowest station" selection anywhere (`useStation`, `backgroundSync`,
   `useStationSubscription`, `useConnectivity` in `useLedger.ts:777-790`).
4. Switching stations clears the query cache before any screen can render the old
   station's data, and the active key is removed by factory reset and by unpairing it.
5. DCO `Signed-off-by` on every commit; no ticket or model names in the diff.
