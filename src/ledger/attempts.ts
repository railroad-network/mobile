/**
 * Payments and confirmations handed to the station whose answer has not come
 * back. The signed bytes are kept so that pressing again presents the same
 * record, which the station admits at most once.
 */
import {StationClientError, type StationClient} from '../network/StationClient';
import {createConfirmation} from '../wallet/confirmation';
import {createSendProposal} from '../wallet/proposal';
import {confirmRefusal, RecordUnverifiedError, type VerifiedProposal} from '../wallet/verifiedRecord';
import type {Wallet} from '../wallet/Wallet';
import {formatCommons, shortAddress} from './format';
import type {Transaction} from './types';
import type {WriteResult} from './useLedger';

/** How long, in seconds, a freshly-sent proposal stays valid before auto-cancel. */
const PROPOSAL_EXPIRY_SECS = 24 * 3600;

/** The station's error code for a record id it has nothing to serve for. */
const INVALID_PARAMS = -32602;

interface SignedBytes {
  payloadBytes: Uint8Array;
  signature: Uint8Array;
}

interface Payment extends SignedBytes {
  requestKey: string;
  row: Transaction;
}

interface Confirmation extends SignedBytes {
  confirmedAt: number;
}

const unansweredByStation = new Map<string, Payment>();
const unansweredByProposal = new Map<string, Confirmation>();

type Answer = {kind: 'held'} | {kind: 'refused'; message: string} | {kind: 'no-answer'};

async function present(
  submit: () => Promise<unknown>,
  holds: () => Promise<boolean>,
): Promise<Answer> {
  try {
    await submit();
    return {kind: 'held'};
  } catch (e) {
    if (!(e instanceof StationClientError && e.kind === 'method-error')) {
      return {kind: 'no-answer'};
    }
    // A record the station already holds is also answered with an error.
    try {
      return (await holds()) ? {kind: 'held'} : {kind: 'refused', message: e.message};
    } catch {
      return {kind: 'no-answer'};
    }
  }
}

async function holdsProposal(client: StationClient, id: string): Promise<boolean> {
  try {
    await client.signedRecord(id);
    return true;
  } catch (e) {
    if (e instanceof StationClientError && e.code === INVALID_PARAMS) {
      return false;
    }
    throw e;
  }
}

async function holdsConfirmation(
  client: StationClient,
  address: string,
  proposalId: string,
): Promise<boolean> {
  const {transactions} = await client.transactions(address);
  const state = transactions.find(t => t.id === proposalId)?.state;
  return state !== undefined && state !== 'pending' && state !== 'cancelled';
}

export interface PaymentRequest {
  receiverAddress: string;
  /** Station convention: positive = this member pays. */
  amountCenti: number;
  memo: string | undefined;
  listingIdHex?: string;
}

export async function payOnce(
  client: StationClient,
  wallet: Wallet,
  {receiverAddress, amountCenti, memo, listingIdHex}: PaymentRequest,
  onHeld: (row: Transaction) => Promise<void>,
): Promise<WriteResult<{id: string; repeat: boolean}>> {
  const key = client.stationAddress;
  const now = Math.floor(Date.now() / 1000);
  const requestKey = JSON.stringify([receiverAddress, amountCenti, memo?.trim() ?? '', listingIdHex]);
  let payment = unansweredByStation.get(key);
  const repeat = payment?.requestKey === requestKey && now < (payment.row.expiresAt ?? 0);

  if (payment !== undefined && !repeat) {
    let held: boolean;
    try {
      held = await holdsProposal(client, payment.row.id);
    } catch {
      return {
        ok: false,
        error: 'earlier-no-answer',
        message:
          'Your earlier payment may still go through. Your station didn’t answer about it, so this one was not sent.',
      };
    }
    unansweredByStation.delete(key);
    if (held) {
      await onHeld(payment.row);
      const {amountCenti: earlier, counterparty} = payment.row;
      return {
        ok: false,
        error: 'earlier-payment',
        message: `Your earlier ${earlier > 0 ? 'request' : 'payment'} of ${formatCommons(
          Math.abs(earlier),
        )} to ${counterparty} did reach your station. This one was not sent. Send it again if you still mean to.`,
      };
    }
    payment = undefined;
  }

  if (payment === undefined) {
    // The nonce is signed into the proposal, so it must be the station's
    // authoritative next value before we sign.
    const {nonce} = await client.nextNonce(wallet.address);
    const proposal = await createSendProposal(
      wallet,
      receiverAddress,
      amountCenti,
      memo,
      {nonce, proposedAt: now, expiresAt: now + PROPOSAL_EXPIRY_SECS},
      listingIdHex,
    );
    payment = {
      requestKey,
      payloadBytes: proposal.payloadBytes,
      signature: proposal.signature,
      row: {
        id: proposal.id,
        counterparty: shortAddress(receiverAddress),
        counterpartyAddress: receiverAddress,
        direction: 'out',
        amountCenti: -amountCenti,
        memo: proposal.memo,
        state: 'pending',
        timestamp: proposal.proposedAt,
        expiresAt: proposal.expiresAt,
        nonce: proposal.nonce,
      },
    };
    unansweredByStation.set(key, payment);
  }

  const {payloadBytes, signature, row} = payment;
  const answer = await present(
    () => client.submitSignedRecord('submit_proposal', 'signed_proposal', payloadBytes, signature),
    () => holdsProposal(client, row.id),
  );
  if (answer.kind === 'no-answer') {
    return {
      ok: false,
      error: 'no-answer',
      message:
        'Your station didn’t answer, so this may have gone through. Checking again can’t send it twice.',
    };
  }
  if (unansweredByStation.get(key) === payment) {
    unansweredByStation.delete(key);
  }
  if (answer.kind === 'refused') {
    return {ok: false, error: 'refused', message: answer.message};
  }
  await onHeld(row);
  return {ok: true, id: row.id, repeat};
}

export async function confirmOnce(
  client: StationClient,
  wallet: Wallet,
  v: VerifiedProposal,
): Promise<WriteResult<{confirmedAt: number}>> {
  let confirmation = unansweredByProposal.get(v.id);
  if (confirmation === undefined) {
    const confirmedAt = Math.floor(Date.now() / 1000);
    const refusal = confirmRefusal(v, wallet.address, confirmedAt);
    if (refusal !== undefined) {
      throw new RecordUnverifiedError(refusal);
    }
    const {payloadBytes, signature} = await createConfirmation(wallet, v.id, confirmedAt);
    confirmation = {payloadBytes, signature, confirmedAt};
    unansweredByProposal.set(v.id, confirmation);
  }

  const {payloadBytes, signature, confirmedAt} = confirmation;
  const answer = await present(
    () =>
      client.submitSignedRecord('submit_confirmation', 'signed_confirmation', payloadBytes, signature),
    () => holdsConfirmation(client, wallet.address, v.id),
  );
  if (answer.kind === 'no-answer') {
    return {
      ok: false,
      error: 'no-answer',
      message:
        'Your station didn’t answer, so your confirmation may have gone through. Checking again can’t confirm it twice.',
    };
  }
  unansweredByProposal.delete(v.id);
  if (answer.kind === 'refused') {
    return {ok: false, error: 'refused', message: answer.message};
  }
  return {ok: true, confirmedAt};
}

export function isConfirmationUnanswered(proposalId: string): boolean {
  return unansweredByProposal.has(proposalId);
}

export function clearAttempts(): void {
  unansweredByStation.clear();
  unansweredByProposal.clear();
}
