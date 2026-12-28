/**
 * The mobile↔station pairing handshake (ADR-0008 and its 2026-10-14
 * Clarification; the station's `docs/spec/pairing.md`).
 *
 * The code the operator types authenticates both static keys and one fresh
 * nonce per side, each fixed before the other is revealed: the device commits
 * to its nonce in the start and reveals it only in the finish, after the
 * station's signed offer has fixed the station's. So an offline key search
 * cannot target the code; a substituted key matches it with probability 2^-50
 * per attempt the operator confirms.
 */
import {parseAddress} from '../crypto/address';
import {getRrnCryptoFfi, type PublicKey} from '../crypto/ffi';
import {bytesToHex, hexToBytes} from '../crypto/hex';
import type {Wallet} from '../wallet/Wallet';
import {isValidStationHost, type Station} from './Discovery';

const PAIRING_VERSION = 2;
const START_PATH = '/pair/start';
const FINISH_PATH = '/pair/finish';
const AWAITING_OPERATOR = 'awaiting-operator';
const NONCE_HEX_LEN = 64;
const SIGNATURE_HEX_LEN = 128;

const REQUEST_TIMEOUT_MS = 10_000;

interface StartWire {
  v: typeof PAIRING_VERSION;
  mobile_address: string;
  commitment: string;
  /** Unix seconds; the station refuses a start more than 300 s off its clock. */
  requested_at: number;
  signature: string;
}

interface OfferWire {
  station_address: string;
  station_nonce: string;
  signature: string;
}

interface FinishWire {
  v: typeof PAIRING_VERSION;
  mobile_address: string;
  station_address: string;
  mobile_nonce: string;
  signature: string;
}

interface Committed {
  mobilePk: Uint8Array;
  mobileNonce: Uint8Array;
  commitment: Uint8Array;
}

interface VerifiedOffer {
  stationKey: PublicKey;
  stationNonce: Uint8Array;
}

/** A pairing attempt the station accepted and now holds for its operator. */
export interface PairingSuccess {
  ok: true;
  /**
   * The station's verified bech32m `rrn1…` address, canonicalised from its key.
   * The durable thing to persist (ADR-0008), never the unverified TXT claim.
   */
  stationAddress: string;
  /** The code to show the operator, `XXXXX-XXXXX`, as the core rendered it. */
  code: string;
  /** Where the station was reached, to persist as a reconnect hint. */
  host: string;
  port: number;
}

/** Why a pairing attempt did not produce a code to show. */
export type PairingFailure =
  /** The station could not be reached (offline, wrong host, timed out). */
  | {ok: false; error: 'network'; detail?: string}
  /** The station answered but refused a round (clock skew, expired session, …). */
  | {ok: false; error: 'rejected'; detail: string}
  /** A reply did not have the shape of a pairing answer. */
  | {ok: false; error: 'malformed'}
  /**
   * The offer's signature did not prove the station holds the key behind the
   * address it named, over this device's commitment. Something is answering
   * that cannot prove it is the station.
   */
  | {ok: false; error: 'unverified'}
  /** The station's host is not one this app will dial; nothing was sent. */
  | {ok: false; error: 'invalid-host'}
  /**
   * The offer named a different station than the one discovery advertised.
   */
  | {ok: false; error: 'station-mismatch'}
  /** The station has no commit-then-reveal routes, so it cannot pair with this app. */
  | {ok: false; error: 'station-outdated'};

export type PairingResult = PairingSuccess | PairingFailure;

/** Options for {@link requestPairing}, all injectable for tests. */
export interface RequestPairingOptions {
  /** Unix seconds to stamp the start with. Defaults to now. */
  now?: number;
  /** The `fetch` to use. Defaults to the global. */
  fetchImpl?: typeof fetch;
}

/**
 * Runs both pairing rounds against `station`, signing with `wallet`.
 *
 * Resolves to a {@link PairingSuccess} carrying the code to show. It does
 * **not** persist anything: remembering the station is a separate, deliberate
 * step the user takes once the operator has confirmed (see `pairedStation`).
 * Every network or protocol failure is a typed {@link PairingFailure} so the
 * screen can say what to do about it. It rejects only if signing or a native
 * crypto call throws, which an unlocked wallet is not expected to do; the
 * screen's catch handles that case.
 */
