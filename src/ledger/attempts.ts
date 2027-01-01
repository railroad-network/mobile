/**
 * Payments and confirmations handed to the station whose answer has not come
 * back. The signed bytes are kept so that pressing again presents the same
 * record, which the station admits at most once. Each is kept under the address
 * that signed it, and lasts while that identity is the one on the phone.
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

interface Sent {
  /** The address of the wallet that signed the record. */
  signer: string;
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
  | {ok: false; error: WriteErrorKind; message: string; unanswered?: PaymentHandle};

const unansweredByStation = new Map<string, Payment>();
const unansweredByProposal = new Map<string, Confirmation>();
/** Payments the station turned out to hold, whichever screen found out: id to signer. */
const arrived = new Map<string, string>();
const sendingByStation = new Map<
  string,
  {signer: string; requestKey: string; result: Promise<PayResult>}
>();
/** Who stayed at each {@link clearAttempts}, in order. */
const clears: (string | undefined)[] = [];

/** From now on, tells whether what `signer` signed has been dropped. */
function watchForDrop(signer: string): () => boolean {
  const from = clears.length;
  return () => clears.slice(from).some(staying => staying !== signer);
}

/** What a write answers when its wallet left the phone while it was under way. */
const SIGNER_GONE = {
  ok: false,
  error: 'locked',
  message: 'The wallet this was sent from is no longer on this phone.',
} as const;

type Answer =
  | {kind: 'held'}
  | {kind: 'refused'; message: string}
  | {kind: 'no-answer'; reason?: string};

/**
 * Whether the station turned the request away before acting on it, as it does
 * with a 4xx. Not so for a replay: that is also its answer to a request the
 * transport sent twice, and a 401 that does not say why may be one. A busy
 * status (429, 503) can follow a write.
 */
function turnedAway(e: unknown): e is StationClientError {
  if (!(e instanceof StationClientError) || e.status === undefined) {
    return false;
  }
  if (e.status === 401 && !e.refusal) {
    return false;
  }
  return e.status >= 400 && e.status < 500 && e.refusal !== 'busy' && e.refusal !== 'replayed';
}

/** The app's words for why the station did not settle it, where it has some. */
function reasonFrom(e: unknown): string | undefined {
  const known = e instanceof StationClientError && (e.refusal === 'busy' || turnedAway(e));
  return known ? e.message : undefined;
}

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
      if (!turnedAway(e)) {
        return {kind: 'no-answer', reason: reasonFrom(e)};
      }
      if (sentBefore) {
        return {kind: 'no-answer', reason: e.message};
      }
      record.unanswered = false;
      throw e;
    }
    // A record the station already holds is also answered with an error.
    try {
      return (await holds()) ? {kind: 'held'} : {kind: 'refused', message: e.message};
    } catch (lookup) {
      return {kind: 'no-answer', reason: reasonFrom(lookup)};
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
          error: 'busy',
          message: 'Another payment is still being sent. Try again once it has finished.',
          unanswered: checking,
        });
  }
  const result: Promise<PayResult> = settleAndSubmit(
    client,
    wallet,
    request,
    requestKey,
    onHeld,
  ).finally(() => {
    // A dropped send may finish after the next wallet has started one here.
    if (sendingByStation.get(key)?.result === result) {
      sendingByStation.delete(key);
    }
  });
  sendingByStation.set(key, {signer: wallet.address, requestKey, result});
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
  const dropped = watchForDrop(wallet.address);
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
      const reason = reasonFrom(e);
      return {
        ok: false,
        error: 'earlier-no-answer',
        message:
          reason === undefined
            ? 'Your earlier payment may still go through. Your station didn’t answer about it, so this one was not sent.'
            : `${reason} Your earlier payment may still go through, so this one was not sent.`,
      };
    }
    if (dropped()) {
      return SIGNER_GONE;
    }
    unansweredByStation.delete(key);
    if (held) {
      arrived.set(payment.row.id, payment.signer);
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
    if (dropped()) {
      return SIGNER_GONE;
    }
    payment = {
      requestKey,
      signer: wallet.address,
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
  if (dropped()) {
    return SIGNER_GONE;
  }
  if (answer.kind === 'no-answer') {
    return {
      ok: false,
      error: 'no-answer',
      message:
        answer.reason === undefined
          ? 'Your station didn’t answer, so this may have gone through. Checking again can’t send it twice.'
          : `${answer.reason} This may already have gone through.`,
      unanswered: {stationAddress: key, id: row.id},
    };
  }
  unansweredByStation.delete(key);
  if (answer.kind === 'refused') {
    return {ok: false, error: 'refused', message: answer.message};
  }
  arrived.set(row.id, payment.signer);
  await onHeld(row);
  return {ok: true, id: row.id, repeat};
}

export async function confirmOnce(
  client: StationClient,
  wallet: Wallet,
  v: VerifiedProposal,
): Promise<WriteResult<{confirmedAt: number}>> {
  const dropped = watchForDrop(wallet.address);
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
    if (dropped()) {
      return SIGNER_GONE;
    }
    confirmation = {
      payloadBytes,
      signature,
      confirmedAt,
      signer: wallet.address,
      unanswered: false,
    };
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
    if (!dropped()) {
      unansweredByProposal.delete(v.id);
    }
    throw e;
  });
  if (dropped()) {
    return SIGNER_GONE;
  }
  if (answer.kind === 'no-answer') {
    return {
      ok: false,
      error: 'no-answer',
      message:
        answer.reason === undefined
          ? 'Your station didn’t answer, so your confirmation may have gone through. Checking again can’t confirm it twice.'
          : `${answer.reason} Your confirmation may already have gone through.`,
    };
  }
  unansweredByProposal.delete(v.id);
  if (answer.kind === 'refused') {
    return {ok: false, error: 'refused', message: answer.message};
  }
  return {ok: true, confirmedAt};
}

export function hasUnansweredPayment(): boolean {
  return [...unansweredByStation.values()].some(payment => payment.unanswered);
}

export function isConfirmationUnanswered(proposalId: string): boolean {
  return unansweredByProposal.has(proposalId);
}

/**
 * Drops every attempt, in flight or unanswered, except those `staying` signed.
 * A dropped one that is still in flight records nothing when it finishes.
 */
export function clearAttempts(staying?: string): void {
  clears.push(staying);
  for (const held of [unansweredByStation, unansweredByProposal, sendingByStation]) {
    for (const [key, attempt] of held) {
      if (attempt.signer !== staying) {
        held.delete(key);
      }
    }
  }
  for (const [id, signer] of arrived) {
    if (signer !== staying) {
      arrived.delete(id);
    }
  }
}
