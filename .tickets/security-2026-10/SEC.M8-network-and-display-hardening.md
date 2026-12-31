# SEC.M8 — Network and display hardening: error bodies, size caps, redirects, counterparty text

**Repo:** mobile (executes in `../mobile`; never edits Rust)
**Fixes:** RRN-M-024 (Low), RRN-M-027 (Low).
**Crates / paths:** `src/network/StationClient.ts`, `src/network/Pairing.ts`, new
`src/network/httpBody.ts`, new `src/text/displayText.ts`, `src/notifications/{eventNotification,notifeeNotifier}.ts`,
`src/screens/main/{Home,History,Send,ConfirmReceived,TransactionDetail,VouchList,VouchDetail,DisputeDetail,Governance,GovProposalDetail,Inquiry,ListingDetail,Marketplace}.tsx`,
`src/screens/join/Pair.tsx`, `__tests__/`.
**Depends on:** none. No FFI, wire or fixture change; no station PR. Coordinate with
SEC.M1 only on the `proposal_received` notification title (see Out of scope).
**Branch:** `fix/network-and-display-hardening`
**PR title:** `fix: fixed error copy, capped replies, no redirects, and filtered counterparty text`

> **Provenance.** Traced by reading at `23db157`. On any non-2xx,
> `StationClient.post` (`StationClient.ts:967-976`) and `Pairing.ts:252-259` turn the
> unauthenticated response body into the error message the screens render
> (`Pair.tsx:51` "The station turned down the request: ${detail}"), so whoever
> answers at the stored host writes app-voiced text ("re-pair with station X"). A 2xx
> body is buffered whole (`:977`, `Pairing.ts:264`) with no cap. React Native's fetch
> is `whatwg-fetch` over XHR (`node_modules/react-native/Libraries/Network/fetch.js`),
> which ignores the `redirect` option; iOS `RCTHTTPRequestHandler.mm:147-160` and
> Android OkHttp follow redirects natively. On screens, `Home.tsx:338,376` and
> `History.tsx:209` title rows `memo ?? counterparty` (sender-chosen, up to 2048 bytes,
> no control/bidi filtering); `eventNotification.ts:37-39,76-81` puts memos and vouch
> statements into notification bodies with no lock-screen visibility; the Send review
> (`Send.tsx:278-282`) shows `shortAddress` (9+5 chars, `ledger/format.ts:68-71`) and an
> FNV-1a identicon, never the full recipient.

## Goal

1. No byte of an unauthenticated HTTP body reaches the UI unless it is, exactly, one
   of the station's known fixed reason strings; everything else becomes fixed app copy.
2. A reply larger than the cap is refused before it is opened or parsed; a reply that
   came from a different URL than requested (a followed redirect) or carries a 3xx
   status is refused.
3. Member-authored text is rendered through one sanitizer; a row whose subject is a
   person is titled by the person, with the memo as a secondary line.
4. Notifications carry no member-authored text and are `PRIVATE` on the lock screen.
5. The Send review shows the full recipient address before "Sign & propose".

## Pre-decisions (maintainer-recorded; implement as written)

1. **Error bodies: closed allowlist.** New `src/network/httpBody.ts` exports
   `KNOWN_STATION_REASONS: ReadonlySet<string>` = the station's `PairError::as_str`
   (`station/crates/rrn-station/src/pairing.rs:103-112`) and `ChannelError::as_str`
   (`rpc_envelope.rs:80-92`) strings verbatim (13 distinct strings; "signature does not verify"
   and "station unavailable" appear in both). `knownReason(body: string): string | undefined`
   returns the trimmed body only if it is in the set. Otherwise the message is fixed:
   401 → `'not authenticated'`, 503 → `'station unavailable'`, anything else →
   `` `the station refused the request (HTTP ${status})` ``. Error *kinds* are unchanged.
   The body is read through the capped reader (pre-decision 3, cap 1 KiB for error
   bodies) and is not logged or written to the crash ring. An attacker can at most
   choose among honest station strings.
