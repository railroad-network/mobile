/**
 * @format
 *
 * `cbor_fixtures.json` is the station's: its declaration, the co-signature of it
 * and the request to end it.
 */
import {referenceCanonicalBytes} from '../__mocks__/cborReference';
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import {
  createSignedDeclaration,
  createSignedEmergencyCosign,
  createSignedEnding,
} from '../src/wallet/emergency';
import type {Wallet} from '../src/wallet/Wallet';
import fixture from './fixtures/cbor_fixtures.json';

const record = (kind: string) => fixture.find(f => f.kind === kind)!.hex;
const bytesUnder = (hex: string, key: string) => {
  const encodedKey = bytesToHex(referenceCanonicalBytes(JSON.stringify({text: key})));
  return hex.split(`${encodedKey}5820`)[1].slice(0, 64);
};
const DECLARATION = record('rrn.gov.emergency_declaration');
const DECLARATION_ID = bytesUnder(record('rrn.gov.emergency_cosign'), 'declaration_hash');
const AUTHOR = bytesUnder(DECLARATION, 'author');
const COSIGNER = bytesUnder(record('rrn.gov.emergency_cosign'), 'signer');

beforeAll(() =>
  registerRrnCryptoFfi({
    canonicalBytes: referenceCanonicalBytes,
    Hash: {
      of: (data: Uint8Array) => {
        const known = bytesToHex(data) === DECLARATION ? DECLARATION_ID : 'another';
        return {toHex: () => known};
      },
    },
  } as unknown as RrnCryptoFfi),
);

const wallet = (key: string) =>
  ({
    publicKey: () => ({toBytes: () => hexToBytes(key)}),
    sign: async () => ({toBytes: () => new Uint8Array(64)}),
  } as unknown as Wallet);

test('a declaration is the station’s bytes, under the station’s id', async () => {
  const signed = await createSignedDeclaration(
    wallet(AUTHOR),
    {
      communityId: 'commons',
      reason: '  storm surge; grid down ',
      scope: 'flood-response',
      durationSecs: 72 * 3600,
    },
    1_700_000_000,
  );

  expect(bytesToHex(signed.payloadBytes)).toBe(DECLARATION);
  expect(signed.id).toBe(DECLARATION_ID);
});

test('a signature for it is the station’s bytes', async () => {
  const signed = await createSignedEmergencyCosign(wallet(COSIGNER), DECLARATION_ID);

  expect(bytesToHex(signed.payloadBytes)).toBe(record('rrn.gov.emergency_cosign'));
});

test('a request to end it is the station’s bytes', async () => {
  const signed = await createSignedEnding(wallet(AUTHOR), DECLARATION_ID);

  expect(bytesToHex(signed.payloadBytes)).toBe(record('rrn.gov.emergency_lapse'));
});
