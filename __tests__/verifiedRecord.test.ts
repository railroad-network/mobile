import {
  RecordOpenError,
  registerRrnCryptoFfi,
  type RrnCryptoFfi,
  type VerifiedRecord,
} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import type {StationSignedRecord} from '../src/network/StationClient';
import {
  confirmRefusal,
  openEquivocationRecord,
  openGovernanceProposal as openGovernanceProposalAt,
  openTransactionProposal as openTransactionProposalAt,
  RecordUnverifiedError,
  type RecordUnverifiedReason,
} from '../src/wallet/verifiedRecord';
import fixtureData from './fixtures/cross_platform_signed_payload.json';

interface ProposalVector {
  sender_pubkey: string;
  receiver_pubkey: string;
  amount_centi: string;
  memo: string | null;
  listing_id?: string;
  nonce: string;
  proposed_at: string;
  expires_at: string;
  canonical_hex: string;
  signature_hex: string;
}

const vectors = (fixtureData as {vectors: ProposalVector[]}).vectors;

const BLAKE3_OF_CANONICAL = new Map<ProposalVector, string>([
  [vectors[1], 'e86a19c551ef50ba537dffebe077ad68a0d010dac9699c14e1a0e8e41057dea2'],
  [vectors[2], '33ac8dad7f97b351c6d5ef29404665155f9a240c504eb857b0776cc2a87f53c4'],
  [vectors[3], 'c5f372c92f482f50f269e9bb8034cf544072aad8695f93f720d144163a03557d'],
]);
const [PAYMENT, REQUEST, LISTING] = [...BLAKE3_OF_CANONICAL.keys()];

const addressOf = (pubkeyHex: string): string => `rrn1${pubkeyHex.slice(0, 12)}`;

const STATION_KEY = new Uint8Array(32).fill(0x55);
let seenStationKey: Uint8Array | undefined;

const openTransactionProposal = (fetched: StationSignedRecord, idHex: string) =>
  openTransactionProposalAt(fetched, idHex, STATION_KEY);
const openGovernanceProposal = (fetched: StationSignedRecord, idHex: string) =>
  openGovernanceProposalAt(fetched, idHex, STATION_KEY);

const GOV_BODY = 'a0';
const GOV_ID = '99'.repeat(32);
const GOV_SIGNER = '77'.repeat(32);
const GOV_SIGNATURE = '66'.repeat(64);
let govKind = 'statute';

const EQUIV_ID = '44'.repeat(32);
const EQUIV_BODY = 'a2';
let equivBasis = 'outbox_fork';

function fakeOpen(
  kind: string,
  body: Uint8Array,
  signer: Uint8Array,
  signature: Uint8Array,
  expectedId: Uint8Array,
  stationKey: Uint8Array,
): VerifiedRecord {
  seenStationKey = stationKey;
  const bodyHex = bytesToHex(body);
  const idHex = bytesToHex(expectedId);
  if (kind === 'rrn.credit.equivocation' && bodyHex === EQUIV_BODY && idHex === EQUIV_ID) {
    if (bytesToHex(signer) !== bytesToHex(stationKey)) {
      throw new RecordOpenError('SignerNotStation');
    }
    return {
      tag: 'EquivocationRecord',
      inner: {
        id: EQUIV_ID,
        subject: addressOf(GOV_SIGNER),
        basis: equivBasis,
        certId: undefined,
        position: 4,
        recordedAt: 1_000,
        evidence: [],
      },
    };
  }
  if (kind === 'rrn.gov.proposal' && bodyHex === GOV_BODY && idHex === GOV_ID) {
    return {
      tag: 'GovernanceProposal',
      inner: {
        id: GOV_ID,
        author: addressOf(GOV_SIGNER),
        title: 'Quiet hours',
        body: 'No generators after ten.',
        kind: govKind,
        scope: undefined,
        emergencyExpiresAt: undefined,
        createdAt: 1_000,
      },
    };
  }
  if (kind !== 'rrn.tx.proposal') {
    throw new RecordOpenError('UnknownKind');
  }
  const v = vectors.find(x => x.canonical_hex === bodyHex);
  if (v === undefined) {
    throw new RecordOpenError('Malformed');
  }
  const id = BLAKE3_OF_CANONICAL.get(v);
  if (id !== idHex) {
    throw new RecordOpenError('IdMismatch');
  }
  if (bytesToHex(signature) !== v.signature_hex) {
    throw new RecordOpenError('BadSignature');
  }
  if (bytesToHex(signer) !== v.sender_pubkey) {
    throw new RecordOpenError('SignerNotSender');
  }
  return {
    tag: 'TransactionProposal',
    inner: {
      id,
      sender: addressOf(v.sender_pubkey),
      receiver: addressOf(v.receiver_pubkey),
      amountCenti: Number(v.amount_centi),
      memo: v.memo ?? undefined,
      listingId: v.listing_id,
      certId: undefined,
      effectiveTier: 1,
      nonce: Number(v.nonce),
      proposedAt: Number(v.proposed_at),
      expiresAt: Number(v.expires_at),
    },
  };
}

