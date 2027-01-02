/**
 * What is agreed or sent and not yet in the balance. Outgoing is counted as the
 * station counts it against the debt floor (ADR-0018): from the member's own
 * signature on, and until a proposal can no longer be confirmed. It cannot
 * include headroom a certificate holds, which the station does not send.
 */
import {STATION_CLOCK_SKEW_SECS} from '../wallet/verifiedRecord';
import type {Transaction} from './types';

export interface Waiting {
  outCenti: number;
  inCenti: number;
}

export function waitingAmounts(txs: readonly Transaction[], now: number): Waiting {
  const waiting = {outCenti: 0, inCenti: 0};
  for (const {state, direction, amountCenti, expiresAt, setAside} of txs) {
    const unconfirmed = state === 'pending';
    if (
      state === 'settled' ||
      state === 'cancelled' ||
      setAside ||
      (unconfirmed && expiresAt !== undefined && now > expiresAt + STATION_CLOCK_SKEW_SECS)
    ) {
      continue;
    }
    if (amountCenti > 0) {
      waiting.inCenti += amountCenti;
    } else if (!unconfirmed || direction === 'out') {
      // A request the member has not confirmed yet binds nothing.
      waiting.outCenti -= amountCenti;
    }
  }
  return waiting;
}
