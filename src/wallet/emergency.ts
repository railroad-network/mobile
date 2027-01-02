/**
 * Building and signing emergency records on-device (ADR-0023, ADR-0056): a
 * declaration, a request to end an emergency, and a signature for either.
 */
import {bytes, canonicalBytes, int, map, text, type CborValue} from '../crypto/cbor';
import {hashHex} from '../crypto/hash';
import {hexToBytes} from '../crypto/hex';
import type {Wallet} from './Wallet';

export interface DeclarationDraft {
  communityId: string;
  reason: string;
  scope: string;
  durationSecs: number;
}

export interface SignedRecord {
  payloadBytes: Uint8Array;
  signature: Uint8Array;
}

export interface SignedNamedRecord extends SignedRecord {
  /** The content address the station gives it, hex. */
  id: string;
}

async function sign(wallet: Wallet, value: CborValue): Promise<SignedRecord> {
  const payloadBytes = canonicalBytes(value);
  const signature = await wallet.sign(payloadBytes);
  return {payloadBytes, signature: signature.toBytes()};
}

const own = (wallet: Wallet) => bytes(wallet.publicKey().toBytes());

export async function createSignedDeclaration(
  wallet: Wallet,
  draft: DeclarationDraft,
  createdAt: number,
): Promise<SignedNamedRecord> {
  const signed = await sign(
    wallet,
    map([
      ['kind', text('rrn.gov.emergency_declaration')],
      ['community_id', text(draft.communityId)],
      ['author', own(wallet)],
      ['reason', text(draft.reason.trim())],
      ['scope', text(draft.scope.trim())],
      ['duration_secs', int(draft.durationSecs)],
      // Advisory only: the station counts renewals from its own log.
      ['stated_renewal_index', int(0)],
      ['created_at', int(createdAt)],
    ]),
  );
  return {...signed, id: hashHex(signed.payloadBytes)};
}

/** A signature for the declaration or the request to end under `targetId`. */
export function createSignedEmergencyCosign(
  wallet: Wallet,
  targetId: string,
): Promise<SignedRecord> {
  return sign(
    wallet,
    map([
      ['kind', text('rrn.gov.emergency_cosign')],
      ['declaration_hash', bytes(hexToBytes(targetId))],
      ['signer', own(wallet)],
    ]),
  );
}

export async function createSignedEnding(
  wallet: Wallet,
  declarationId: string,
): Promise<SignedNamedRecord> {
  const signed = await sign(
    wallet,
    map([
      ['kind', text('rrn.gov.emergency_lapse')],
      ['declaration_hash', bytes(hexToBytes(declarationId))],
      ['author', own(wallet)],
    ]),
  );
  return {...signed, id: hashHex(signed.payloadBytes)};
}
