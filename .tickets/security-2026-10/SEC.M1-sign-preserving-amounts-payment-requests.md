# SEC.M1 — Sign-preserving amounts on every action; a real payment-request UI

**Repo:** mobile (`../mobile`, executed there; never edits Rust)
**Fixes:** RRN-M-011 (High), RRN-M-012 (Medium).
**Crates / paths:** `src/ledger/format.ts`, `src/ledger/txDisplay.ts`, `src/ledger/types.ts`,
`src/components/Amount.tsx`, `src/notifications/eventNotification.ts`, screens
`Inquiry.tsx`, `ListingDetail.tsx`, `ConfirmReceived.tsx`, `Home.tsx`, `History.tsx`,
`TransactionDetail.tsx`, `Marketplace.tsx`, `CreateListing.tsx`, `Send.tsx`; `__tests__/`.
**Depends on:** none. No FFI, wire, or fixture change. Station companion SEC.2 makes a
negative Goods/Services offer impossible at the station; this ticket does not wait for
it — the phone must render signs correctly regardless (Commons subsidies stay negative).
**Branch:** `fix/sign-preserving-amounts-and-payment-requests`
**PR title:** `fix(ledger): keep the sign on every amount beside an action and show payment requests as requests`

> **Provenance.** `formatCommons` (`src/ledger/format.ts:21-27`) takes `Math.abs`
> by design — `<Amount>` draws the sign separately — but every call-to-action
> uses it directly. A buyer's −20.00 offer renders on the provider's button as
> **"Accept 20.00"** (`Inquiry.tsx:593`), the banner says "agreed at 20.00"
> (`:694-695`), the recurring card says "You'll be charged 20.00" (`:316`).
> Station-side the audit reproduced the consequence (RRN-A-015: four charges
> later the provider sits at −80.00). Separately, a negative-amount proposal is a
> payment *request* that debits its receiver (ADR-0018; `engine.rs:317-324`), yet
> the station row is `direction: "in"` and the phone derives everything from
> direction: notification "Incoming payment … Tap to confirm"
> (`eventNotification.ts:28-41`), inbox "from X" (`Home.tsx:374-386`),
> "X is paying you" over "All good — I received this" (`ConfirmReceived.tsx:192,251`),
> detail "Received from / Incoming credit" (`TransactionDetail.tsx:149,243`). Traced.

## Goal

No screen, button, banner, or notification shows an amount whose sign was removed
next to a verb. Every transaction surface derives its wording from **who pays whom**
(direction *and* sign), so a payment request reads as a request the member pays,
with Pay / Decline actions. Offer entry accepts a negative number only where the
listing itself is a subsidy, matching the station rule SEC.2 adopts.

## Pre-decisions (maintainer-recorded; implement as written)

1. **`formatCommons` becomes sign-preserving.** `formatCommons(-2000) === '−20.00'`
   (U+2212 `MINUS`), `formatCommons(2000) === '20.00'` (no plus), `0 → '0.00'`. Every
   existing call site then shows the sign with no edit. The old behavior moves to a new
   **`formatCommonsMagnitude(centi)`** (unsigned digits), allowed only in: `format.ts`,
   `components/Amount.tsx` (both uses — it draws the sign itself), `ledger/txDisplay.ts`
   (direction-verb copy, after the role branch), `Marketplace.tsx:455` (`Subsidy of …`),
   `CreateListing.tsx:332` (edit prefill; `isSubsidy` carries the sign). A jest gate
   enforces the allowlist (Tests). `Send.tsx:372-374`'s local `formatSigned` is promoted
   to `format.ts` as **`formatSignedCommons`** (`+20.00` / `−20.00` / `0.00`) and imported.
