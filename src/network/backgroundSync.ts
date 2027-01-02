/**
 * One background drain pass (T1.3.6).
 *
 * Invoked by the OS background-fetch scheduler (see {@link registerBackgroundFetch})
 * while the app is backgrounded or killed. It authenticates with the opt-in
 * background credential (there is no in-memory wallet in a headless process),
 * asks which cases need the member, then pulls any events the paired station has
 * queued since this device's cursor, and raises a local notification for each
 * one the user's preferences allow — then stores the cursor and returns. Unlike
 * the foreground loop ({@link stationSubscription}) it does exactly one short
 * pass: a background task has a tight, OS-imposed budget, so each wait is capped
 * and an idle station simply yields nothing this time.
 *
 * A pass also removes a background key that has nothing to do: with the switch
 * off, or with no station paired.
 *
 * Every dependency is injectable so the drain is unit-testable without native
 * modules, a real wallet, or a real station.
 */
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {getNotifier, type Notifier} from '../notifications/Notifications';
import {readInquiryNews} from '../marketplace/inquiryNews';
import {announceCases, retractAllCases} from '../notifications/caseNotification';
import {
  announceInquiries,
  unannounceInquiries,
} from '../notifications/inquiryNotification';
import {buildEventNotification} from '../notifications/eventNotification';
import {getPrefs} from '../notifications/notificationPrefs';
import {
  clearCredentialIfOff,
  disableBackgroundSync,
  loadBackgroundCredential,
} from './backgroundCredential';
import {
  chooseActiveStation,
  getActiveStationAddress,
  loadPairedStations,
  type PairedStation,
} from './pairedStation';
import {forgetRestoredStation} from '../ledger/walletMemory';
import {readCases} from './readCases';
import {getCursor, setCursor} from './stationCursor';
import {
  StationClient,
  type MyCases,
  type StationEvent,
  type StationInquiryThread,
  type StationMyInquiryRow,
} from './StationClient';
import type {Wallet} from '../wallet/Wallet';

/** The subset of {@link StationClient} the drain uses. */
export interface SubscribeClient {
  myCases(options?: {skip?: number; signal?: AbortSignal}): Promise<MyCases>;
  myInquiries(options?: {signal?: AbortSignal}): Promise<{inquiries: StationMyInquiryRow[]}>;
  inquiryThread(
    inquiryId: string,
    options?: {signal?: AbortSignal},
  ): Promise<StationInquiryThread>;
  subscribe(
    lastSeenEventId: number,
    options?: {signal?: AbortSignal},
  ): Promise<{lastSeenEventId: number; events: StationEvent[]}>;
}

/** Injectable seams; all default to the real modules. */
export interface BackgroundSyncDeps {
  store?: SecureStore;
  /** The notification backend (defaults to the registered notifier). */
  notifier?: Notifier | null;
  /** Loads the background signing wallet. */
  loadCredential?: (store: SecureStore) => Promise<Wallet | null>;
  /** Loads the paired stations. Defaults to the ones in {@link store}. */
  loadStations?: () => Promise<PairedStation[]>;
  /** Builds a client for a wallet + station address. */
  makeClient?: (wallet: Wallet, address: string) => SubscribeClient;
  callTimeoutMs?: number;
  /** External abort (e.g. the OS reclaiming the task). */
  signal?: AbortSignal;
}

const THREADS_PER_PASS = 5;

/** Default cap on each call's wait — short, to fit a background budget. */
const DEFAULT_TIMEOUT_MS = 8_000;

/** The outcome of a drain pass, for logging/tests. */
export interface BackgroundSyncResult {
  /** Why the pass did nothing, or `null` if it ran. */
  skipped:
    | 'disabled'
    | 'no-credential'
    | 'no-station'
    | 'no-active-station'
    | 'error'
    | null;
  /** Events received this pass. */
  received: number;
  /** Notifications displayed this pass. */
  notified: number;
}

