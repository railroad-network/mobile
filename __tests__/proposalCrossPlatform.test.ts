/**
 * @format
 *
 * `cbor_fixtures.json` is the station's: its first record is a statute, and the
 * co-signature after it carries that proposal's id.
 */
import {referenceCanonicalBytes} from '../__mocks__/cborReference';
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import {createSignedProposal} from '../src/wallet/governance';
import type {Wallet} from '../src/wallet/Wallet';
import fixture from './fixtures/cbor_fixtures.json';

const record = (kind: string) => fixture.find(f => f.kind === kind)!.hex;
const STATUTE = record('rrn.gov.proposal');
/** The 32-byte string under `key` in an encoded record. */
const bytesUnder = (hex: string, key: string) => {
  const encodedKey = bytesToHex(referenceCanonicalBytes(JSON.stringify({text: key})));
  return hex.split(`${encodedKey}5820`)[1].slice(0, 64);
};
const STATUTE_ID = bytesUnder(record('rrn.gov.proposal_cosign'), 'proposal_id');
const AUTHOR = bytesUnder(STATUTE, 'author');
const AT = 1_700_000_000;

/**
 * The same proposal scoped to one area, as the station encodes it: the fixture
 * holds no administrative rule.
 */
const AREA_RULE =
  'a664626f647978194e6f20706f77657220746f6f6c732061667465722039706d2e646b696e647072726e2e676f762e70726f706f73616c657469746c65781b517569657420686f75727320696e2074686520776f726b73686f7066617574686f725820da564e2e1955a47c7f48de983d7572ba6e1362a2835a011f6704fa54f214f8fa6a637265617465645f61741a6553f1006d70726f706f73616c5f6b696e64a264747970657361646d696e6973747261746976655f72756c656573636f706568576f726b73686f70';

/** A measure under an emergency, ending at 1700200000, as the station encodes it. */
const MEASURE =
  'a664626f647978194e6f20706f77657220746f6f6c732061667465722039706d2e646b696e647072726e2e676f762e70726f706f73616c657469746c65781b517569657420686f75727320696e2074686520776f726b73686f7066617574686f725820da564e2e1955a47c7f48de983d7572ba6e1362a2835a011f6704fa54f214f8fa6a637265617465645f61741a6553f1006d70726f706f73616c5f6b696e64a2647479706569656d657267656e63796a657870697265735f61741a6556fe40';

beforeAll(() =>
  registerRrnCryptoFfi({
    canonicalBytes: referenceCanonicalBytes,
    Hash: {
      of: (data: Uint8Array) => {
        const known = bytesToHex(data) === STATUTE ? STATUTE_ID : 'not-the-statute';
        return {toHex: () => known};
      },
    },
  } as unknown as RrnCryptoFfi),
);

const wallet = {
  address: 'rrn1author',
  publicKey: () => ({toBytes: () => hexToBytes(AUTHOR)}),
  sign: async () => ({toBytes: () => new Uint8Array(64)}),
} as unknown as Wallet;

const draft = {title: 'Quiet hours in the workshop', body: 'No power tools after 9pm.'};

test('a statute is the station’s bytes, under the station’s id', async () => {
  const signed = await createSignedProposal(wallet, {...draft, appliesTo: ''}, AT);

  expect(bytesToHex(signed.payloadBytes)).toBe(STATUTE);
  expect(signed.proposalId).toBe(STATUTE_ID);
});

test('spaces around what was typed are not part of the proposal', async () => {
  const signed = await createSignedProposal(
    wallet,
    {title: `  ${draft.title} `, body: `\n${draft.body}\n`, appliesTo: '   '},
    AT,
  );

  expect(bytesToHex(signed.payloadBytes)).toBe(STATUTE);
});

test('"Applies to" makes it an administrative rule', async () => {
  const signed = await createSignedProposal(wallet, {...draft, appliesTo: 'Workshop'}, AT);

  expect(bytesToHex(signed.payloadBytes)).toBe(AREA_RULE);
});

test('with an end it is an emergency measure, whatever "Applies to" holds', async () => {
  const signed = await createSignedProposal(
    wallet,
    {...draft, appliesTo: 'Workshop', endsAt: 1_700_200_000},
    AT,
  );

  expect(bytesToHex(signed.payloadBytes)).toBe(MEASURE);
});
