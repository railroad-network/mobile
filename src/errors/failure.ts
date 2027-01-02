import {recordError} from '../diagnostics/crashLog';
import {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  StationClientError,
  type StationErrorKind,
} from '../network/StationClient';
import {turnedAway, type StationRefusal} from '../network/stationHttp';
import type {ClockRefusal} from '../network/stationTime';
import {WalletGoneError} from '../wallet/dropped';
import {CharterBodyMismatchError} from '../wallet/governance';
import {
  RecordUnverifiedError,
  type RecordUnverifiedReason,
} from '../wallet/verifiedRecord';
import type {AppProblem} from './copy';

export type Cause =
  | {
      from: 'station';
      code: number;
      reason: string | undefined;
      params: Readonly<Record<string, unknown>>;
      retryAt: number | undefined;
    }
  | {
      from: 'channel';
      kind: Exclude<StationErrorKind, 'method-error'>;
      status: number | undefined;
      refusal: StationRefusal | null;
      clock?: ClockRefusal;
    }
  | {from: 'record'; problem: RecordUnverifiedReason}
  | {from: 'app'; problem: AppProblem};

declare const sealed: unique symbol;

export type Diagnostic = {readonly [sealed]: true};

export function revealDiagnostic(diagnostic: Diagnostic): string {
  return diagnostic as unknown as string;
}

function redact(text: string): Diagnostic {
  return text
    .replace(/rrn1[0-9a-z]+/gi, 'rrn1…')
    .replace(/"[^"]*"/g, '"…"')
    .slice(0, 500) as unknown as Diagnostic;
}

export type Failure = {diagnostic: Diagnostic} & (
  | {
      outcome: 'not-sent' | 'refused' | 'unknown' | 'earlier-unknown';
      cause: Cause;
    }
  | {outcome: 'earlier-payment'; amountCenti: number; counterparty: string}
  | {outcome: 'other-station' | 'still-sending'}
);

export type Outcome = Failure['outcome'];
type CausedOutcome = Extract<Failure, {cause: Cause}>['outcome'];

export const NO_DIAGNOSTIC = redact('');

/** The unix second, on a whole minute, from which the station will take more. */
function retryAt(wait: unknown): number | undefined {
  return Number.isSafeInteger(wait) && (wait as number) >= 0
    ? Math.ceil((Date.now() / 1000 + (wait as number)) / 60) * 60
    : undefined;
}

function causeOf(error: unknown): Cause {
  if (error instanceof StationClientError) {
    return error.kind === 'method-error'
      ? {
          from: 'station',
          code: error.code ?? 0,
          reason: error.reason,
          params: error.params ?? {},
          retryAt: retryAt(error.params?.retry_after_secs),
        }
      : {
          from: 'channel',
          kind: error.kind,
          status: error.status,
          refusal: error.refusal ?? null,
          clock: error.clock,
        };
  }
  if (error instanceof RecordUnverifiedError) {
    return {from: 'record', problem: error.reason};
  }
  if (error instanceof WalletGoneError) {
    return {from: 'app', problem: 'wallet-gone'};
  }
  return {
    from: 'app',
    problem:
      error instanceof CharterBodyMismatchError
        ? 'charter-mismatch'
        : 'unexpected',
  };
}

function labelOf(cause: Cause): string {
  switch (cause.from) {
    case 'station':
      return `station ${cause.code} ${cause.reason ?? 'no reason'}`;
    case 'channel':
      return [cause.from, cause.kind, cause.status, cause.refusal]
        .filter(Boolean)
        .join(' ');
    case 'record':
    case 'app':
      return `${cause.from} ${cause.problem}`;
  }
}

function failureOf(outcome: CausedOutcome, error: unknown) {
  return {
    outcome,
    cause: causeOf(error),
    diagnostic: redact(error instanceof Error ? error.message : String(error)),
  };
}

export function unrecordedFailure(error: unknown): Failure {
  return failureOf('not-sent', error);
}

export function recordFailure(outcome: CausedOutcome, error: unknown): Failure {
  const failure = failureOf(outcome, error);
  const {cause, diagnostic} = failure;
  recordError(
    'failure',
    `${outcome}: ${labelOf(cause)}: ${revealDiagnostic(diagnostic)}`,
  );
  return failure;
}

/** A failure the app decides on itself, with nothing thrown. */
export function appFailure(
  outcome: CausedOutcome,
  problem: AppProblem,
): Failure {
  recordError('failure', `${outcome}: app ${problem}`);
  return {
    outcome,
    cause: {from: 'app', problem},
    diagnostic: NO_DIAGNOSTIC,
  };
}

/** A confirmation from an earlier visit that is still waiting for its answer. */
export const UNANSWERED_CONFIRMATION: Failure = {
  outcome: 'unknown',
  cause: {from: 'app', problem: 'no-answer'},
  diagnostic: NO_DIAGNOSTIC,
};

/** A payment held back because of another one. */
export function paymentHeldBack(
  why:
    | {outcome: 'earlier-payment'; amountCenti: number; counterparty: string}
    | {outcome: 'other-station' | 'still-sending'},
): Failure {
  recordError('failure', why.outcome);
  return {...why, diagnostic: NO_DIAGNOSTIC};
}

export class NotSentError extends Error {
  constructor(readonly problem: AppProblem) {
    super(problem);
    this.name = 'NotSentError';
  }
}

export function stationAtFault(error: StationClientError): boolean {
  // It answers a storage fault with the reason and not always the number.
  return error.code === INTERNAL_ERROR || error.reason === 'station.internal';
}

export function isUnknownId(error: unknown): boolean {
  return (
    error instanceof StationClientError &&
    error.code === INVALID_PARAMS &&
    !stationAtFault(error)
  );
}

export function failureFrom(error: unknown): Failure {
  if (error instanceof NotSentError) {
    return appFailure('not-sent', error.problem);
  }
  if (error instanceof StationClientError && error.writeAttempted) {
    if (error.kind === 'method-error') {
      // A station that failed may have stored the record before it did.
      return recordFailure(stationAtFault(error) ? 'unknown' : 'refused', error);
    }
    if (!turnedAway(error.status, error.refusal)) {
      return recordFailure('unknown', error);
    }
  }
  return recordFailure('not-sent', error);
}
