/**
 * Per-station push-event cursor for the subscribe long-poll (T1.3.5).
 *
 * The station derives a member's events straight from its append-only log and
 * remembers nothing about delivery — the *phone* holds the cursor. Each subscribe
 * sends it as `last_seen_event_id`, and the station returns only newer events.
 * The cursor is a log seq the station has read up to for this member. After the
 * station is restored from an older backup its log ends before the cursor, which
 * then comes back to that end, and what the restored station appended before it
 * read the request is not pushed. Persisting the cursor through
 * {@link SecureStore} means a restart resumes where it left off, catching up on
 * events that arrived while the app was closed (see the station's `events.rs`).
 *
 * It is not secret (a log position reveals nothing), so it is stored without a
 * biometric gate, like {@link network/stationNonce}. A fresh station (or a lost
 * record) reads as 0, and the station simply returns the member's backlog.
 */
import {SecureStoreKeys} from '../crypto/constants';
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {bytesToUtf8, utf8ToBytes} from '../crypto/utf8';
import {serialQueue} from './serialQueue';

type CursorMap = Record<string, number>;

const serializeCursorWrites = serialQueue();

async function load(store: SecureStore): Promise<CursorMap> {
  const bytes = await store.load(SecureStoreKeys.STATION_CURSORS);
  if (bytes === null) {
    return {};
  }
  try {
    const parsed = JSON.parse(bytesToUtf8(bytes)) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return {};
    }
    // Keep only well-formed integer entries; a corrupt record must not wedge the
    // subscription (worst case is replaying some already-seen events, which the
    // handlers absorb idempotently).
    const out: CursorMap = {};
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

async function persist(map: CursorMap, store: SecureStore): Promise<void> {
  await store.save(SecureStoreKeys.STATION_CURSORS, utf8ToBytes(JSON.stringify(map)), {
    requireBiometric: false,
  });
}

/**
 * The event id to ask the station at `address` from, or 0 if this device has
 * never subscribed (the station then returns the backlog).
 */
export async function getCursor(
  address: string,
  store: SecureStore = getSecureStore(),
): Promise<number> {
  const map = await load(store);
  return map[address] ?? 0;
}

export interface CursorReply {
  sent: number;
  answered: number;
}

/**
 * Stores what the station at `address` answered. A higher cursor advances the
 * stored one. A cursor below the one the request carried means the station's log
 * now ends before it, as after a restore from an older backup, so it is stored
 * too, unless the stored cursor has moved since that request was sent. Any other
 * reply leaves it as it is.
 * Resolves to whether the cursor went back, which is how a restore shows.
 */
export function setCursor(
  address: string,
  {sent, answered}: CursorReply,
  store: SecureStore = getSecureStore(),
): Promise<boolean> {
  return serializeCursorWrites(async () => {
    if (!Number.isSafeInteger(answered) || answered < 0) {
      return false;
    }
    const map = await load(store);
    const stored = map[address] ?? 0;
    const rewinds = answered < sent && stored === sent;
    const advances = answered >= sent && answered > stored;
    if (!rewinds && !advances) {
      return false;
    }
    map[address] = answered;
    await persist(map, store);
    return rewinds;
  });
}

/** Forgets the cursor for `address`. */
export function clearCursor(
  address: string,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  return serializeCursorWrites(async () => {
    const map = await load(store);
    if (!(address in map)) {
      return;
    }
    delete map[address];
    await persist(map, store);
  });
}

/** Forgets every station's cursor, for when another identity takes the phone. */
export function clearCursors(store: SecureStore = getSecureStore()): Promise<void> {
  return serializeCursorWrites(() => store.delete(SecureStoreKeys.STATION_CURSORS));
}
