/**
 * @format
 *
 * Cross-platform equivocation jury vectors (ADR-0025), driven by the station's
 * committed fixture (`rrn-dispute/tests/fixtures/cross_platform_equivocation_jury.json`,
 * copied byte-for-byte).
 *
 * The fixture carries each record's fields, canonical bytes and signature, but
 * no payload tree. So the fake FFI's `canonicalBytes` returns the station's
 * `canonical_hex` only when the tree the builder ships deep-equals the tree
 * written out below from the station's `From<EquivocationBallot> for CBOR` and
 * `From<EquivocationReseat> for CBOR`. The wallet's `sign` is a lookup from
 * those bytes to the recorded signature.
 */
import {
  registerRrnCryptoFfi,
  type PublicKey,
  type RrnCryptoFfi,
  type Signature,
} from '../src/crypto/ffi';
import type {CborValue} from '../src/crypto/cbor';
import {
  createSignedEquivocationBallot,
  createSignedEquivocationReseat,
} from '../src/wallet/dispute';
import type {Wallet} from '../src/wallet/Wallet';
import fixtureData from './fixtures/cross_platform_equivocation_jury.json';

const {ballot, reseat} = fixtureData;

const hexToBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/.{2}/g)!.map(b => parseInt(b, 16)));
const bytesToHex = (b: Uint8Array): string =>
  Array.from(b)
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');

/** The station's field set for each record, as the tagged-value model. */
const STATION_TREES: [CborValue, string][] = [
  [
    {
      map: [
        ['kind', {text: 'rrn.dispute.equivocation_ballot'}],
        ['equivocation_id', {bytes: ballot.equivocation_id}],
        ['juror', {bytes: ballot.juror_pubkey}],
        ['round', {int: String(ballot.round)}],
        ['decision', {text: ballot.decision}],
        ['cast_at', {int: ballot.cast_at}],
      ],
    },
    ballot.canonical_hex,
  ],
  [
    {
      map: [
        ['kind', {text: 'rrn.dispute.equivocation_reseat'}],
        ['equivocation_id', {bytes: reseat.equivocation_id}],
        ['requester', {bytes: reseat.requester_pubkey}],
        ['round', {int: String(reseat.round)}],
        ['requested_at', {int: reseat.requested_at}],
      ],
    },
    reseat.canonical_hex,
  ],
];

/** A map's entries in key order, as JSON: dCBOR sorts map keys, so the
 * order a builder lists them in is not part of the record. */
function normalized(tree: CborValue): string {
  if (!('map' in tree)) {
    throw new Error('expected a map');
  }
  return JSON.stringify([...tree.map].sort(([a], [b]) => (a < b ? -1 : 1)));
}

const unused = (): never => {
  throw new Error('not exercised by equivocation jury tests');
};

const fakeFfi: RrnCryptoFfi = {
  Keypair: {generate: unused},
  PublicKey: {fromBytes: unused, fromAddress: unused},
  Signature: {fromBytes: unused},
  Hash: {of: unused},
  isValidAddress: unused,
  canonicalBytes: (json: string): Uint8Array => {
    const shipped = normalized(JSON.parse(json) as CborValue);
    const match = STATION_TREES.find(([tree]) => normalized(tree) === shipped);
    if (match === undefined) {
      throw new Error(`no station record has this tree: ${json}`);
    }
    return hexToBytes(match[1]);
  },
  WalletContents: {createNew: unused},
  EncryptedWallet: {encrypt: unused, fromBytes: unused},
  RecoveryPackage: {create: unused},
  parseShardPayload: unused,
  parseRecoveryRequest: unused,
  maxRecoveryResponses: unused,
  RecoverySession: {create: unused},
  respondToRecovery: unused,
  disputeStatementOpen: unused,
  charterAmendmentOpen: unused,
  signedRecordOpen: unused,
  pairingNonce: unused,
  pairingCommitment: unused,
  pairingStartSignedBytes: unused,
  pairingOfferSignedBytes: unused,
  pairingFinishSignedBytes: unused,
  pairingCode: unused,
};

const SIGNATURES = new Map([
  [ballot.canonical_hex, ballot.signature_hex],
  [reseat.canonical_hex, reseat.signature_hex],
]);

function fixtureWallet(pubkeyHex: string): Wallet {
  return {
    address: `rrn1${pubkeyHex.slice(0, 12)}`,
    publicKey: () => ({toBytes: () => hexToBytes(pubkeyHex)}) as unknown as PublicKey,
    sign: async (msg: Uint8Array): Promise<Signature> => {
      const sig = SIGNATURES.get(bytesToHex(msg));
      if (sig === undefined) {
        throw new Error('no recorded signature for these bytes');
      }
      return {toBytes: () => hexToBytes(sig)};
    },
  } as unknown as Wallet;
}

beforeAll(() => registerRrnCryptoFfi(fakeFfi));

test("ballot and re-seat match the station's bytes and signatures", async () => {
  const b = await createSignedEquivocationBallot(
    fixtureWallet(ballot.juror_pubkey),
    ballot.equivocation_id,
    ballot.round,
    'overturn',
    Number(ballot.cast_at),
  );
  expect(bytesToHex(b.payloadBytes)).toBe(ballot.canonical_hex);
  expect(bytesToHex(b.signature)).toBe(ballot.signature_hex);

  const r = await createSignedEquivocationReseat(
    fixtureWallet(reseat.requester_pubkey),
    reseat.equivocation_id,
    reseat.round,
    Number(reseat.requested_at),
  );
  expect(bytesToHex(r.payloadBytes)).toBe(reseat.canonical_hex);
  expect(bytesToHex(r.signature)).toBe(reseat.signature_hex);
});

test('a confirm ballot is a different record from the overturn the station signed', async () => {
  await expect(
    createSignedEquivocationBallot(
      fixtureWallet(ballot.juror_pubkey),
      ballot.equivocation_id,
      ballot.round,
      'confirm',
      Number(ballot.cast_at),
    ),
  ).rejects.toThrow('no station record has this tree');
});
