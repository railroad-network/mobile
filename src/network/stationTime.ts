/**
 * The station's clock, as it last signed it in a reply to a request it accepted
 * (ADR-0008 Clarification 2027-01-01). It tells a slow phone from a station whose
 * clock has gone back, when a request is refused for its time.
 */
import {SecureStoreKeys} from '../crypto/constants';
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {bytesToUtf8, utf8ToBytes} from '../crypto/utf8';
import {serialQueue} from './serialQueue';

/** How far apart the station lets the two clocks be. */
const SKEW_SECS = 300;
/** A time nearer than this to the one kept is not worth a write. */
const WORTH_KEEPING_SECS = 60;

export interface ClockRefusal {
  /** When this phone stamped the request, and what the station's clock said. */
  phoneTime: number;
  stationTime: number;
  /** Which one is wrong, where what the station said before shows it. */
  wrong?: 'phone' | 'station';
}

const inTurn = serialQueue();

async function load(store: SecureStore): Promise<Record<string, unknown>> {
  const bytes = await store.load(SecureStoreKeys.STATION_TIMES);
  if (bytes === null) {
    return {};
  }
  try {
    const parsed = JSON.parse(bytesToUtf8(bytes)) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Keeps `time`, from an accepted reply. An earlier one replaces a later: the
 * station took the request, so the two clocks agree on it now.
 */
export function keepStationTime(
  station: string,
  time: number,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  return inTurn(async () => {
    const times = await load(store);
    const kept = times[station];
    if (typeof kept === 'number' && Math.abs(time - kept) <= WORTH_KEEPING_SECS) {
      return;
    }
    await store.save(
      SecureStoreKeys.STATION_TIMES,
      utf8ToBytes(JSON.stringify({...times, [station]: time})),
      {requireBiometric: false},
    );
  });
}

/** What a refusal for the time shows, given the station's time in it. */
export async function clockRefusal(
  station: string,
  phoneTime: number,
  stationTime: number,
  store: SecureStore = getSecureStore(),
): Promise<ClockRefusal> {
  const kept = (await inTurn(() => load(store)).catch(() => ({}) as Record<string, unknown>))[
    station
  ];
  if (typeof kept !== 'number') {
    return {phoneTime, stationTime};
  }
  if (phoneTime < kept - SKEW_SECS) {
    return {phoneTime, stationTime, wrong: 'phone'};
  }
  return stationTime < kept - SKEW_SECS
    ? {phoneTime, stationTime, wrong: 'station'}
    : {phoneTime, stationTime};
}
