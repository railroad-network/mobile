/**
 * What was chosen on this phone about incoming proposals, kept until the
 * station's rows show it. {@link applyDecisions} folds it onto the activity
 * list: a confirmed proposal flips to `confirmed` (with its `confirmedAt`). One
 * set aside is only marked, since nothing is signed or sent and it stays pending
 * at the station until it expires.
 *
 * Not persisted, not authoritative; cleared on app restart.
 */
import type {Transaction} from './types';

/** A local choice about one proposal. */
export type Decision = {state: 'confirmed'; confirmedAt: number} | {state: 'set-aside'};

const decisions = new Map<string, Decision>();

/** The decision recorded for proposal `id`, if any. */
export function getDecision(id: string): Decision | undefined {
  return decisions.get(id);
}

/** Records (or replaces) the local decision for proposal `id`. */
export function recordDecision(id: string, decision: Decision): void {
  decisions.set(id, decision);
}

/** Forgets all recorded decisions (test hook; also a future factory reset). */
export function clearDecisions(): void {
  decisions.clear();
}

/** Forgets confirmations. What was set aside never left the phone, so it stays. */
export function clearConfirmedDecisions(): void {
  for (const [id, decision] of decisions) {
    if (decision.state === 'confirmed') {
      decisions.delete(id);
    }
  }
}

/** Returns `txs` with any locally-recorded decisions folded in. */
export function applyDecisions(txs: Transaction[]): Transaction[] {
  if (decisions.size === 0) {
    return txs;
  }
  return txs.map(tx => {
    const decision = decisions.get(tx.id);
    if (decision === undefined) {
      return tx;
    }
    // The station is authoritative once it has advanced the proposal past
    // `pending`: a stale local decision must never mask the row the station now
    // reports — most importantly a `cancelled` row for a dispute-voided transfer
    // the receiver had earlier confirmed. Only overlay while the station has not
    // yet reconciled the choice (still `pending`).
    if (tx.state !== 'pending') {
      return tx;
    }
    return decision.state === 'confirmed'
      ? {...tx, state: 'confirmed' as const, confirmedAt: decision.confirmedAt}
      : {...tx, setAside: true};
  });
}
