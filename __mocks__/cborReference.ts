/**
 * The canonical (dCBOR) encoding of the tagged tree `src/crypto/cbor.ts` builds,
 * for tests, where the Rust encoder is not loaded. It covers what a proposal
 * uses: maps, text (in normal form C), integers and byte strings.
 */
import type {CborValue} from '../src/crypto/cbor';
import {utf8ToBytes} from '../src/crypto/utf8';

function head(major: number, value: number): number[] {
  const first = major * 32;
  if (value < 24) {
    return [first + value];
  }
  const width = [1, 2, 4, 8].find(bytes => value < 256 ** bytes)!;
  const out = [first + 24 + Math.log2(width)];
  for (let i = width - 1; i >= 0; i--) {
    out.push(Math.floor(value / 256 ** i) % 256);
  }
  return out;
}

function textBytes(value: string): number[] {
  const utf8 = Array.from(utf8ToBytes(value.normalize('NFC')));
  return [...head(3, utf8.length), ...utf8];
}

function compare(a: number[], b: number[]): number {
  const at = a.findIndex((byte, i) => byte !== b[i]);
  return at === -1 ? a.length - b.length : a[at] - b[at];
}

function encode(value: CborValue): number[] {
  if ('text' in value) {
    return textBytes(value.text);
  }
  if ('int' in value) {
    return head(0, Number(value.int));
  }
  if ('bytes' in value) {
    const raw = value.bytes.match(/../g)?.map(pair => parseInt(pair, 16)) ?? [];
    return [...head(2, raw.length), ...raw];
  }
  if ('map' in value) {
    const entries = value.map
      .map(([key, item]) => [textBytes(key), encode(item)] as const)
      .sort(([a], [b]) => compare(a, b));
    return [...head(5, entries.length), ...entries.flatMap(([key, item]) => [...key, ...item])];
  }
  throw new Error('the test encoder does not cover this value');
}

export const referenceCanonicalBytes = (json: string): Uint8Array =>
  Uint8Array.from(encode(JSON.parse(json)));