async function capped<T>(
  call: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<T> {
  // NOTE: JS timers are throttled/suspended in the background execution
  // context, so this setTimeout is unreliable there — the real bounds are the
  // station's own subscribe hold (≤30s, returns a heartbeat) and the OS task
  // budget (which finishes and reschedules the job).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, {once: true});
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Runs one background drain pass. Never throws — a background task must always
 * finish cleanly — so failures resolve with `skipped: 'error'`.
 */
export async function runBackgroundSync(deps: BackgroundSyncDeps = {}): Promise<BackgroundSyncResult> {
  const store = deps.store ?? getSecureStore();
  const notifier = deps.notifier !== undefined ? deps.notifier : getNotifier();
  const loadCredential = deps.loadCredential ?? loadBackgroundCredential;
  const loadStations = deps.loadStations ?? (() => loadPairedStations(store));
  const makeClient =
    deps.makeClient ?? ((wallet, address) => new StationClient(wallet, address));
  const callTimeoutMs = deps.callTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const prefs = await getPrefs(store);
    if (!prefs.backgroundSyncEnabled) {
      await clearCredentialIfOff(store);
      await retractAllCases(notifier, store);
      await unannounceInquiries(notifier, store);
      return {skipped: 'disabled', received: 0, notified: 0};
    }

    // The key is opened only once there is a station to use it on.
    const choice = chooseActiveStation(await loadStations(), await getActiveStationAddress(store));
    if (choice.kind === 'needsChoice') {
      return {skipped: 'no-active-station', received: 0, notified: 0};
    }
    if (choice.kind === 'none') {
      await disableBackgroundSync(store);
      await retractAllCases(notifier, store);
      await unannounceInquiries(notifier, store);
      return {skipped: 'no-station', received: 0, notified: 0};
    }
    const {station} = choice;

    const wallet = await loadCredential(store);
    if (wallet === null) {
      // Not provisioned, or the keychain will not release it.
      return {skipped: 'no-credential', received: 0, notified: 0};
    }

    const client = makeClient(wallet, station.address);
    const lastSeen = await getCursor(station.address, store);

    const stillPaired = async () =>
      (await loadStations()).some(s => s.address === station.address);

    // Asked before subscribe, which a quiet station holds past the time a pass
    // has.
    if (notifier !== null) {
      if (prefs.notificationsEnabled) {
        // No answer leaves what is shown and remembered. Neither that nor a
        // notification that fails stops the events below.
        // Cases and conversations share one wait, ahead of the payment events.
        const askedAt = Date.now();
        const cases = await capped(
          signal => readCases(client, {signal}),
          callTimeoutMs,
          deps.signal,
        ).catch(() => undefined);
        if (cases !== undefined && (await stillPaired())) {
          await announceCases(cases, station.address, notifier, store).catch(() => {});
        }
        const left = callTimeoutMs - (Date.now() - askedAt);
        const news =
          left <= 0
            ? undefined
            : await capped(
                async signal =>
                  readInquiryNews(
                    (await client.myInquiries({signal})).inquiries,
                    id => client.inquiryThread(id, {signal}),
                    station.address,
                    wallet.address,
                    store,
                    {limit: THREADS_PER_PASS, signal},
                  ),
                left,
                deps.signal,
              ).catch(() => undefined);
        if (news !== undefined && (await stillPaired())) {
          await announceInquiries(
            news,
            station.address,
            notifier,
            store,
            Math.floor(Date.now() / 1000),
          ).catch(() => {});
        }
      } else {
        await retractAllCases(notifier, store).catch(() => {});
        await unannounceInquiries(notifier, store).catch(() => {});
      }
    }

    const {events, lastSeenEventId: newCursor} = await capped(
      signal => client.subscribe(lastSeen, {signal}),
      callTimeoutMs,
      deps.signal,
    );

    if (!(await stillPaired())) {
      return {skipped: 'no-station', received: 0, notified: 0};
    }

    let notified = 0;
    if (notifier !== null) {
      const due = events.flatMap(event => buildEventNotification(event, prefs) ?? []);
      // Android drops a blocked notification without an error. The cursor
      // stays, so that a later pass is given these events again.
      if (due.length > 0 && !(await notifier.allowed())) {
        return {skipped: null, received: events.length, notified: 0};
      }
      for (const content of due) {
        await notifier.display(content);
        notified += 1;
      }
    }

    const cursor = {sent: lastSeen, answered: newCursor};
    if (await setCursor(station.address, cursor, store)) {
      forgetRestoredStation(station.address);
    }
    return {skipped: null, received: events.length, notified};
  } catch {
    // Any failure (unreachable station, aborted wait, malformed reply) ends the
    // pass quietly; the cursor is untouched so the next wake retries.
    return {skipped: 'error', received: 0, notified: 0};
  }
}
