import {
  getRrnCryptoFfi,
  RecordOpenError,
  type RecordErrorName,
  type VerifiedDeclarationFields,
  type VerifiedDisputeStatement,
  type VerifiedEndingFields,
  type VerifiedEquivocationFields,
  type VerifiedGovernanceFields,
  type VerifiedRecord,
  type VerifiedTransactionFields,
} from '../crypto/ffi';
import {hexToBytes} from '../crypto/hex';
import type {
  EquivocationBasis,
  SignedStatement,
  StationProposalKind,
  StationSignedRecord,
} from '../network/StationClient';

declare const verified: unique symbol;

export type VerifiedProposal = VerifiedTransactionFields & {
  readonly [verified]: 'transaction-proposal';
};

export type VerifiedGovProposal = Omit<VerifiedGovernanceFields, 'kind'> & {
  readonly kind: StationProposalKind;
  readonly [verified]: 'governance-proposal';
};

export type VerifiedDeclaration = VerifiedDeclarationFields & {
  readonly [verified]: 'emergency-declaration';
};

export type VerifiedEnding = VerifiedEndingFields & {
  readonly [verified]: 'emergency-ending';
};

/**
 * A station-signed equivocation record the core opened: its signer is the
 * paired station and every evidence item is signed by `subject`. A
 * `cert_overspend` record does not prove the certificate's cap was crossed;
 * only the certificate, which the phone is not given, carries the cap.
 */
export type VerifiedEquivocation = Omit<VerifiedEquivocationFields, 'basis'> & {
  readonly basis: EquivocationBasis;
  readonly [verified]: 'equivocation-record';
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

const EQUIVOCATION_BASES: readonly EquivocationBasis[] = [
  'cert_overspend',
  'cert_return',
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

export function openEmergencyDeclaration(
  fetched: StationSignedRecord,
  idHex: string,
  stationKey: Uint8Array,
): VerifiedDeclaration {
  const record = open(fetched, idHex, stationKey);
  if (record.tag !== 'EmergencyDeclaration') {
    throw new RecordUnverifiedError('wrong-variant');
  }
  return record.inner as VerifiedDeclaration;
}

export function openEmergencyEnding(
  fetched: StationSignedRecord,
  idHex: string,
  stationKey: Uint8Array,
): VerifiedEnding {
  const record = open(fetched, idHex, stationKey);
  if (record.tag !== 'EmergencyLapse') {
    throw new RecordUnverifiedError('wrong-variant');
  }
  return record.inner as VerifiedEnding;
}

/**
 * Opens the equivocation record `caseIdHex` the station served, checking it
 * was signed by `stationKey`, the paired station. A basis the app does not
 * know is refused, never shown under a fallback label.
 */
export function openEquivocationRecord(
  fetched: StationSignedRecord,
  caseIdHex: string,
  stationKey: Uint8Array,
): VerifiedEquivocation {
  const record = open(fetched, caseIdHex, stationKey);
  if (record.tag !== 'EquivocationRecord') {
    throw new RecordUnverifiedError('wrong-variant');
  }
  if (!EQUIVOCATION_BASES.includes(record.inner.basis as EquivocationBasis)) {
    throw new RecordUnverifiedError('Malformed');
  }
  return record.inner as VerifiedEquivocation;
}

/**
 * One side's words, checked. The field is `statement`, not the core's `text`,
 * so that the member-text guard sees it wherever it is drawn.
 */
export interface CheckedStatement {
  author: string;
  statement: string;
  signedAt: number;
}

/**
 * Checks each signed statement of the dispute over `txIdHex`, in order. One
 * that the core refuses, or whose author is not a party to the payment the
 * phone opened, is `undefined`: none of its words may be shown as theirs.
 */
export function openDisputeStatements(
  statements: readonly SignedStatement[],
  txIdHex: string,
  parties: {sender: string; receiver: string},
): (CheckedStatement | undefined)[] {
  return statements.map(served => {
    let opened: VerifiedDisputeStatement;
    try {
      opened = getRrnCryptoFfi().disputeStatementOpen(
        hexToBytes(served.body_hex),
        hexToBytes(served.signer_hex),
        hexToBytes(served.signature_hex),
        hexToBytes(txIdHex),
      );
    } catch {
      return undefined;
    }
    const {author, text, signedAt} = opened;
    return author === parties.sender || author === parties.receiver
      ? {author, statement: text, signedAt}
      : undefined;
  });
}

/** The clock difference the station allows before it calls a payment expired. */
export const STATION_CLOCK_SKEW_SECS = 300;

export function confirmRefusal(
  v: VerifiedProposal,
  ownAddress: string,
  now: number,
): 'not-addressed-to-you' | 'expired' | undefined {
  if (v.receiver !== ownAddress) {
    return 'not-addressed-to-you';
  }
  // A certificate-backed payment lives by its certificate's window and a delivery
  // grace (ADR-0040 §6), neither of which is in the signed proposal.
  if (v.certId === undefined && now > v.expiresAt + STATION_CLOCK_SKEW_SECS) {
    return 'expired';
  }
  return undefined;
}
