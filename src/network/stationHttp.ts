/**
 * The transport is plain HTTP, so anything outside a sealed or signed reply was
 * written by whoever answers at the saved address. None of it is returned as
 * text: a failure is a code, and the words for it are the app's own (ADR-0037).
 *
 * On Android the client behind `fetch` is also configured natively
 * (`StationHttpClient.kt`), which covers what JavaScript cannot: not following
 * redirects, and stopping a reply that unzips without end.
 */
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

export const MAX_CHANNEL_REPLY_BYTES = 8 * 1024 * 1024;
export const MAX_PAIR_REPLY_BYTES = 4096;

export const UNREACHABLE_SENTENCE =
  'Couldn’t reach your station. Connect to it and try again.';
export const TOO_LARGE_SENTENCE =
  'The station’s reply was too large for this phone to accept.';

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
      return {
        ok: false,
        kind: 'refused',
        status: res.status,
        refusal: await refusalOf(res),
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

export function refusalSentence(
  status: number,
  refusal: StationRefusal | null,
): string {
  const notAccepted = 'The station didn’t accept this request. Try again.';
  switch (refusal) {
    case 'clock-skew':
      return 'This phone’s clock and the station’s are more than five minutes apart. Check the date and time on this phone, then try again.';
    case 'not-paired':
      return 'The station didn’t recognise this phone. If it keeps happening, ask the station’s operator whether this phone is still paired.';
    case 'app-outdated':
      return 'This app is too old for this station. Ask the station’s operator for the newer version.';
    case 'busy':
      return 'The station is busy or restarting. Try again in a moment.';
    case 'replayed':
    case 'no-session':
      return notAccepted;
    case null:
      return status === 401
        ? notAccepted
        : `The station refused the request (code ${status}).`;
  }
}
