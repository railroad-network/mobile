/**
 * The station's limits on what a member types, counted as it counts them: the
 * UTF-8 bytes of what is sent and, for a search, the words its index finds. The
 * encoder puts all text in Unicode normal form C before sending it.
 */
import {utf8ToBytes} from '../crypto/utf8';

export const MAX_INQUIRY_MESSAGE_BYTES = 4 * 1024;
export const MAX_DISPUTE_TEXT_BYTES = 2048;
export const MAX_PROPOSAL_TITLE_BYTES = 200;
export const MAX_PROPOSAL_BODY_BYTES = 16 * 1024;
export const MAX_PROPOSAL_SCOPE_BYTES = 200;
export const MAX_EMERGENCY_REASON_BYTES = 1024;
export const MAX_EMERGENCY_SCOPE_BYTES = 200;

const MAX_SEARCH_BYTES = 256;
const MAX_SEARCH_WORDS = 32;
/** The index drops a word this long or longer before it counts. */
const DROPPED_WORD_BYTES = 40;

const byteLength = (text: string) => utf8ToBytes(text.normalize('NFC')).length;

export function trimmedFitsBytes(text: string, max: number): boolean {
  return byteLength(text.trim()) <= max;
}

export function searchFits(text: string): boolean {
  const words = (text.normalize('NFC').match(/[\p{Alphabetic}\p{N}]+/gu) ?? []).filter(
    word => byteLength(word) < DROPPED_WORD_BYTES,
  );
  return trimmedFitsBytes(text, MAX_SEARCH_BYTES) && words.length <= MAX_SEARCH_WORDS;
}
