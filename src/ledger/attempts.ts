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
import type {WriteErrorKind, WriteResult} from './useLedger';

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

/** Names one unanswered payment, so that checking on it cannot become a new one. */
export interface PaymentHandle {
  stationAddress: string;
  id: string;
}

export type PayResult =
  | {ok: true; id: string; repeat: boolean}
  | {ok: false; error: WriteErrorKind; message: string; unanswered?: PaymentHandle};

const unansweredByStation = new Map<string, Payment>();
const unansweredByProposal = new Map<string, Confirmation>();
/** Ids of payments the station turned out to hold, whichever screen found out. */
const arrived = new Set<string>();
const sendingByStation = new Map<string, {requestKey: string; result: Promise<PayResult>}>();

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
  /** Set when the member is checking on an unanswered payment of this request. */
  checking?: PaymentHandle;
}

export function payOnce(
  client: StationClient,
  wallet: Wallet,
  request: PaymentRequest,
  onHeld: (row: Transaction) => Promise<void>,
): Promise<PayResult> {
  const {receiverAddress, amountCenti, memo, listingIdHex, checking} = request;
  const key = client.stationAddress;
  const requestKey = JSON.stringify([receiverAddress, amountCenti, memo?.trim() ?? '', listingIdHex]);
  if (checking !== undefined && arrived.has(checking.id)) {
    return Promise.resolve({ok: true, id: checking.id, repeat: true});
  }
  if (checking !== undefined && checking.stationAddress !== key) {
    return Promise.resolve({
      ok: false,
      error: 'other-station',
      message:
        'That payment went to your other station and may still go through there. Press again only to send one through this station too.',
    });
  }
  // A second press while the first is in flight must not sign a second record.
  const sending = sendingByStation.get(key);
  if (sending !== undefined) {
    return sending.requestKey === requestKey
      ? sending.result
      : Promise.resolve({
          ok: false,
          error: 'earlier-no-answer',
          message: 'Another payment is still being sent, so this one was not. Try again shortly.',
          unanswered: checking,
        });
  }
  const result = settleAndSubmit(client, wallet, request, requestKey, onHeld).finally(() =>
    sendingByStation.delete(key),
  );
  sendingByStation.set(key, {requestKey, result});
  return result;
}

async function settleAndSubmit(
  client: StationClient,
  wallet: Wallet,
  {receiverAddress, amountCenti, memo, listingIdHex}: PaymentRequest,
  requestKey: string,
  onHeld: (row: Transaction) => Promise<void>,
): Promise<PayResult> {
  const key = client.stationAddress;
  const now = Math.floor(Date.now() / 1000);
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
      arrived.add(payment.row.id);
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
      unanswered: {stationAddress: key, id: row.id},
    };
  }
  unansweredByStation.delete(key);
  if (answer.kind === 'refused') {
    return {ok: false, error: 'refused', message: answer.message};
  }
  arrived.add(row.id);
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
    // Read before signing, so a station out of reach is "not sent", not unanswered.
    await client.transactions(wallet.address);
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
  arrived.clear();
  sendingByStation.clear();
}
