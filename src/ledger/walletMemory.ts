import {clearAttempts} from './attempts';
import {clearDecisions} from './decisions';
import {clearOutbox} from './outbox';

/**
 * Drops what is held in memory on behalf of a wallet that is being erased or
 * replaced, so nothing another identity signed or sent is shown or presented by
 * the next one. `staying` is the address taking its place: what that identity
 * signed and has not heard back about is kept, so that pressing again presents
 * the same record.
 *
 * The display rows go either way. A payment is listed only once the station
 * holds it, and the station lists it again.
 */
export function forgetWalletMemory(staying?: string): void {
  clearOutbox();
  clearDecisions();
  clearAttempts(staying);
}
