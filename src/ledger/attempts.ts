/**
 * Payments and confirmations handed to the station whose answer has not come
 * back. The signed bytes are kept so that pressing again presents the same
 * record, which the station admits at most once.
 */
import {paymentHeldBack, recordFailure, type Failure} from '../errors/failure';
import {StationClientError, type StationClient} from '../network/StationClient';
import {turnedAway} from '../network/stationHttp';
import {createConfirmation} from '../wallet/confirmation';
import {createSendProposal} from '../wallet/proposal';
import {confirmRefusal, RecordUnverifiedError, type VerifiedProposal} from '../wallet/verifiedRecord';
import type {Wallet} from '../wallet/Wallet';
import {shortAddress} from './format';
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

interface Sent {
  /** Set while the station may hold the record and has not said. */
  unanswered: boolean;
}

interface Payment extends SignedBytes, Sent {
  requestKey: string;
  row: Transaction;
}

interface Confirmation extends SignedBytes, Sent {
  confirmedAt: number;
}

/** Names one unanswered payment, so that checking on it cannot become a new one. */
export interface PaymentHandle {
  stationAddress: string;
  id: string;
}

export type PayResult =
  | {ok: true; id: string; repeat: boolean}
  | {ok: false; failure: Failure; unanswered?: PaymentHandle};

const unansweredByStation = new Map<string, Payment>();
const unansweredByProposal = new Map<string, Confirmation>();
/** Ids of payments the station turned out to hold, whichever screen found out. */
const arrived = new Set<string>();
const sendingByStation = new Map<string, {requestKey: string; result: Promise<PayResult>}>();

type Answer =
  | {kind: 'held'}
  | {kind: 'refused'; error: unknown}
  | {kind: 'no-answer'; error: unknown};

/**
 * Submits `record`. Throws only when the station turned away a record it cannot
 * hold from an earlier press, which is "not sent".
 */
async function present(
  record: Sent,
  submit: () => Promise<unknown>,
  holds: () => Promise<boolean>,
): Promise<Answer> {
  const sentBefore = record.unanswered;
  record.unanswered = true;
  try {
    await submit();
    return {kind: 'held'};
  } catch (e) {
    if (!(e instanceof StationClientError && e.kind === 'method-error')) {
      if (
        !(e instanceof StationClientError && turnedAway(e.status, e.refusal)) ||
        sentBefore
      ) {
        return {kind: 'no-answer', error: e};
      }
      record.unanswered = false;
      throw e;
    }
    // A record the station already holds is also answered with an error.
    try {
      return (await holds()) ? {kind: 'held'} : {kind: 'refused', error: e};
    } catch (lookup) {
      return {kind: 'no-answer', error: lookup};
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
      failure: paymentHeldBack({outcome: 'other-station'}),
    });
  }
  // A second press while the first is in flight must not sign a second record.
  const sending = sendingByStation.get(key);
  if (sending !== undefined) {
    return sending.requestKey === requestKey
      ? sending.result
      : Promise.resolve({
          ok: false,
          failure: paymentHeldBack({outcome: 'still-sending'}),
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
  const samePayment = payment?.requestKey === requestKey && now < (payment.row.expiresAt ?? 0);

  if (payment !== undefined && !samePayment) {
    let held: boolean;
    try {
      held = await holdsProposal(client, payment.row.id);
    } catch (e) {
      if (!payment.unanswered) {
        throw e;
      }
      return {ok: false, failure: recordFailure('earlier-unknown', e)};
    }
    unansweredByStation.delete(key);
    if (held) {
      arrived.add(payment.row.id);
      await onHeld(payment.row);
      const {amountCenti: earlier, counterparty} = payment.row;
      return {
        ok: false,
        failure: paymentHeldBack({
          outcome: 'earlier-payment',
          amountCenti: earlier,
          counterparty,
        }),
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
      unanswered: false,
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

  const {payloadBytes, signature, row, unanswered: repeat} = payment;
  const answer = await present(
    payment,
    () => client.submitSignedRecord('submit_proposal', 'signed_proposal', payloadBytes, signature),
    () => holdsProposal(client, row.id),
  );
  if (answer.kind === 'no-answer') {
    return {
      ok: false,
      failure: recordFailure('unknown', answer.error),
      unanswered: {stationAddress: key, id: row.id},
    };
  }
  unansweredByStation.delete(key);
  if (answer.kind === 'refused') {
    return {ok: false, failure: recordFailure('refused', answer.error)};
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
    await client.transactions(wallet.address, 1);
    const {payloadBytes, signature} = await createConfirmation(wallet, v.id, confirmedAt);
    confirmation = {payloadBytes, signature, confirmedAt, unanswered: false};
    unansweredByProposal.set(v.id, confirmation);
  }

  const {payloadBytes, signature, confirmedAt} = confirmation;
  const answer = await present(
    confirmation,
    () =>
      client.submitSignedRecord('submit_confirmation', 'signed_confirmation', payloadBytes, signature),
    () => holdsConfirmation(client, wallet.address, v.id),
  ).catch(e => {
    // Turned away. The station admits one confirmation per proposal, so the next
    // press can start over, with its read.
    unansweredByProposal.delete(v.id);
    throw e;
  });
  if (answer.kind === 'no-answer') {
    return {ok: false, failure: recordFailure('unknown', answer.error)};
  }
  unansweredByProposal.delete(v.id);
  if (answer.kind === 'refused') {
    return {ok: false, failure: recordFailure('refused', answer.error)};
  }
  return {ok: true, confirmedAt};
}

/**
 * Writes signed anew on every try, so that a second one that gets through is a
 * second record. Each is keyed by what it would make.
 */
const inDoubt = new Set<string>();

/**
 * What to report for a try at `what`. Once a try may have landed, a later one
 * that fails says nothing about it: it keeps its own reason and says that the
 * earlier one may have gone through, until one succeeds.
 */
export function keepingDoubt<T>(what: readonly unknown[], result: WriteResult<T>): WriteResult<T> {
  const key = JSON.stringify(what);
  if (result.ok) {
    inDoubt.delete(key);
    return result;
  }
  const {failure} = result;
  if (failure.outcome === 'unknown') {
    inDoubt.add(key);
    return result;
  }
  return inDoubt.has(key) && 'cause' in failure
    ? {ok: false, failure: {...failure, outcome: 'earlier-unknown'}}
    : result;
}

export function hasUnansweredPayment(): boolean {
  return [...unansweredByStation.values()].some(payment => payment.unanswered);
}

export function isConfirmationUnanswered(proposalId: string): boolean {
  return unansweredByProposal.has(proposalId);
}

export function clearAttempts(): void {
  unansweredByStation.clear();
  unansweredByProposal.clear();
  arrived.clear();
  sendingByStation.clear();
  inDoubt.clear();
}