const unused = () => {
  throw new Error('not used in this test');
};

registerRrnCryptoFfi({
  Keypair: {generate: unused},
  PublicKey: {fromBytes: unused, fromAddress: unused},
  Signature: {fromBytes: unused},
  Hash: {of: unused},
  isValidAddress: unused,
  canonicalBytes: unused,
  WalletContents: {createNew: unused},
  EncryptedWallet: {encrypt: unused, fromBytes: unused},
  RecoveryPackage: {create: unused},
  parseShardPayload: unused,
  parseRecoveryRequest: unused,
  maxRecoveryResponses: unused,
  RecoverySession: {create: unused},
  respondToRecovery: unused,
  disputeStatementOpen: () => {
    throw new Error('unused');
  },
  signedRecordOpen: fakeOpen,
  pairingNonce: unused,
  pairingCommitment: unused,
  pairingStartSignedBytes: unused,
  pairingOfferSignedBytes: unused,
  pairingFinishSignedBytes: unused,
  pairingCode: unused,
} satisfies RrnCryptoFfi);

function served(v: ProposalVector, overrides: Partial<StationSignedRecord> = {}) {
  return {
    kind: 'rrn.tx.proposal',
    body_hex: v.canonical_hex,
    signer_hex: v.sender_pubkey,
    signature_hex: v.signature_hex,
    seq: 7,
    ...overrides,
  };
}

function reasonOf(open: () => unknown): RecordUnverifiedReason | undefined {
  try {
    open();
  } catch (e) {
    if (e instanceof RecordUnverifiedError) {
      return e.reason;
    }
    throw e;
  }
  return undefined;
}

test('a served proposal opens to the fields its sender signed', () => {
  const v = openTransactionProposal(served(REQUEST), BLAKE3_OF_CANONICAL.get(REQUEST)!);
  expect(v).toMatchObject({
    id: BLAKE3_OF_CANONICAL.get(REQUEST),
    sender: addressOf(REQUEST.sender_pubkey),
    receiver: addressOf(REQUEST.receiver_pubkey),
    amountCenti: -1500,
    memo: 'caffè e brioche ☕ 2',
    expiresAt: 1_700_086_402,
  });
  expect(openTransactionProposal(served(LISTING), BLAKE3_OF_CANONICAL.get(LISTING)!).listingId).toBe(
    LISTING.listing_id,
  );
});

test('the paired station key reaches the core', () => {
  seenStationKey = undefined;
  openTransactionProposal(served(PAYMENT), BLAKE3_OF_CANONICAL.get(PAYMENT)!);
  expect(seenStationKey).toEqual(STATION_KEY);
});

test('each refusal of the core becomes its reason', () => {
  const id = BLAKE3_OF_CANONICAL.get(PAYMENT)!;
  const cases: [RecordUnverifiedReason, () => unknown][] = [
    [
      'UnknownKind',
      () => openTransactionProposal(served(PAYMENT, {kind: 'rrn.tx.confirmation'}), id),
    ],
    ['IdMismatch', () => openTransactionProposal(served(PAYMENT), BLAKE3_OF_CANONICAL.get(REQUEST)!)],
    ['Malformed', () => openTransactionProposal(served(PAYMENT, {body_hex: 'a1'}), id)],
    [
      'BadSignature',
      () => openTransactionProposal(served(PAYMENT, {signature_hex: REQUEST.signature_hex}), id),
    ],
    [
      'SignerNotSender',
      () => openTransactionProposal(served(PAYMENT, {signer_hex: REQUEST.sender_pubkey}), id),
    ],
  ];
  for (const [reason, open] of cases) {
    expect([reason, reasonOf(open)]).toEqual([reason, reason]);
  }
});

test('bytes that are not hex are malformed', () => {
  const id = BLAKE3_OF_CANONICAL.get(PAYMENT)!;
  expect(reasonOf(() => openTransactionProposal(served(PAYMENT, {signer_hex: 'zz'}), id))).toBe(
    'Malformed',
  );
  expect(reasonOf(() => openTransactionProposal(served(PAYMENT), 'not hex'))).toBe('Malformed');
});