2. **One role function for transactions** in `src/ledger/txDisplay.ts`:
   `paymentRole(tx: {direction; amountCenti}): PaymentRole` where
   `'paying_you'` = in & amount ≥ 0, `'requesting_from_you'` = in & < 0,
   `'you_paid'` = out & ≤ 0, `'you_requested'` = out & > 0 (zero takes the ordinary
   direction role). Plus `paymentCopy(role, counterparty, centi)` returning
   `{caption, heading, detailTitle, directionLabel}` — the only place direction-verb
   wording is built. Exact strings:
   - `paying_you`: caption `from {cp}`, heading `{cp} is paying you`, detailTitle
     `Received from {cp}`, directionLabel `Incoming credit`.
   - `requesting_from_you`: caption `request from {cp}`, heading
     `{cp} is asking you to pay`, detailTitle `Requested by {cp}`, directionLabel
     `Payment request — you pay`.
   - `you_paid`: caption `to {cp}`, heading `You paid {cp}`, detailTitle `Sent to {cp}`,
     directionLabel `Outgoing debit`.
   - `you_requested`: caption `request to {cp}`, heading `You asked {cp} to pay`,
     detailTitle `Requested from {cp}`, directionLabel `Payment request — they pay`.
   Correct the `Transaction.amountCenti` doc (`types.ts:35-38`): sign is money flow for
   this member; it is **not** always consistent with `direction` (a request inverts it).
3. **ConfirmReceived branches on role.** For `requesting_from_you`: heading from
   `paymentCopy`, `<Amount>` signed (negative, red), a warning banner titled
   `This is a request for you to pay` with body `Confirming signs a debit of
   {formatCommonsMagnitude} from your balance to {cp}. Only pay requests you agreed to.`,
   primary button **`Pay {formatCommonsMagnitude}`**, ghost button **`Decline`** (same
   local reject as today). The success step heading becomes `You agreed to pay`. The
   signing call (`useConfirmProposal`) is unchanged — a confirmation is a confirmation.
   `paying_you` keeps today's copy byte-for-byte.
4. **Inbox stays inclusive, not silent.** `useInbox` keeps negative proposals; `InboxRow`
   shows `paymentCopy(...).caption`, and the badge reads `Pay?` (warning) instead of
   `Confirm` for a request. `ActivityRow` and `HistoryRow` use the caption too. History's
   `Sent` / `Received` filters (`History.tsx:40-41`) filter on money flow
   (`amountCenti < 0` / `> 0`), not `direction`.
5. **Notifications.** `proposal_received` with `amount_centi < 0`: title
   `Payment request`, body `{who} asks you to pay {magnitude} ₡ — {memo}. Tap to review.`
   (memo-less form drops ` — {memo}`). `confirmation_received`: `you_paid` →
   `{who} confirmed your payment of {magnitude} ₡.`; `you_requested` →
   `{who} agreed to pay your request of {magnitude} ₡.` `settlement` / `cancellation`
   use `formatSignedCommons` (member-relative, e.g. `−20.00 ₡ with …`). The
   notification-settings toggle label "Incoming payments" is unchanged.
6. **Offer entry follows the station sign rule** (SEC.2 pre-decision 1, restated for the
   phone): a negative offer is allowed iff the listing's own `amount_centi < 0` (only a
   Commons listing can be priced below zero, `listing.rs:684`, so this is exactly the
   station rule). Replace both `parseOffer` copies (`Inquiry.tsx:664-676`,
   `ListingDetail.tsx:292-304`) with one `parseOfferCommons(input, {allowNegative})` in
   `format.ts`: optional single leading `-` or `−` only when `allowNegative`, then the
   digits go through `parseCommons` (integer centi, ≤2 decimals, safe-integer bound — no
   more `Number()` accepting `1e3`/`0x10`, no `Math.round(n*100)` float). Errors:
   `'Offers on this listing can’t be negative.'` and the existing invalid-amount text.
7. **Accept is withheld for a disallowed sign.** In `Composer`, `canAccept` additionally
   requires `acceptCenti >= 0 || thread.listed_amount_centi < 0`; otherwise render a
   danger caption `This offer is below zero on a listing that isn’t a subsidy — it can’t
   be accepted.` and only the Decline button. The button label becomes
   `Accept ${formatCommons(acceptCenti)}` (now signed).
