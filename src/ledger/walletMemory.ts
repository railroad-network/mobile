import {clearAttempts, forgetArrived} from './attempts';
import {clearConfirmedDecisions, clearDecisions} from './decisions';
import {clearDrafts} from './drafts';
import {clearOutbox} from './outbox';

/**
 * Drops what is held in memory on behalf of a wallet that is being erased or
 * replaced, so nothing another identity signed or sent is shown or presented by
 * the next one. `staying` is the address taking its place: what that identity
 * typed and has not sent is kept, and what it signed and has not heard back
 * about, so that pressing again presents the same record.
 *
 * The display rows go either way. A payment is listed only once the station
 * holds it, and the station lists it again.
 */
export function forgetWalletMemory(staying?: string): void {
  clearOutbox();
  clearDecisions();
  clearDrafts(staying);
  clearAttempts(staying);
}

const watchingRestores = new Set<() => void>();

/** Tells of a restore, whichever pass noticed it. */
export function subscribeRestores(restored: () => void): () => void {
  watchingRestores.add(restored);
  return () => watchingRestores.delete(restored);
}

/**
 * Drops what the phone holds as done at a station that has been restored from an
 * older backup. The station lists again whatever it still has.
 */
export function forgetRestoredStation(stationAddress: string): void {
  clearOutbox(stationAddress);
  clearConfirmedDecisions();
  forgetArrived(stationAddress);
  watchingRestores.forEach(restored => restored());
}
