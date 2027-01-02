/**
 * @format
 */
import type {SecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {SecureStoreKeys} from '../src/crypto/constants';
import type {Notifier, NotificationContent} from '../src/notifications/Notifications';
import {runBackgroundSync, type SubscribeClient} from '../src/network/backgroundSync';
import type {StationInquiryThread, StationMyInquiryRow} from '../src/network/StationClient';
import type {PairedStation} from '../src/network/pairedStation';
import type {Wallet} from '../src/wallet/Wallet';
import {allInquiryMarks, markInquirySeen, readInquiryNews} from '../src/marketplace/inquiryNews';
import {forgetInquiries} from '../src/notifications/inquiryNotification';
import {unpairStation} from '../src/network/unpair';
import {addPairedStation} from '../src/network/pairedStation';
import {registerNotifier, resetNotifierForTests} from '../src/notifications/Notifications';

class MemStore implements SecureStore {
  readonly map = new Map<string, Uint8Array>();
  async save(key: string, value: Uint8Array): Promise<void> {
    this.map.set(key, value);
  }
  async load(key: string): Promise<Uint8Array | null> {
    return this.map.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async has(key: string): Promise<boolean> {
    return this.map.has(key);
  }
}

const SELF = 'rrn1selfaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'rrn1otheraaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
const station: PairedStation = {address: 'rrn1station', host: '10.0.0.5', port: 7500, pairedAt: 1};

function inquiry(writers: string[], at = now() - 60) {
  const row: StationMyInquiryRow = {
    inquiry_id: 'inq',
    listing_id: 'lst',
    listing_title: 'Seed potatoes',
    role: 'provider',
    counterparty: OTHER,
    state: 'open',
    last_sender: writers[writers.length - 1] ?? OTHER,
    last_activity_at: at,
  };
  const thread = {
    inquiry_id: 'inq',
    listing_title: 'Seed potatoes',
    buyer: OTHER,
    provider: SELF,
    initial_message: 'are they certified?',
    opened_at: at - 100,
    messages: writers.map((sender, i) => ({sender, body: 'private words', sent_at: at - writers.length + i + 1})),
    state: 'open',
    last_activity_at: at,
  } as unknown as StationInquiryThread;
  return {row, thread};
}

function phone() {
  const store = new MemStore();
  store.map.set(
    SecureStoreKeys.NOTIFICATION_PREFS,
    utf8ToBytes(JSON.stringify({notificationsEnabled: true, backgroundSyncEnabled: true, kinds: {}})),
  );
  const shown: NotificationContent[] = [];
  const withdrawn: string[] = [];
  const notifier: Notifier = {
    requestPermission: async () => true,
    ensureChannel: async () => {},
    display: async c => {
      shown.push(c);
    },
    allowed: async () => true,
    shown: async () => undefined,
    withdraw: async id => {
      withdrawn.push(id);
    },
    openPhoneSettings: async () => {},
    neverAsked: async () => false,
  };
  let served = inquiry([]);
  const client: SubscribeClient = {
    myCases: async () => ({cards: [], more: 0}),
    subscribe: async () => ({lastSeenEventId: 0, events: []}),
    myInquiries: async () => ({inquiries: [served.row]}),
  };
  const sync = (next: ReturnType<typeof inquiry>, at: PairedStation = station) => {
    served = next;
    return runBackgroundSync({
      store,
      notifier,
      loadCredential: async () => ({address: SELF}) as unknown as Wallet,
      loadStations: async () => [at],
      makeClient: () => client,
    });
  };
  const alerts = () => shown.filter(c => c.id === 'inquiry-inq');
  return {sync, alerts, withdrawn, store, notifier, client};
}

test('a message from the other side is announced once, by address and in no words of theirs', async () => {
  const {sync, alerts} = phone();
  const theirs = inquiry([OTHER]);
  await sync(theirs);
  await sync(theirs);

  expect(alerts()).toHaveLength(1);
  expect(alerts()[0].title).toBe('rrn1other…aaaaa');
  expect(JSON.stringify(alerts())).not.toContain('private words');
  expect(JSON.stringify(alerts())).not.toContain('Seed potatoes');
});

test('the member’s own message is not announced', async () => {
  const {sync, alerts} = phone();
  await sync(inquiry([SELF]));
  expect(alerts()).toHaveLength(0);
});

test('a later message from the other side is announced again', async () => {
  const {sync, alerts} = phone();
  await sync(inquiry([], now() - 500));
  await sync(inquiry([SELF, OTHER], now() - 10));
  expect(alerts()).toHaveLength(2);
});

test('a conversation is warned about once, a day before it closes for quiet', async () => {
  const young = phone();
  await young.sync(inquiry([SELF], now() - 5 * DAY));
  expect(young.alerts()).toHaveLength(0);

  const {sync, alerts} = phone();

  const late = inquiry([SELF], now() - 6 * DAY - 60);
  await sync(late);
  await sync(late);
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0].body).toContain('closes');
});