8. **Settling an agreement follows the sign.** `SettleAction`: price > 0 → today's
   `Send {magnitude} payment`; price < 0 (subsidy) → button `Request {magnitude} from
   the provider` (same `useSettleAgreement` call — a negative proposal *is* the request;
   the provider's confirmation commits them) and the sent-state copy says
   `requested … pending the provider’s confirmation`; price === 0 → no button, caption
   `Agreed at no charge — nothing to pay.` `RecurringSettleAction` with per-period ≤ 0 →
   no button, caption `This agreement can’t become a recurring contract: a recurring
   charge must be above zero.` (SEC.2 refuses it station-side.)
9. **`OfferBar` / `MessageBubble` stay as they are** (`Inquiry.tsx:396,460`,
   `signed={centi < 0}`): they already draw the minus; a plus on every chip is noise.

## Read first

- `../mobile/README.md`, `CONTRIBUTING.md` (DCO sign-off: `git commit -s`), `SECURITY.md`,
  `docs/security/audit-2026-10.md` RRN-M-011/012; PROCESS.md "Mobile-repo tickets".
- `src/ledger/format.ts` (whole); `src/components/Amount.tsx:52-84`;
  `src/ledger/txDisplay.ts`; `src/ledger/types.ts:24-40`; `src/ledger/useLedger.ts:234-245`
  (`useInbox`), `:846-848` (station sign convention), `:920-970` (`useSettleAgreement`).
- `src/screens/main/Inquiry.tsx`: `ThreadHeader:101`, `SettleAction:177-232`,
  `RecurringSettleAction:244-345` (`:316`), `OfferBar:368-400`, `Composer:484-628`
  (`canAccept:512`, Accept `:586-594`), `currentOfferCenti:630`, `parseOffer:664-676`,
  `OutcomeBanner:681-697`. `ListingDetail.tsx:258-304`.
- `ConfirmReceived.tsx:185-256`; `Home.tsx:314-390`; `History.tsx:38-55,187-215`;
  `TransactionDetail.tsx:145-160,238-245,266-302`; `eventNotification.ts:27-72`;
  `Marketplace.tsx:449-458`; `CreateListing.tsx:322-334`; `Send.tsx:370-374`.
- Station, for the convention only: `crates/rrn-station/src/transaction_view.rs:104-112`
  (receiver sees the proposal amount unchanged), `rrn-ledger/src/engine.rs:242-247,317-324`.
- Tests to extend: `__tests__/ledgerFormat.test.ts`, `amount.test.tsx`, `inquiry.test.tsx`,
  `listingDetail.test.tsx`, `confirmReceived.test.tsx`, `home.test.tsx`, `history.test.tsx`,
  `transactionDetail.test.tsx`, `eventNotification.test.ts`, `marketplaceScreen.test.tsx`.

## Design (implement exactly)

### Step 1 — formatters
`format.ts`: rename the body to `formatCommonsMagnitude`; new signed `formatCommons`;
`formatSignedCommons`; `parseOfferCommons`. Re-export from `src/ledger/index.ts`. Move the
allowlisted callers to `formatCommonsMagnitude`; delete `Send.tsx`'s local helper. Check:
`yarn tsc --noEmit`, `yarn test ledgerFormat amount send`.

### Step 2 — role + copy
`txDisplay.ts`: `PaymentRole`, `paymentRole`, `paymentCopy` (pre-decision 2). Fix the
`types.ts` doc. Check: unit tests for all four roles and zero.

### Step 3 — transaction screens + notifications
ConfirmReceived (pre-decision 3), Home/History rows and filters (4), TransactionDetail
`:149`/`:243` via `paymentCopy`, `eventNotification.ts` (5). Check: the screen tests.

### Step 4 — marketplace
Inquiry/ListingDetail offer parsing (6), Accept guard (7), settle actions (8). Check:
`yarn test inquiry listingDetail`.

### Step 5 — gate test, docs, full gate.

## Tests (must exist and pass)

- **`inquiry.test.tsx` › `a negative offer is never shown as a positive Accept`** —
  regression, **fails today**: a Goods thread (`listed_amount_centi: 2500`) whose buyer
  offered `-2000`, viewed by the provider: no button whose text contains `Accept 20.00`;
  no Accept at all; the disallowed-sign caption is shown.
- `inquiry.test.tsx` › `a subsidy listing accepts a negative offer with its sign` —
  `listed_amount_centi: -500`, offer `-300`: button text `Accept −3.00`.
- `inquiry.test.tsx` › `the agreed banner and recurring card keep the sign`;
  `› a negative agreed price on a subsidy offers Request, not Send`;
  `› a zero or negative per-period price offers no recurring contract`.
- `listingDetail.test.tsx` › `a negative offer on a non-subsidy listing is refused` and
  `› 1e3 and 0x10 are not amounts`.
- **`confirmReceived.test.tsx` › `a payment request reads as a request the member pays`**
  — regression, **fails today**: tx `{direction:'in', amountCenti:-2000}`: text
  `… is asking you to pay`, a button `Pay 20.00`, no text `is paying you`, no button
  `All good — I received this`; pressing Pay calls the confirm hook with the id.
- `eventNotification.test.ts` › `a negative proposal notifies as a payment request` and
  the two `confirmation_received` variants.
- `home.test.tsx` / `history.test.tsx` › request caption; `Sent` filter includes an
  out-flow and excludes an inbound request's opposite.
- `transactionDetail.test.tsx` › four roles render the four `detailTitle`/`directionLabel`.
- `ledgerFormat.test.ts` › `formatCommons keeps the minus`, `formatSignedCommons`,
  `parseOfferCommons` (sign allowed/refused, `−` U+2212 accepted, `--1` refused).
- **`__tests__/amountSignGate.test.ts`** — reads every file under `src/` and asserts
  `formatCommonsMagnitude` appears only in the pre-decision-1 allowlist (fails the build
  when a new caller strips a sign).

## Docs

- `../mobile/docs/security/audit-2026-10.md`: under RRN-M-011 and RRN-M-012 add
  **Update (<date>, PR #N)** paragraphs: amounts beside actions keep their sign
  (`formatCommons` is signed; the unsigned form is allowlisted and gated by a test);
  offer entry follows the station's surface sign rule; payment requests render as
  "asking you to pay" with Pay / Decline across inbox, confirm screen, detail and
  notifications. Note the station half (RRN-A-015) is SEC.2's.
- `format.ts` / `Amount.tsx` header comments: state the signed/unsigned split and the gate.
- No README change (no new feature claim). The app stays online-only for signing.

## Acceptance

- `yarn lint && yarn tsc --noEmit && yarn test` green; the two regression tests fail on
  `main` and pass on the branch.
- `grep -rn "formatCommonsMagnitude" src | cut -d: -f1 | sort -u` lists only the allowlist.
- `grep -rn "direction === 'in'" src/screens` returns only TransactionDetail's protocol
  sender/receiver labels (`FROM`/`TO` `:268`, `:294`, `:300` — who signed the proposal,
  not who pays) — every money-flow label goes through `paymentRole`.
- PR body cites RRN-M-011, RRN-M-012, ADR-0010 (surface sign rule), ADR-0018 (requests
  debit the receiver), and states no FFI/fixture change.

## Out of scope

- Station sign rule and contract bounds — **SEC.2**. `rrn wallet confirm` — **SEC.19**.
- Verifying that the shown amount is what the confirmation commits to (station-described
  JSON vs signed bytes) — RRN-M-015, **SEC.M3**.
- Memo-as-title and unfiltered counterparty text — RRN-M-027, **SEC.M8**, which touches
  the same screens and `eventNotification.ts`: this ticket owns the amount/role wording
  and the `proposal_received` title; rebase onto whichever merges first.
- Stale "offline outbox" copy (`Home.tsx:164`) — **SEC.M9**.

## Reviewer prompt must include

1. No call site outside the allowlist formats an amount unsigned; the gate test reads the
   real tree (not a fixture list) and would fail on a new `formatCommonsMagnitude` import.
2. Every transaction label is derived from `paymentRole`, and the four roles (plus zero)
   are each covered by a render test; `paying_you` copy is byte-identical to before.
3. `parseOfferCommons` cannot produce a non-integer or unsafe-integer centi and admits a
   negative only when the listing's own price is negative, in both entry points.
4. Accept is unreachable for a negative offer on a non-negative listing, and Send is never
   offered for a non-positive agreed price.
5. DCO `Signed-off-by` on every commit; no ticket or model names in the diff.