export async function requestPairing(
  station: Station,
  wallet: Wallet,
  options: RequestPairingOptions = {},
): Promise<PairingResult> {
  if (!isValidStationHost(station.host, {allowLoopback: station.origin === 'manual'})) {
    return {ok: false, error: 'invalid-host'};
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const requestedAt = options.now ?? Math.floor(Date.now() / 1000);
  const ffi = getRrnCryptoFfi();

  const mobilePk = wallet.publicKey().toBytes();
  const mobileNonce = ffi.pairingNonce();
  const held: Committed = {
    mobilePk,
    mobileNonce,
    commitment: ffi.pairingCommitment(mobilePk, mobileNonce),
  };

  const start: StartWire = {
    v: PAIRING_VERSION,
    mobile_address: wallet.address,
    commitment: bytesToHex(held.commitment),
    requested_at: requestedAt,
    signature: await signHex(
      wallet,
      ffi.pairingStartSignedBytes(mobilePk, held.commitment, requestedAt),
    ),
  };
  const answer = await post(fetchImpl, station, START_PATH, start);
  if (!answer.ok) {
    return answer;
  }
  if (!isOfferWire(answer.body)) {
    return {ok: false, error: 'malformed'};
  }
  const offer = answer.body;
  if (station.address !== undefined && station.address !== offer.station_address) {
    return {ok: false, error: 'station-mismatch'};
  }
  const verified = verifyOffer(offer, held);
  if (verified === null) {
    return {ok: false, error: 'unverified'};
  }

  const stationPk = verified.stationKey.toBytes();
  const stationAddress = verified.stationKey.toAddress();
  const finish: FinishWire = {
    v: PAIRING_VERSION,
    mobile_address: wallet.address,
    station_address: stationAddress,
    mobile_nonce: bytesToHex(mobileNonce),
    signature: await signHex(
      wallet,
      ffi.pairingFinishSignedBytes(
        stationPk,
        mobilePk,
        held.commitment,
        verified.stationNonce,
        mobileNonce,
      ),
    ),
  };
  const finished = await post(fetchImpl, station, FINISH_PATH, finish);
  if (!finished.ok) {
    return finished;
  }
  if (!isAwaitingOperator(finished.body)) {
    return {ok: false, error: 'malformed'};
  }

  return {
    ok: true,
    stationAddress,
    code: ffi.pairingCode(stationPk, mobilePk, mobileNonce, verified.stationNonce),
    host: station.host,
    port: station.port,
  };
}

async function signHex(wallet: Wallet, message: Uint8Array): Promise<string> {
  return bytesToHex((await wallet.sign(message)).toBytes());
}

function verifyOffer(offer: OfferWire, held: Committed): VerifiedOffer | null {
  const stationKey = parseAddress(offer.station_address);
  if ('error' in stationKey) {
    return null;
  }
  const ffi = getRrnCryptoFfi();
  const stationNonce = hexToBytes(offer.station_nonce);
  const signed = ffi.pairingOfferSignedBytes(
    stationKey.toBytes(),
    held.mobilePk,
    held.commitment,
    stationNonce,
  );
  let verified: boolean;
  try {
    verified = stationKey.verify(signed, ffi.Signature.fromBytes(hexToBytes(offer.signature)));
  } catch {
    verified = false;
  }
  return verified ? {stationKey, stationNonce} : null;
}

type Answer = {ok: true; body: unknown} | PairingFailure;

async function post(
  fetchImpl: typeof fetch,
  station: Station,
  path: string,
  body: StartWire | FinishWire,
): Promise<Answer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetchImpl(`http://${station.host}:${station.port}${path}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    return {ok: false, error: 'network', detail: e instanceof Error ? e.message : String(e)};
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    return {ok: false, error: 'station-outdated'};
  }
  if (!res.ok) {
    const detail = (await safeText(res)).trim();
    return {ok: false, error: 'rejected', detail: detail || `HTTP ${res.status}`};
  }
  try {
    return {ok: true, body: await res.json()};
  } catch {
    return {ok: false, error: 'malformed'};
  }
}

/** Reads a response body as text, never throwing (a body may be absent). */
async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

const HEX = /^[0-9a-fA-F]*$/;

function isHexOfLength(value: unknown, length: number): value is string {
  return typeof value === 'string' && value.length === length && HEX.test(value);
}

function isOfferWire(value: unknown): value is OfferWire {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.station_address === 'string' &&
    isHexOfLength(v.station_nonce, NONCE_HEX_LEN) &&
    isHexOfLength(v.signature, SIGNATURE_HEX_LEN)
  );
}

function isAwaitingOperator(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).status === AWAITING_OPERATOR
  );
}