test('a conversation that has closed takes its notification with it', async () => {
  const {sync, withdrawn} = phone();
  const open = inquiry([OTHER]);
  await sync(open);
  await sync({...open, row: {...open.row, state: 'closed'}});
  expect(withdrawn).toContain('inquiry-inq');
});

test('a thread opened while the list was being read stays seen', async () => {
  const {sync, alerts, store, client} = phone();
  await sync(inquiry([], now() - 500));
  const listed = inquiry([OTHER], now() - 10);
  jest.spyOn(client, 'myInquiries').mockImplementationOnce(async () => {
    await markInquirySeen(inquiry([OTHER, OTHER], now() - 5).thread, station.address, SELF, store);
    return {inquiries: [listed.row]};
  });
  await sync(listed);
  expect(alerts()).toHaveLength(1);
  expect((await allInquiryMarks(store))[station.address]?.inq?.seen).toBe(true);
});

test('a reply stamped by a slower phone than one’s own is still announced', async () => {
  const {sync, alerts} = phone();
  // Each message carries its writer's clock, so a later one can read as earlier.
  await sync(inquiry([SELF], now() - 60));
  await sync(inquiry([SELF, OTHER], now() - 180));
  expect(alerts()).toHaveLength(1);
});

test('an answer that leaves the time as it was is still announced', async () => {
  const {sync, alerts} = phone();
  const at = now() - 60;
  await sync(inquiry([SELF], at));
  // The station gives no time earlier than the opening, so a reply stamped before
  // it changes only who wrote last.
  await sync(inquiry([SELF, OTHER], at));
  expect(alerts()).toHaveLength(1);
});

test('a station that does not say who wrote last has no conversation called new', async () => {
  const {sync, alerts} = phone();
  const theirs = inquiry([OTHER]);
  delete theirs.row.last_sender;
  await sync(theirs);
  expect(alerts()).toHaveLength(0);
});

const second: PairedStation = {address: 'rrn1second', host: '10.0.0.6', port: 7500, pairedAt: 2};

test('unpairing one station leaves what was seen at another', async () => {
  const {store, notifier} = phone();
  await addPairedStation(station, store);
  await addPairedStation(second, store);
  await markInquirySeen(inquiry([OTHER]).thread, second.address, SELF, store);
  registerNotifier(notifier);
  try {
    await unpairStation(station.address, () => {}, store);
  } finally {
    resetNotifierForTests();
  }
  expect((await allInquiryMarks(store))[second.address]?.inq?.seen).toBe(true);
});

test('a pass for another station takes down what was said of the first', async () => {
  const {sync, withdrawn} = phone();
  await sync(inquiry([OTHER]));
  const other = inquiry([SELF]);
  await sync(
    {row: {...other.row, inquiry_id: 'elsewhere'}, thread: {...other.thread, inquiry_id: 'elsewhere'}},
    second,
  );
  expect(withdrawn).toContain('inquiry-inq');
});

test('the read of one pass can be given up on', async () => {
  const {sync, client} = phone();
  const listing = jest.spyOn(client, 'myInquiries');
  await sync(inquiry([OTHER]));
  expect(listing).toHaveBeenCalledWith({signal: expect.anything()});
});

test('an alert is taken down even after the inbox noticed a newer message', async () => {
  const {sync, withdrawn, store, notifier} = phone();
  await sync(inquiry([OTHER], now() - 500));
  const newer = inquiry([OTHER, OTHER], now() - 10);
  await readInquiryNews(async () => [newer.row], station.address, SELF, store);
  await forgetInquiries(notifier, store);
  expect(withdrawn).toContain('inquiry-inq');
});
