/** How much a member may pay. */
import type {Balance} from './types';

/** From 50.00 a payment needs checks that do not exist yet, so the station refuses it. */
export const MAX_PAYMENT_CENTI = 4999;

/**
 * What the station would let the member sign for now, given what it says is
 * already committed. Unknown when it does not say.
 */
export function canSpendCenti(
  balanceCenti: number,
  committedCenti: number | undefined,
  floorCenti: number | undefined,
): number | undefined {
  return committedCenti === undefined || floorCenti === undefined
    ? undefined
    : Math.max(0, balanceCenti - committedCenti - floorCenti);
}
