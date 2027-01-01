/**
 * @format
 *
 * The station's length limits, counted on the text as it is sent: the encoder
 * puts it in Unicode normal form C first.
 */
import {searchFits, trimmedFitsBytes} from '../src/text/stationLimits';

test('a letter the encoder splits in two is counted as two', () => {
  // U+095C is three bytes as typed and six as sent.
  expect(trimmedFitsBytes('\u095C'.repeat(682), 4096)).toBe(true);
  expect(trimmedFitsBytes('\u095C'.repeat(683), 4096)).toBe(false);
  expect(searchFits('\u095C'.repeat(43))).toBe(false);
});

test('a letter the encoder joins into one is counted as one', () => {
  // A decomposed é is three bytes as typed and two as sent.
  expect(trimmedFitsBytes('e\u0301'.repeat(2048), 4096)).toBe(true);
  expect(trimmedFitsBytes('e\u0301'.repeat(2049), 4096)).toBe(false);
});
