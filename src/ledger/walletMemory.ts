import {clearAttempts} from './attempts';
import {clearDecisions} from './decisions';
import {clearOutbox} from './outbox';

/**
 * Drops what is held in memory on behalf of a wallet that is being erased or
 * replaced, so nothing it signed or sent is shown or presented by the next one.
 */
export function forgetWalletMemory(): void {
  clearOutbox();
  clearDecisions();
  clearAttempts();
}
