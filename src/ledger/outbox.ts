/**
 * Payments the station has taken that may not be in its activity list yet. They
 * are added once the station holds them, so the sender sees them at once; the
 * station's own row replaces each by id. Kept in memory only, and nothing here
 * waits to be sent: the app signs while it can reach the station.
 */
import type {Transaction} from './types';

interface OutboxEntry {
  stationAddress: string;
  tx: Transaction;
}

let entries: OutboxEntry[] = [];

/** The pending outgoing transactions sent through `stationAddress`, newest first. */
export function getOutbox(stationAddress: string): Transaction[] {
  return entries.filter(e => e.stationAddress === stationAddress).map(e => e.tx);
}

export function addToOutbox(stationAddress: string, tx: Transaction): void {
  entries = [{stationAddress, tx}, ...entries];
}

/** How many proposals are queued locally — the M1.2 stand-in for the nonce. */
export function outboxCount(): number {
  return entries.length;
}

/** Empties the outbox, or only what was sent through `stationAddress`. */
export function clearOutbox(stationAddress?: string): void {
  entries =
    stationAddress === undefined
      ? []
      : entries.filter(e => e.stationAddress !== stationAddress);
}
