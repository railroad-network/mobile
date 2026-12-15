import {
  getRrnCryptoFfi,
  RecordOpenError,
  type RecordErrorName,
  type VerifiedGovernanceFields,
  type VerifiedRecord,
  type VerifiedTransactionFields,
} from '../crypto/ffi';
import {hexToBytes} from '../crypto/hex';
import type {StationProposalKind, StationSignedRecord} from '../network/StationClient';

declare const verified: unique symbol;

export type VerifiedProposal = VerifiedTransactionFields & {
  readonly [verified]: 'transaction-proposal';
};

export type VerifiedGovProposal = Omit<VerifiedGovernanceFields, 'kind'> & {
  readonly kind: StationProposalKind;
  readonly [verified]: 'governance-proposal';
};

export type RecordUnverifiedReason =
  | RecordErrorName
  | 'wrong-variant'
  | 'not-addressed-to-you'
  | 'expired';

export class RecordUnverifiedError extends Error {
  constructor(readonly reason: RecordUnverifiedReason) {
    super(`the record could not be verified: ${reason}`);
    this.name = 'RecordUnverifiedError';
  }
}

const PROPOSAL_KINDS: readonly StationProposalKind[] = [
  'statute',
  'administrative_rule',
  'charter_amendment',
  'emergency',
];

function decodeHex(hex: string): Uint8Array {
  try {
    return hexToBytes(hex);
  } catch {
    throw new RecordUnverifiedError('Malformed');
  }
}

function open(
  fetched: StationSignedRecord,
  idHex: string,
  stationKey: Uint8Array,
): VerifiedRecord {
  try {
    return getRrnCryptoFfi().signedRecordOpen(
      fetched.kind,
      decodeHex(fetched.body_hex),
      decodeHex(fetched.signer_hex),
      decodeHex(fetched.signature_hex),
      decodeHex(idHex),
      stationKey,
    );
  } catch (e) {
    if (e instanceof RecordOpenError) {
      throw new RecordUnverifiedError(e.reason);
    }
    throw e;
  }
}

export function openTransactionProposal(
  fetched: StationSignedRecord,
  idHex: string,
  stationKey: Uint8Array,
): VerifiedProposal {
  const record = open(fetched, idHex, stationKey);
  if (record.tag !== 'TransactionProposal') {
    throw new RecordUnverifiedError('wrong-variant');
  }
  return record.inner as VerifiedProposal;
}

export function openGovernanceProposal(
  fetched: StationSignedRecord,
  idHex: string,
  stationKey: Uint8Array,
): VerifiedGovProposal {
  const record = open(fetched, idHex, stationKey);
  if (record.tag !== 'GovernanceProposal') {
    throw new RecordUnverifiedError('wrong-variant');
  }
  if (!PROPOSAL_KINDS.includes(record.inner.kind as StationProposalKind)) {
    throw new RecordUnverifiedError('Malformed');
  }
  return record.inner as VerifiedGovProposal;
}

export function confirmRefusal(
  v: VerifiedProposal,
  ownAddress: string,
  now: number,
): 'not-addressed-to-you' | 'expired' | undefined {
  if (v.receiver !== ownAddress) {
    return 'not-addressed-to-you';
  }
  if (now > v.expiresAt) {
    return 'expired';
  }
  return undefined;
}
