/**
 * The transport is plain HTTP, so anything outside a sealed or signed reply was
 * written by whoever answers at the saved address. None of it is returned as
 * text: a failure is a code, and the words for it are the app's own (ADR-0037).
 *
 * On Android the client behind `fetch` is also configured natively
 * (`StationHttpClient.kt`), which covers what JavaScript cannot: not following
 * redirects, and stopping a reply that unzips without end.
 */
import {hexToBytes} from '../crypto/hex';
import {bytesToUtf8} from '../crypto/utf8';

export type StationRefusal =
  | 'clock-skew'
  | 'not-paired'
  | 'app-outdated'
  | 'replayed'
  | 'no-session'
  | 'busy';

const STATION_REFUSAL_BODIES: ReadonlyMap<string, StationRefusal> = new Map([
  ['timestamp outside allowed clock skew', 'clock-skew'],
  ['requested_at outside allowed clock skew', 'clock-skew'],
  ['signer is not a paired mobile', 'not-paired'],
  ['unsupported envelope version', 'app-outdated'],
  ['unsupported pairing version', 'app-outdated'],
  ['stale or replayed nonce', 'replayed'],
  ['pairing request already used', 'replayed'],
  ['no pairing in progress for this address; start again', 'no-session'],
]);
const MAX_REFUSAL_BYTES = 64;
/**
 * The header beside a refusal for the time, holding a reply sealed to this
 * member (ADR-0008 Clarification 2027-01-01). Android's guard passes it through.
 */
export const SEALED_REPLY_HEADER = 'x-rrn-sealed-reply';
const SEALED_HEX = /^(?:[0-9a-f]{2}){1,4096}$/;

export const MAX_CHANNEL_REPLY_BYTES = 8 * 1024 * 1024;
export const MAX_PAIR_REPLY_BYTES = 4096;

export type StationHttpReply =
  | {ok: true; body: Uint8Array}
  | {ok: false; kind: 'network'; cause: 'timeout' | 'aborted' | 'failed'}
  | {ok: false; kind: 'redirected'}
  | {ok: false; kind: 'too-large'}
  | {
      ok: false;
      kind: 'refused';
      status: number;
      refusal: StationRefusal | null;
      /** Still sealed, and unchecked. */
      sealed?: Uint8Array;
    };

export interface StationPost {
  url: string;
  contentType: 'application/octet-stream' | 'application/json';
  body: Uint8Array | string;
  timeoutMs: number;
  maxReplyBytes: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export async function postToStation(
  request: StationPost,
): Promise<StationHttpReply> {
  const {signal, timeoutMs} = request;
  if (signal?.aborted) {
    return {ok: false, kind: 'network', cause: 'aborted'};
  }
  const controller = new AbortController();
  // The deadline settles the call itself: React Native's fetch can throw inside
  // its own timer and leave its promise pending, where no abort reaches it.
  let stop!: (cause: 'timeout' | 'aborted') => void;
  const stopped = new Promise<StationHttpReply>(resolve => {
    stop = cause => {
      resolve({ok: false, kind: 'network', cause});
      controller.abort();
    };
  });
  const timer = setTimeout(() => stop('timeout'), timeoutMs);
  const onAbort = () => stop('aborted');
  signal?.addEventListener('abort', onAbort, {once: true});
  try {
    return await Promise.race([exchange(request, controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function exchange(
  request: StationPost,
  signal: AbortSignal,
): Promise<StationHttpReply> {
  try {
    const res = await (request.fetchImpl ?? fetch)(request.url, {
      method: 'POST',
      // A fixed language: the phone's own would tell the station the member's.
      headers: {'Content-Type': request.contentType, 'Accept-Language': 'en'},
      body: request.body as unknown as BodyInit_,
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      return {ok: false, kind: 'redirected'};
    }
    if (!res.ok) {
      const refusal = await refusalOf(res);
      const header = refusal === 'clock-skew' ? res.headers.get(SEALED_REPLY_HEADER) : null;
      return {
        ok: false,
        kind: 'refused',
        status: res.status,
        refusal,
        sealed: header !== null && SEALED_HEX.test(header) ? hexToBytes(header) : undefined,
      };
    }
    const body = await readCapped(res, request.maxReplyBytes);
    return body === null ? {ok: false, kind: 'too-large'} : {ok: true, body};
  } catch {
    return {ok: false, kind: 'network', cause: 'failed'};
  }
}

async function refusalOf(res: Response): Promise<StationRefusal | null> {
  if (res.status === 429 || res.status === 503) {
    return 'busy';
  }
  if (res.status !== 400 && res.status !== 401) {
    return null;
  }
  // The status still stands if the body cannot be read.
  const body = await readCapped(res, MAX_REFUSAL_BYTES).catch(() => null);
  return body === null
    ? null
    : STATION_REFUSAL_BODIES.get(bytesToUtf8(body).trim()) ?? null;
}

async function readCapped(
  res: Response,
  max: number,
): Promise<Uint8Array | null> {
  const blob = await res.blob();
  if (blob.size > max) {
    (blob as Blob & {close?: () => void}).close?.();
    return null;
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

/**
 * Whether the station turned the request away before acting on it, as it does
 * with a 4xx. Not so for a replay: that is also its answer to a request the
 * transport sent twice, and a 401 that does not say why may be one. A busy
 * status (429, 503) can follow a write.
 */
export function turnedAway(
  status: number | undefined,
  refusal: StationRefusal | null | undefined,
): boolean {
  if (status === undefined || (status === 401 && !refusal)) {
    return false;
  }
  return status >= 400 && status < 500 && refusal !== 'busy' && refusal !== 'replayed';
}