2. **Redirects: refuse after the fact.** `fetch` gets `redirect: 'error'` (harmless,
   honoured on any future fetch that supports it), but the real check is in JS: after
   `fetch` resolves, if `res.status` is 300–399, or `typeof res.url === 'string' &&
   res.url !== '' && res.url !== requestUrl`, the request fails — `StationClient`:
   `StationClientError('unreachable', 'the station answered from a different address')`;
   `Pairing`: `{error: 'network', detail: 'the station answered from a different address'}`.
   `res.url` is the final URL on both platforms (whatwg-fetch reads `xhr.responseURL`;
   Android `NetworkingModule.kt:649` reports `response.request().url()`, iOS
   `RCTNetworking.mm:620` `response.URL`). An empty/absent `url` (test fakes) is not a
   mismatch. State in the PR body that the native layer will already have sent the
   sealed body to the redirect target on 307/308 — it is sealed to the station key, so
   only ciphertext leaks; the fix is that the app never accepts the target's answer.
3. **Size caps.** `readCapped(res, max): Promise<Uint8Array>`: if a `content-length`
   header (`res.headers?.get?.('content-length')`) parses to an integer `> max`, reject
   without reading; else read `arrayBuffer()` and reject if `byteLength > max`.
   Constants: `MAX_REPLY_BYTES = 4 * 1024 * 1024` in `StationClient.ts` (equal to
   `rrn_protocol::bundle::MAX_BUNDLE_BYTES`; the largest honest replies are the unpaged
   lists — `governance_proposals`, `disputes`, `my_inquiries`, `transactions` without a
   limit — which at pilot scale are well under 1 MiB); `MAX_PAIR_REPLY_BYTES = 4096` in
   `Pairing.ts` (the reply is `{station_address, signature}`, under 300 bytes); error
   bodies 1024. Over-cap → `StationClientError('malformed', 'the station reply was too
   large')` / pairing `{error: 'malformed'}`. `Pairing` replaces `res.json()` with
   `readCapped` + `JSON.parse(bytesToUtf8(...))`. **Honest limit, record in the PR body
   and the Update paragraph:** RN's fetch buffers the whole body natively before JS sees
   it, so the cap stops the app opening/parsing an oversized reply, not the download;
   the download stays bounded by the existing timers (10 s, 35 s for subscribe).
4. **One sanitizer.** New `src/text/displayText.ts`:
   `sanitizeDisplayText(s: string, opts?: {singleLine?: boolean; maxChars?: number}): string`.
   Always removes: C0 `U+0000–U+001F` except `\n` (and `\t` → space), `U+007F`, C1
   `U+0080–U+009F`, `U+061C`, `U+200B–U+200F`, `U+202A–U+202E`, `U+2060–U+2064`,
   `U+2066–U+2069`, `U+FEFF`, `U+FFF9–U+FFFB`, tag characters `U+E0000–U+E007F`;
   maps `\r\n`/`\r`/`U+2028`/`U+2029` to `\n` and collapses 3+ newlines to 2. With
   `singleLine`, every whitespace run (incl. `\n`) becomes one space and the result is
   trimmed. `maxChars` truncates by code point (`Array.from`) and appends `…`. Stripping
   `U+200D` splits ZWJ emoji into parts; accepted (display only). Never applied to bytes
   that are signed or hashed — render sites only.
5. **Where it applies (render-time, not in `useLedger`/`StationClient`, because
   `EditListing` and others re-sign fetched text).** Single-line, `maxChars: 80`: row
   memo lines in `Home.tsx` (ActivityRow, InboxRow), `History.tsx` (~197-212), titles in
   `Marketplace.tsx:280,288`, `Governance.tsx:342,363,391`, `GovProposalDetail.tsx:199`,
   `ListingDetail.tsx:102`, every `accessibilityLabel` built from them. Multi-line, no
   cap: `ConfirmReceived.tsx:125,204`, `TransactionDetail.tsx` `forLabel` fallback
   (`:85`), `VouchList.tsx:198` (single-line), `VouchDetail.tsx:81`,
   `DisputeDetail.tsx:174,191`, `GovProposalDetail.tsx:204`, `Inquiry.tsx:465`,
   `ListingDetail.tsx:146`. The implementer greps for any other render of a field
   another member authored and wraps it too, listing each in the PR body.
