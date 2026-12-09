/**
 * ⚠️ Local outbox — the pending proposals this device has created but not yet
 * transmitted. In M1.2 there is no transport (M1.3 ships mobile↔station RPC), so
 * a freshly-sent payment has nowhere authoritative to live; it is kept here, in
 * memory, purely so the sender sees it as **Pending** in Home/History right
 * away (the T1.2.5 / T1.2.7 acceptance criterion).
 *
 * This is deliberately not persisted and not authoritative: it is cleared on app
 * restart, and holds the *display* {@link Transaction} (outgoing, so a debit —
 * negative amount), not the signed proposal bytes. When M1.3 lands, the real
 * queue replaces this module (same "add on send, show as pending, reconcile when
 * the station confirms" shape), carrying the {@link SignedSendProposal} for
 * transmission and reconciling against station state.
 */
import type {Transaction} from './types';

/** A pending transaction and the station it was sent through. */
interface OutboxEntry {
  stationAddress: string;
  tx: Transaction;
}

let entries: OutboxEntry[] = [];

/** The pending outgoing transactions sent through `stationAddress`, newest first. */
export function getOutbox(stationAddress: string): Transaction[] {
  return entries.filter(e => e.stationAddress === stationAddress).map(e => e.tx);
}

/** Adds a pending transaction sent through `stationAddress` to the front of the outbox. */
export function addToOutbox(stationAddress: string, tx: Transaction): void {
  entries = [{stationAddress, tx}, ...entries];
}

/** How many proposals are queued locally — the M1.2 stand-in for the nonce. */
export function outboxCount(): number {
  return entries.length;
}

/** Empties the outbox (test hook; also used by a future factory reset). */
export function clearOutbox(): void {
  entries = [];
}