test('a record of the other variant is refused', () => {
  const gov = {
    kind: 'rrn.gov.proposal',
    body_hex: GOV_BODY,
    signer_hex: GOV_SIGNER,
    signature_hex: GOV_SIGNATURE,
    seq: 9,
  };
  expect(reasonOf(() => openTransactionProposal(gov, GOV_ID))).toBe('wrong-variant');
  expect(reasonOf(() => openGovernanceProposal(served(PAYMENT), BLAKE3_OF_CANONICAL.get(PAYMENT)!))).toBe(
    'wrong-variant',
  );
});

test('a governance proposal opens with a known kind, and an unknown kind is malformed', () => {
  const gov = {
    kind: 'rrn.gov.proposal',
    body_hex: GOV_BODY,
    signer_hex: GOV_SIGNER,
    signature_hex: GOV_SIGNATURE,
    seq: 9,
  };
  govKind = 'charter_amendment';
  expect(openGovernanceProposal(gov, GOV_ID)).toMatchObject({
    id: GOV_ID,
    title: 'Quiet hours',
    kind: 'charter_amendment',
  });
  govKind = 'something_new';
  expect(reasonOf(() => openGovernanceProposal(gov, GOV_ID))).toBe('Malformed');
  govKind = 'statute';
});

test('a confirmation is refused when the proposal is not addressed to you or has expired', () => {
  const v = openTransactionProposal(served(PAYMENT), BLAKE3_OF_CANONICAL.get(PAYMENT)!);
  const receiver = addressOf(PAYMENT.receiver_pubkey);
  expect(confirmRefusal(v, receiver, v.expiresAt)).toBeUndefined();
  expect(confirmRefusal(v, addressOf(PAYMENT.sender_pubkey), v.expiresAt)).toBe(
    'not-addressed-to-you',
  );
  // The station allows five minutes of clock difference.
  expect(confirmRefusal(v, receiver, v.expiresAt + 300)).toBeUndefined();
  expect(confirmRefusal(v, receiver, v.expiresAt + 301)).toBe('expired');
});

test('a certificate-backed payment past its own expiry is the station’s to decide', () => {
  const v = openTransactionProposal(served(PAYMENT), BLAKE3_OF_CANONICAL.get(PAYMENT)!);
  const receiver = addressOf(PAYMENT.receiver_pubkey);
  const backed = {...v, certId: 'cc'.repeat(32)};
  expect(confirmRefusal(backed, receiver, v.expiresAt + 7 * 24 * 3600)).toBeUndefined();
  expect(confirmRefusal(backed, addressOf(PAYMENT.sender_pubkey), v.expiresAt)).toBe(
    'not-addressed-to-you',
  );
});

describe('an equivocation record', () => {
  const servedCase = (signerHex: string): StationSignedRecord => ({
    kind: 'rrn.credit.equivocation',
    body_hex: EQUIV_BODY,
    signer_hex: signerHex,
    signature_hex: GOV_SIGNATURE,
    seq: 11,
  });
  const stationHex = bytesToHex(STATION_KEY);

  afterEach(() => {
    equivBasis = 'outbox_fork';
  });

  test('opens when the paired station signed it', () => {
    expect(openEquivocationRecord(servedCase(stationHex), EQUIV_ID, STATION_KEY)).toMatchObject({
      id: EQUIV_ID,
      subject: addressOf(GOV_SIGNER),
      basis: 'outbox_fork',
      position: 4,
    });
  });

  test('signed by another key is refused', () => {
    expect(reasonOf(() => openEquivocationRecord(servedCase(GOV_SIGNER), EQUIV_ID, STATION_KEY))).toBe(
      'SignerNotStation',
    );
  });

  test('of an unknown basis is refused, not shown under a fallback label', () => {
    equivBasis = 'double_vote';
    expect(reasonOf(() => openEquivocationRecord(servedCase(stationHex), EQUIV_ID, STATION_KEY))).toBe(
      'Malformed',
    );
  });

  test('of the retired outbox basis is refused', () => {
    equivBasis = 'outbox_fork';
    expect(reasonOf(() => openEquivocationRecord(servedCase(stationHex), EQUIV_ID, STATION_KEY))).toBe(
      'Malformed',
    );
  });

  test('another variant served under the case id is refused', () => {
    const gov = {
      kind: 'rrn.gov.proposal',
      body_hex: GOV_BODY,
      signer_hex: GOV_SIGNER,
      signature_hex: GOV_SIGNATURE,
      seq: 9,
    };
    expect(reasonOf(() => openEquivocationRecord(gov, GOV_ID, STATION_KEY))).toBe('wrong-variant');
  });
});
