/**
 * Writes handed to the station whose answer has not come back. What was signed
 * is kept so that pressing again presents the same record, which the station
 * admits at most once; where the station takes an act only once, it is enough to
 * know that a try went unanswered. Each is kept under the address that signed
 * it, and lasts while that identity is the one on the phone.
 */
import {
  appFailure,
  failureFrom,
  paymentHeldBack,
  recordFailure,
  stationAtFault,
  type Failure,
} from '../errors/failure';
import {
  INVALID_PARAMS,
  OVER_ALLOWANCE,
  READ_REPLICA,
  StationClientError,
  type StationClient,
} from '../network/StationClient';
import {turnedAway} from '../network/stationHttp';
import {createConfirmation} from '../wallet/confirmation';
import {dropIdentitiesExcept, watchForDrop, watchForLock} from '../wallet/dropped';
import {createSendProposal} from '../wallet/proposal';
import {confirmRefusal, RecordUnverifiedError, type VerifiedProposal} from '../wallet/verifiedRecord';
import type {Wallet} from '../wallet/Wallet';
import {shortAddress} from './format';
import type {Transaction} from './types';
import type {WriteResult} from './useLedger';

/** How long, in seconds, a freshly-sent proposal stays valid before auto-cancel. */
const PROPOSAL_EXPIRY_SECS = 24 * 3600;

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
  | {ok: false; failure: Failure; unanswered?: PaymentHandle};

const unansweredByStation = new Map<string, Payment>();
const unansweredByProposal = new Map<string, Confirmation>();
/** Payments the station turned out to hold, whichever screen found out, by id. */
const arrived = new Map<string, {signer: string; stationAddress: string}>();
const sendingByStation = new Map<
  string,
  {signer: string; requestKey: string; result: Promise<PayResult>}
>();

export interface UnseenPayment {
  signer: string;
  stationAddress: string;
  row: Transaction;
}

let unseen: readonly UnseenPayment[] = [];
const watchingUnseen = new Set<() => void>();

function setUnseen(next: readonly UnseenPayment[]): void {
  unseen = next;
  watchingUnseen.forEach(changed => changed());
}

export function subscribeUnseenPayments(changed: () => void): () => void {
  watchingUnseen.add(changed);
  return () => watchingUnseen.delete(changed);
}

export function unseenPayments(): readonly UnseenPayment[] {
  return unseen;
}

export function dismissUnseenPayments(): void {
  setUnseen([]);
}

/**
 * What a write answers when its wallet left the phone while it was under way:
 * `not-sent` when it was stopped before it was submitted, and `unknown` once the
 * station had been handed it.
 */