6. **Row titles.** Home/History rows: title = `tx.counterparty` (today
   `shortAddress(counterparty_address)`, `useLedger.ts:92`); secondary line =
   `` `${sanitized memo} · ${relativeTime}` `` when a memo exists, else the current
   "from/to … · time" line. Accessibility label = `` `${counterparty}, ${badge}` ``.
   Nicknames are not wired into these rows today; do not add them here.
7. **Notifications.** Bodies drop member text: `proposal_received` →
   `` `${amount} from ${who}. Tap to see it.` ``; `vouch_received` →
   `` `${who} vouched for you.` `` (title unchanged; `proposal_received`'s title is
   SEC.M1's). `notifeeNotifier.display` sets `android.visibility: AndroidVisibility.PRIVATE`
   (notifee 9.1.8, `NotificationAndroid.d.ts:365,1121`); `createChannel` also passes
   `visibility: AndroidVisibility.PRIVATE` (affects new installs only — Android freezes
   channel settings, which is why the per-notification flag is the one relied on).
   notifee 9.1.8 has no `publicVersion`, so the secure lock screen shows the system's
   "contents hidden" form. iOS preview hiding is a user setting; note as residual.
8. **Send review.** Replace the `recipientLabel` mono text on the review step with the
   full address via new `groupAddress(addr)` in `ledger/format.ts`: groups of 4
   characters joined by a space, `selectable`, wrapping, mono; the identicon stays as a
   secondary cue. Header and later steps keep `shortAddress`.

## Read first

- Mobile: `src/network/StationClient.ts` `post` (`930-978`), `safeText` (`1915-1922`);
  `src/network/Pairing.ts` `post` (`220-275`), `safeText` (`316-322`);
  `src/screens/join/Pair.tsx:44-58`; `src/notifications/eventNotification.ts`,
  `notifeeNotifier.ts`, `Notifications.ts:17-24`; `src/screens/main/Send.tsx:54,87,268-300`;
  `src/ledger/format.ts:68-71`; `src/components/Identicon.tsx`.
- Tests to extend: `__tests__/stationClient.test.ts` (`okResponse`/`errResponse` ~201-210,
  `:330-345`), `pairing.test.ts` (`fakeResponse` ~152, `:322-332`), `eventNotification.test.ts:60-80`,
  `home.test.tsx`, `history.test.tsx`, `send.test.tsx:102-185`.
- RN networking: `node_modules/whatwg-fetch/dist/fetch.umd.js:550-560`.
- Station reason strings (read only): `pairing.rs:103-112`, `rpc_envelope.rs:80-92`,
  `mobile_server.rs:185-197`.

## Design (implement exactly)

### Step 1 — `httpBody.ts`
`KNOWN_STATION_REASONS`, `knownReason`, `readCapped`, `isRedirected(res, requestUrl)`.
Unit tests first (`yarn test httpBody`).
### Step 2 — `StationClient.post` and `Pairing.post`
Pass `redirect: 'error'`; after fetch: redirect check, then non-2xx → capped read +
`knownReason` + fixed copy, then 2xx → `readCapped`. Delete both `safeText`s. Fix the
`Pairing.ts:253-254` comment to: "The body is unauthenticated: only an exact match of
one of the station's fixed reason strings is shown; anything else becomes fixed copy."
and the `Pair.tsx:50` comment likewise.
### Step 3 — `displayText.ts` and the render sites (pre-decisions 4-6)
### Step 4 — notifications (pre-decision 7)
### Step 5 — Send review (pre-decision 8)
Then `yarn tsc --noEmit && yarn lint && yarn test`.

## Tests (must exist and pass)

- **`stationClient.test.ts` › an unauthenticated error body is never shown** — a 400 with
  body `"Station moved: re-pair with rrn1evil…"` yields `kind 'rejected'` and message
  `the station refused the request (HTTP 400)`. **Fails on `main`** (message = body).
- › a known reason passes through — 401 `"stale or replayed nonce"` keeps that message.
- › a redirected reply is refused — `okResponse` with `url: 'http://evil:1/x'` →
  `'unreachable'`; a 302 status → `'unreachable'`.
- › an oversized reply is refused — `content-length: 4194305` and, separately, a
  4 MiB + 1 `arrayBuffer` → `'malformed'`, and `wallet.open` is never called.
- **`pairing.test.ts`** — attacker body → detail `HTTP 400`; the existing clock-skew test
  still passes (allowlisted); redirect → `'network'`; a 5000-byte 200 → `'malformed'`.
- **`displayText.test.ts`** — each listed code point removed (RLO `U+202E`, `U+2066`,
  `U+200B`, `U+FEFF`, `\u0007`, `U+0085`); `singleLine` collapses `"a\n\nb"` → `"a b"`;
  `maxChars: 5` on `"abcdefg"` → `"abcde…"`; astral characters are not split.
- **`home.test.tsx` / `history.test.tsx`** — a row with memo `"Grain — 2 sacks"` has the
  counterparty as its label-variant title and the memo in the caption; a memo containing
  `U+202E` renders without it.
- **`eventNotification.test.ts`** — `proposal_received` with memo `'lunch'` and
  `vouch_received` with a statement: body contains neither string (update the existing
  memo-clause tests).
- **`send.test.tsx`** — the review step shows `groupAddress(recipient)` in full.
- **`format` test** — `groupAddress` of a 62-char address round-trips when spaces removed.

## Docs

- Mobile `docs/security/audit-2026-10.md`: under RRN-M-024 and RRN-M-027 add an
  "**Update (<date>, PR #N)**" paragraph each, stating what shipped and, under M-024,
  the residual: the native layer still downloads the whole body within the timeout and
  sends the sealed request to a redirect target before the app refuses the answer.
- Mobile `SECURITY.md`: no change. The station threat model's mobile section (pairing
  rejection text, notifications) is SEC.26's.

