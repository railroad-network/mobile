/**
 * @format
 *
 * What the phone makes of the station's signed dispute statements, over the
 * station's fixture. Rust does the checks; here the app has to hand it the
 * bytes in the right order, refuse an author who is not a party to the
 * payment, and show nothing for a statement that fails.
 */
import {registerRrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import {openDisputeStatements} from '../src/wallet/verifiedRecord';
import fixture from './fixtures/cross_platform_dispute_statements.json';

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

registerRrnCryptoFfi({
  disputeStatementOpen: (
    body: Uint8Array,
    signer: Uint8Array,
    signature: Uint8Array,
    txId: Uint8Array,
  ) => {
    const vector = fixture.vectors.find(
      v =>
        v.body_hex === bytesToHex(body) &&
        v.signer_hex === bytesToHex(signer) &&
        v.signature_hex === bytesToHex(signature) &&
        v.tx_id_hex === bytesToHex(txId),
    );
    if (vector?.opened == null) {
      throw new Error(vector?.error ?? 'not a fixture call');
    }
    return {
      author: vector.opened.author,
      text: vector.opened.text,
      signedAt: Number(vector.opened.signed_at),
    };
  },
} as any);

const dispute = fixture.vectors.find(v => v.name === 'dispute')!;
const response = fixture.vectors.find(v => v.name === 'response')!;
const parties = {sender: dispute.opened!.author, receiver: response.opened!.author};

const open = (vector: (typeof fixture.vectors)[number], of = parties) =>
  openDisputeStatements([vector], vector.tx_id_hex, of)[0];

test('each side’s statement opens as its author wrote it', () => {
  expect(open(dispute)).toEqual({
    author: parties.sender,
    statement: 'the crate never arrived',
    signedAt: 1000,
  });
  expect(open(response)).toEqual({
    author: parties.receiver,
    statement: 'I left it on the porch, café side 🚂',
    signedAt: 2000,
  });
});

test('a statement the core refuses opens as nothing', () => {
  const refused = fixture.vectors.filter(v => v.error !== null);
  expect(refused.map(v => v.error)).toEqual([
    'BadSignature',
    'OtherPayment',
    'SignerNotAuthor',
    'Malformed',
  ]);
  for (const vector of refused) {
    expect(open(vector)).toBeUndefined();
  }
});

test('an author who is not a party to the payment is refused', () => {
  expect(open(dispute, {sender: parties.receiver, receiver: 'rrn1elsewhere'})).toBeUndefined();
});

test('a statement that is not hex opens as nothing', () => {
  expect(open({...dispute, signature_hex: 'zz'})).toBeUndefined();
});