function signerGone(outcome: 'not-sent' | 'unknown'): {ok: false; failure: Failure} {
  return {ok: false, failure: appFailure(outcome, 'wallet-gone')};
}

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
  {receiverAddress, amountCenti, memo, listingIdHex, checking}: PaymentRequest,
  requestKey: string,
  onHeld: (row: Transaction) => Promise<void>,
): Promise<PayResult> {
  const key = client.stationAddress;
  const dropped = watchForDrop(wallet.address);
  const screenGone = watchForLock();
  const held = async ({signer, row}: Payment) => {
    arrived.set(row.id, {signer, stationAddress: key});
    if (screenGone()) {
      setUnseen([...unseen, {signer, stationAddress: key, row}]);
    }
    await onHeld(row);
  };
  const now = Math.floor(Date.now() / 1000);
  let payment = unansweredByStation.get(key);
  const samePayment = payment?.requestKey === requestKey && now < (payment.row.expiresAt ?? 0);

  if (checking !== undefined && payment?.row.id !== checking.id) {
    let holds: boolean;
    try {
      holds = await holdsProposal(client, checking.id);
    } catch (e) {
      return {ok: false, failure: recordFailure('earlier-unknown', e), unanswered: checking};
    }
    if (dropped()) {
      return signerGone('not-sent');
    }
    if (holds) {
      return {ok: true, id: checking.id, repeat: true};
    }
  }

  if (payment !== undefined && !samePayment) {
    let reached: boolean;
    try {
      reached = await holdsProposal(client, payment.row.id);
    } catch (e) {
      if (!payment.unanswered) {
        throw e;
      }
      return {ok: false, failure: recordFailure('earlier-unknown', e)};
    }
    if (dropped()) {
      return signerGone('not-sent');
    }
    unansweredByStation.delete(key);
    if (reached) {
      await held(payment);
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
    if (dropped()) {
      return signerGone('not-sent');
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
    return signerGone('unknown');
  }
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
  await held(payment);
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
      return signerGone('not-sent');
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
    return signerGone('unknown');
  }
  if (answer.kind === 'no-answer') {
    return {ok: false, failure: recordFailure('unknown', answer.error)};
  }
  unansweredByProposal.delete(v.id);
  if (answer.kind === 'refused') {
    return {ok: false, failure: recordFailure('refused', answer.error)};
  }
  return {ok: true, confirmedAt};
}

interface Write<R, T> {
  signer: string;
  station: string;
  target: readonly unknown[];
  choice: readonly unknown[];
  sign: () => Promise<R>;
  submit: (record: R) => Promise<T>;
  /**
   * Set when the station would take a second signing as a second record, so what
   * was signed is presented again. `forSecs` is how long after signing the
   * station still takes a record it does not hold.
   */
  makesAnother?: {forSecs?: number};
  /**
   * Set for a line in a conversation. The thread shows what landed, so the same
   * words after another of the member's lines, or after the app locked, are new.
   */
  conversation?: boolean;
  /** `'closed'` when the station holds the record and has closed it since. */
  heldDespiteRefusal?: (record: R) => Promise<boolean | 'closed'>;
}

/** `repeat` when this content had been sent before without an answer. */
type Written<R, T> = WriteResult<{record: R; answer: T | undefined; repeat: boolean}>;

interface Unanswered {
  signer: string;
  target: string;
  choice: readonly unknown[];
  record: unknown;
  signedAt: number;
  toldOfChange: boolean;
}

const unanswered = new Map<string, Unanswered>();
const writing = new Map<string, {signer: string; target: string; result: Promise<unknown>}>();

type Target = Pick<Write<unknown, unknown>, 'signer' | 'station' | 'target'>;

const targetKey = ({signer, station, target}: Target) =>
  JSON.stringify([signer, station, ...target]);

/**
 * The choice of each try on record under `target`, oldest first: pressing again
 * with one of them presents its record.
 */
export function unansweredChoices(target: Target): (readonly unknown[])[] {
  const key = targetKey(target);
  return [...unanswered.values()].filter(e => e.target === key).map(e => e.choice);
}

export function writeOnce<R, T>(write: Write<R, T>): Promise<Written<R, T>> {
  const target = targetKey(write);
  const key = JSON.stringify([target, ...write.choice]);
  const sending = writing.get(key);
  if (sending !== undefined) {
    return sending.result as Promise<Written<R, T>>;
  }
  // A first try is on record only once it is signed, which may wait on a read.
  if (
    write.makesAnother &&
    !unanswered.has(key) &&
    [...writing.values()].some(other => other.target === target)
  ) {
    return Promise.resolve({ok: false, failure: appFailure('not-sent', 'changed')});
  }
  const result: Promise<Written<R, T>> = attempt(write, target, key).finally(() => {
    if (writing.get(key)?.result === result) {
      writing.delete(key);
    }
  });
  writing.set(key, {signer: write.signer, target, result});
  return result;
}

async function attempt<R, T>(
  write: Write<R, T>,
  target: string,
  key: string,
): Promise<Written<R, T>> {
  const {signer, makesAnother, conversation} = write;
  const dropped = watchForDrop(signer);
  const screenGone = watchForLock();
  const kept = unanswered.get(key);
  const others = [...unanswered]
    .filter(([otherKey, other]) => other.target === target && otherKey !== key)
    .map(([, other]) => other);

  if (makesAnother && kept === undefined && others.some(other => !other.toldOfChange)) {
    others.forEach(other => (other.toldOfChange = true));
    return {ok: false, failure: appFailure('not-sent', 'changed')};
  }

  // Where another choice would be another record, its failure is its own.
  const earlierTryMayHaveLanded = kept !== undefined || (!makesAnother && others.length > 0);
  const report = (failure: Failure): {ok: false; failure: Failure} =>
    earlierTryMayHaveLanded &&
    !dropped() &&
    (failure.outcome === 'not-sent' || failure.outcome === 'refused')
      ? {ok: false, failure: {...failure, outcome: 'earlier-unknown'}}
      : {ok: false, failure};

  let record: R;
  try {
    record = makesAnother && kept ? (kept.record as R) : await write.sign();
  } catch (e) {
    return report(failureFrom(e));
  }
  if (dropped()) {
    return signerGone('not-sent');
  }
  const entry = kept ?? {
    signer,
    target,
    choice: write.choice,
    record,
    signedAt: Math.floor(Date.now() / 1000),
    toldOfChange: false,
  };
  unanswered.set(key, entry);

  const forget = () => {
    if (unanswered.get(key) === entry) {
      unanswered.delete(key);
    }
  };
  const succeeded = (answer: T | undefined): Written<R, T> => {
    if (!makesAnother || conversation) {
      for (const [otherKey, other] of unanswered) {
        if (other.target === target && otherKey !== key && !writing.has(otherKey)) {
          unanswered.delete(otherKey);
        }
      }
    }
    if (!screenGone() || conversation) {
      forget();
    }
    return {ok: true, record, answer, repeat: kept !== undefined};
  };

  try {
    return succeeded(await write.submit(record));
  } catch (e) {
    const refusal =
      e instanceof StationClientError && e.kind === 'method-error' && !stationAtFault(e)
        ? e
        : undefined;
    if (refusal && write.heldDespiteRefusal) {
      try {
        const held = await write.heldDespiteRefusal(record);
        if (held === 'closed') {
          forget();
          return {ok: false, failure: appFailure('not-sent', 'closed-since')};
        }
        if (held) {
          return succeeded(undefined);
        }
      } catch (lookup) {
        if (!(lookup instanceof StationClientError && lookup.kind === 'method-error')) {
          return {ok: false, failure: recordFailure('unknown', lookup)};
        }
      }
    }
    // Refused, and too old to be taken later: it is not there and never will be.
    // A replica refuses every write, so its refusal shows neither. Nor does a
    // spent allowance, which would also refuse the next.
    if (
      refusal &&
      refusal.code !== READ_REPLICA &&
      refusal.code !== OVER_ALLOWANCE &&
      kept !== undefined &&
      makesAnother?.forSecs !== undefined &&
      Math.floor(Date.now() / 1000) - kept.signedAt > makesAnother.forSecs &&
      !dropped()
    ) {
      forget();
      return attempt(write, target, key);
    }
    const failure = failureFrom(e);
    const neverArrived = kept === undefined && failure.outcome !== 'unknown';
    if (neverArrived) {
      forget();
    }
    return report(failure);
  }
}

export function hasUnansweredPayment(): boolean {
  return [...unansweredByStation.values()].some(payment => payment.unanswered);
}

export function isConfirmationUnanswered(proposalId: string): boolean {
  return unansweredByProposal.has(proposalId);
}

/**
 * Drops every attempt and doubt, in flight or unanswered, except those `staying`
 * signed. A dropped one still in flight records nothing when it finishes.
 */
export function clearAttempts(staying?: string): void {
  dropIdentitiesExcept(staying);
  const bySigner = [
    unansweredByStation,
    unansweredByProposal,
    sendingByStation,
    unanswered,
    writing,
    arrived,
  ];
  for (const held of bySigner) {
    for (const [key, entry] of held) {
      if (entry.signer !== staying) {
        held.delete(key);
      }
    }
  }
  setUnseen(unseen.filter(payment => payment.signer === staying));
}

/**
 * For a restored station, which may hold them no longer. Unanswered payments
 * stay: the station may still take them, and signing another could pay twice.
 */
export function forgetArrived(stationAddress: string): void {
  for (const [id, payment] of arrived) {
    if (payment.stationAddress === stationAddress) {
      arrived.delete(id);
    }
  }
}

/**
 * Withdraws each notice of arrival that its station no longer bears out. A notice
 * tells the member not to send again, so one the station cannot be asked about
 * stays.
 */
export async function recheckUnseenPayments(client: StationClient): Promise<void> {
  for (const {stationAddress, row} of unseen) {
    if (stationAddress !== client.stationAddress) {
      continue;
    }
    if (!(await holdsProposal(client, row.id))) {
      setUnseen(unseen.filter(payment => payment.row.id !== row.id));
    }
  }
}
