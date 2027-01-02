import {turnedAway} from '../network/stationHttp';
import {INTERNAL_ERROR, READ_REPLICA} from '../network/StationClient';
import {
  appSentence,
  BUSY_SENTENCE,
  EARLIER_MAY_GO_THROUGH,
  EARLIER_TRY_SENTENCE,
  EARLIER_UNANSWERED_SENTENCE,
  earlierPaymentSentence,
  mayHaveSentence,
  noAnswerSentence,
  OTHER_STATION_SENTENCE,
  READ_ONLY_LOAD_SENTENCE,
  recordSentence,
  refusalSentence,
  refusedSentence,
  STATION_SENTENCES,
  STILL_SENDING_SENTENCE,
  TOO_LARGE_SENTENCE,
  UNREACHABLE_SENTENCE,
  untrustedReplySentence,
  WALLET_GONE_SENTENCE,
  type Action,
  type ReasonCode,
} from './copy';
import {revealDiagnostic, type Cause, type Failure} from './failure';

type StationCause = Extract<Cause, {from: 'station'}>;
type ChannelCause = Extract<Cause, {from: 'channel'}>;

function reasonSentence({reason, params, retryAt, sentence}: StationCause): string | undefined {
  if (sentence !== undefined) {
    return sentence;
  }
  if (
    reason === undefined ||
    !Object.prototype.hasOwnProperty.call(STATION_SENTENCES, reason)
  ) {
    return undefined;
  }
  const entry = STATION_SENTENCES[reason as ReasonCode];
  if (entry === 'general') {
    return undefined;
  }
  return typeof entry === 'string' ? entry : entry(params, retryAt);
}

/** With no reason to go by, the number still tells some stations' answers apart. */
function numberSentence(code: number): string | undefined {
  const reason =
    code === READ_REPLICA
      ? 'station.read_only'
      : code === INTERNAL_ERROR
      ? 'station.internal'
      : undefined;
  return reason === undefined
    ? undefined
    : (STATION_SENTENCES[reason] as string);
}

function channelSentence(cause: ChannelCause, action: Action): string {
  if (cause.status !== undefined) {
    return refusalSentence(cause.status, cause.refusal);
  }
  switch (cause.kind) {
    case 'unreachable':
      return UNREACHABLE_SENTENCE;
    case 'too-large':
      return TOO_LARGE_SENTENCE;
    default:
      return untrustedReplySentence(action);
  }
}

function causeSentence(cause: Cause, action: Action): string {
  switch (cause.from) {
    case 'station':
      // The station's read-only sentence is worded for something sent.
      if (action === 'load' && cause.code === READ_REPLICA) {
        return READ_ONLY_LOAD_SENTENCE;
      }
      return (
        reasonSentence(cause) ??
        numberSentence(cause.code) ??
        refusedSentence(action)
      );
    case 'channel':
      return channelSentence(cause, action);
    case 'record':
      return recordSentence(cause.problem);
    case 'app':
      return appSentence(cause.problem, action);
  }
}

/** Whether sending again presents the same record, which is admitted once. */
const resendsTheSameRecord = (action: Action) =>
  action === 'pay' || action === 'confirm';

function knownWhy(cause: Cause, action: Action): string | undefined {
  switch (cause.from) {
    case 'app':
      if (cause.problem === 'wallet-gone') {
        return WALLET_GONE_SENTENCE;
      }
      return cause.problem === 'locked'
        ? appSentence('locked', action)
        : undefined;
    case 'station':
      return reasonSentence(cause) ?? numberSentence(cause.code);
    case 'channel':
      if (cause.refusal === 'busy' && !resendsTheSameRecord(action)) {
        return BUSY_SENTENCE;
      }
      return cause.kind === 'too-large' ||
        cause.refusal === 'busy' ||
        turnedAway(cause.status, cause.refusal)
        ? channelSentence(cause, action)
        : undefined;
    case 'record':
      return undefined;
  }
}

export function describeFailure(failure: Failure, action: Action): string {
  switch (failure.outcome) {
    case 'not-sent':
    case 'refused':
      return causeSentence(failure.cause, action);
    case 'unknown': {
      const why = knownWhy(failure.cause, action);
      return why === undefined
        ? noAnswerSentence(action)
        : `${why} ${mayHaveSentence(action)}`;
    }
    case 'earlier-unknown': {
      if (action !== 'pay') {
        return `${causeSentence(
          failure.cause,
          action,
        )} ${EARLIER_TRY_SENTENCE}`;
      }
      const why = knownWhy(failure.cause, action);
      if (why === undefined) {
        return EARLIER_UNANSWERED_SENTENCE;
      }
      return failure.cause.from === 'app' && failure.cause.problem === 'locked'
        ? `${why} ${EARLIER_MAY_GO_THROUGH}.`
        : `${why} ${EARLIER_MAY_GO_THROUGH}, so this one was not sent.`;
    }
    case 'earlier-payment':
      return earlierPaymentSentence(failure.amountCenti, failure.counterparty);
    case 'other-station':
      return OTHER_STATION_SENTENCE;
    case 'still-sending':
      return STILL_SENDING_SENTENCE;
  }
}

export interface FailureDetails {
  code?: string;
  number?: number;
  text: string;
}

export function failureDetails(failure: Failure): FailureDetails | undefined {
  if (!('cause' in failure)) {
    return undefined;
  }
  const {cause} = failure;
  const text = revealDiagnostic(failure.diagnostic);
  if (cause.from === 'app') {
    return cause.problem === 'unexpected' && text.length > 0
      ? {text}
      : undefined;
  }
  if (cause.from !== 'station') {
    return undefined;
  }
  const atFault =
    cause.code === INTERNAL_ERROR || cause.reason === 'station.internal';
  const worded =
    reasonSentence(cause) !== undefined || cause.code === READ_REPLICA;
  return atFault || !worded
    ? {code: cause.reason, number: cause.code, text}
    : undefined;
}
