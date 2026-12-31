import {recordError} from '../diagnostics/crashLog';
import {
  StationClientError,
  type StationErrorKind,
} from '../network/StationClient';
import {turnedAway, type StationRefusal} from '../network/stationHttp';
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
    }
  | {
      from: 'channel';
      kind: Exclude<StationErrorKind, 'method-error'>;
      status: number | undefined;
      refusal: StationRefusal | null;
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

function causeOf(error: unknown): Cause {
  if (error instanceof StationClientError) {
    return error.kind === 'method-error'
      ? {
          from: 'station',
          code: error.code ?? 0,
          reason: error.reason,
          params: error.params ?? {},
        }
      : {
          from: 'channel',
          kind: error.kind,
          status: error.status,
          refusal: error.refusal ?? null,
        };
  }
  if (error instanceof RecordUnverifiedError) {
    return {from: 'record', problem: error.reason};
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

export function recordFailure(outcome: CausedOutcome, error: unknown): Failure {
  const cause = causeOf(error);
  const diagnostic = redact(
    error instanceof Error ? error.message : String(error),
  );
  recordError(
    'failure',
    `${outcome}: ${labelOf(cause)}: ${revealDiagnostic(diagnostic)}`,
  );
  return {outcome, cause, diagnostic};
}

export function appFailure(
  outcome: CausedOutcome,
  problem: AppProblem,
): Failure {
  return {
    outcome,
    cause: {from: 'app', problem},
    diagnostic: NO_DIAGNOSTIC,
  };
}

export function failureFrom(error: unknown): Failure {
  if (error instanceof StationClientError && error.writeAttempted) {
    if (error.kind === 'method-error') {
      return recordFailure('refused', error);
    }
    if (!turnedAway(error.status, error.refusal)) {
      return recordFailure('unknown', error);
    }
  }
  return recordFailure('not-sent', error);
}
