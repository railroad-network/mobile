/** What others have agreed or sent to pay the member that is not yet in the balance. */
import {STATION_CLOCK_SKEW_SECS} from '../wallet/verifiedRecord';
import type {Transaction} from './types';

export function comingInCenti(txs: readonly Transaction[], now: number): number {
  let coming = 0;
  for (const {state, amountCenti, expiresAt} of txs) {
    const lapsed =
      state === 'pending' && expiresAt !== undefined && now > expiresAt + STATION_CLOCK_SKEW_SECS;
    if (state !== 'settled' && state !== 'cancelled' && !lapsed && amountCenti > 0) {
      coming += amountCenti;
    }
  }
  return coming;
}
