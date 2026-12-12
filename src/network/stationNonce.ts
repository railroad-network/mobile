/**
 * Per-station request nonces for the authenticated channel (ADR-0008).
 *
 * Every request a mobile sends over the channel carries a nonce that must be
 * **strictly greater** than the last the station saw from it; the station
 * rejects anything else as a replay. The station never lowers that high-water
 * mark, on re-pair or after an unpair (ADR-0008 Clarification, Part B), so the
 * device must never restart below it either, even after a restore, a recovery,
 * or a factory reset wiped its own counter. Each nonce is therefore
 * `max(last + 1, Unix time in milliseconds)`: a device that lost its counter
 * jumps straight above any mark it set before, with no extra round trip.
 */
import {SecureStoreKeys} from '../crypto/constants';
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {bytesToUtf8, utf8ToBytes} from '../crypto/utf8';

/** The stored shape: station address → highest nonce sent. */
type NonceMap = Record<string, number>;

async function load(store: SecureStore): Promise<NonceMap> {
  const bytes = await store.load(SecureStoreKeys.STATION_NONCES);
  if (bytes === null) {
    return {};
  }
  try {
    const parsed = JSON.parse(bytesToUtf8(bytes)) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return {};
    }
    // Keep only well-formed integer entries; a corrupt record must not wedge
    // sending (worst case a nonce is re-tried and the station refuses it once).
    const out: NonceMap = {};
    for (const [addr, n] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) {
        out[addr] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function persist(map: NonceMap, store: SecureStore): Promise<void> {
  await store.save(SecureStoreKeys.STATION_NONCES, utf8ToBytes(JSON.stringify(map)), {
    requireBiometric: false,
  });
}

/**
 * The tail of the serialization chain. Every nonce mutation appends to it, so an
 * operation's load→modify→persist runs to completion before the next one starts,
 * even when callers overlap. A rejected op does not poison the chain: the `catch`
 * keeps the tail resolved so later reservations still proceed.
 */
let queue: Promise<unknown> = Promise.resolve();

function withLock<T>(op: () => Promise<T>): Promise<T> {
  const run = queue.then(op, op);
  // Keep the chain alive regardless of this op's outcome; the caller still sees
  // the real result/rejection through `run`.
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Reserves and returns the next nonce for the station at `address`,
 * `max(last + 1, now())`, persisting it **before** the caller sends the request.
 */
export function nextNonce(
  address: string,
  store: SecureStore = getSecureStore(),
  now: () => number = Date.now,
): Promise<number> {
  return withLock(async () => {
    const map = await load(store);
    const next = Math.max((map[address] ?? 0) + 1, now());
    if (!Number.isSafeInteger(next)) {
      throw new Error(`station nonce ${next} is not a safe integer`);
    }
    map[address] = next;
    await persist(map, store);
    return next;
  });
}

/**
 * Forgets the nonce counter for `address` — called when unpairing, so a later
 * re-pair starts the window cleanly from 1 (matching the station's reset).
 */
export function clearNonce(
  address: string,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  return withLock(async () => {
    const map = await load(store);
    if (!(address in map)) {
      return;
    }
    delete map[address];
    await persist(map, store);
  });
}