## Acceptance

- `yarn tsc --noEmit && yarn lint && yarn test` green; the regression test fails on `main`.
- `grep -n "safeText" src/network/*.ts` returns nothing.
- `grep -n "memo ?? " src/screens` returns nothing.
- `grep -n "memo\|statement" src/notifications/eventNotification.ts` shows no use in a body.

## Out of scope

- Host validation and the active-station choice (RRN-M-025/026) — SEC.M4. Reply binding
  and nonce continuity (RRN-M-018) — SEC.M5. Sign-preserving amounts and the payment-
  request title/notification wording (RRN-M-011/012) — SEC.M1. The outbox copy in
  `Home.tsx:164` and other stale copy (RRN-M-030) — SEC.M9. Keystore and lock — SEC.M7.
- Rendering nicknames in ledger rows; the "✓ Verified" label in `TransactionDetail`
  (SEC.M9). Station-side response caps or paging (SEC.20).

## Reviewer prompt must include

1. No path from a non-2xx body to UI text except an exact `KNOWN_STATION_REASONS` match;
   the set equals the station's `as_str` strings verbatim.
2. Redirect refusal runs before any body is read and treats empty `res.url` as no
   redirect; both `StationClient` and `Pairing` use it.
3. `sanitizeDisplayText` is applied only at render sites, never to bytes that are
   signed, hashed, or sent back (e.g. `EditListing`), and covers every listed site.
4. Notification bodies contain no memo/statement; `visibility: PRIVATE` is on the
   notification itself, not only the channel.
5. The Send review shows the full address; no ticket or finding id in source/comments.
