/**
 * @format
 *
 * During grace the phone knows how many founders and how many established
 * members there are, not how many are both. The number it gives has to hold for
 * every way they could overlap.
 */
import {cosignersNeeded} from '../src/screens/main/governanceDisplay';

const needed = (
  founders: number,
  established: number,
  own: 'founder' | 'other',
  ownEstablished: boolean | undefined,
) =>
  cosignersNeeded({
    charterThreshold: 3,
    founders: Array.from({length: founders}, (_, i) => `f${i}`),
    ownAddress: own === 'founder' ? 'f0' : 'someone',
    ownEstablished,
    inGrace: true,
    established,
  });

test.each([
  ['a founder without standing cannot be one of the established', 2, 2, 'founder', false, '2 or 3 co-signers'],
  ['an established founder is one of them', 2, 2, 'founder', true, '1 or 2 co-signers'],
  ['an established member who is no founder adds a voter', 2, 1, 'other', true, '2 co-signers'],
  ['with their own standing unread, every overlap is possible', 2, 2, 'founder', undefined, '1 to 3 co-signers'],
  ['with none established, the founders are the voters', 3, 0, 'founder', false, '2 co-signers'],
] as const)('%s', (_name, founders, established, own, ownEstablished, phrase) => {
  expect(needed(founders, established, own, ownEstablished)).toBe(phrase);
});
