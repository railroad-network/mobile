/**
 * @format
 */
import {noInquiries} from '../__mocks__/noInquiries';
import {SecureStoreKeys} from '../src/crypto/constants';
import type {SecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {runBackgroundSync} from '../src/network/backgroundSync';
import {unpairStation} from '../src/network/unpair';
import type {PairedStation} from '../src/network/pairedStation';
import {StationClientError, type CaseCard, type MyCases} from '../src/network/StationClient';
import {
  registerNotifier,
  resetNotifierForTests,
  type NotificationContent,
  type Notifier,
} from '../src/notifications/Notifications';
import type {NotificationPrefs} from '../src/notifications/notificationPrefs';
import type {Wallet} from '../src/wallet/Wallet';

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

const HOME: PairedStation = {address: 'rrn1home', host: '10.0.0.5', port: 7500, pairedAt: 1};
const AWAY: PairedStation = {address: 'rrn1away', host: '10.0.0.6', port: 7500, pairedAt: 2};

const DUE = Math.floor(new Date(2027, 0, 1, 14, 30).getTime() / 1000);

function card(case_id: string, overrides: Partial<CaseCard> = {}): CaseCard {
  return {
    case_id,
    kind: 'payment',
    role: 'juror',
    stage: 'jury',
    your_move: 'rule',
    move_by: DUE,
    ends_at: DUE + 86_400,
    outcome: null,
    ...overrides,
  };
}

let store: MemStore;
let station: PairedStation;
let reply: MyCases | Error;
let pages: Record<number, MyCases | 'hangs'>;
let skips: number[];
let calls: string[];
let screen: Map<string, NotificationContent>;
let displayed: NotificationContent[];
let permitted: boolean;

const notifier: Notifier = {
  requestPermission: async () => true,
  ensureChannel: async () => {},
  allowed: async () => permitted,
  display: async content => {
    displayed.push(content);
    // A phone that has notifications blocked drops one without saying so.
    if (permitted) {
      screen.set(content.id, content);
    }
  },
  shown: async id => screen.get(id),
  withdraw: async id => {
    screen.delete(id);
  },
  openPhoneSettings: async () => {},
  neverAsked: async () => false,
};

function prefs(over: Partial<NotificationPrefs> = {}): void {
  store.map.set(
    SecureStoreKeys.NOTIFICATION_PREFS,
    utf8ToBytes(
      JSON.stringify({notificationsEnabled: true, backgroundSyncEnabled: true, kinds: {}, ...over}),
    ),
  );
}

const pass = (
  subscribe = async () => ({lastSeenEventId: 0, events: []}),
  callTimeoutMs?: number,
) =>
  runBackgroundSync({
    callTimeoutMs,
    store,
    notifier,
    loadStations: async () => [station],
    loadCredential: async () => ({address: 'rrn1self'} as unknown as Wallet),
    makeClient: () => ({
      ...noInquiries,
      myCases: async ({skip = 0, signal} = {}) => {
        calls.push('my_cases');
        skips.push(skip);
        if (reply instanceof Error) {
          throw reply;
        }
        const page = pages[skip];
        if (page === 'hangs') {
          return new Promise<MyCases>((_, reject) =>
            signal?.addEventListener('abort', () => reject(new Error('aborted'))),
          );
        }
        return page ?? reply;
      },
      subscribe: async () => {
        calls.push('subscribe');
        return subscribe();
      },
    }),
  });

const asks = (...cards: CaseCard[]) => {
  reply = {cards, more: 0};
};

const shown = () => [...screen.values()].map(n => `${n.title} | ${n.body}`);
const alerts = () => displayed.filter(n => n.quiet !== true);

beforeEach(() => {
  store = new MemStore();
  prefs();
  station = HOME;
  asks();
  pages = {};
  skips = [];
  calls = [];
  screen = new Map();
  displayed = [];
  permitted = true;
});

test('the pass asks once, before it subscribes', async () => {
  await pass();
  expect(calls).toEqual(['my_cases', 'subscribe']);
});

test('one notification says that a case needs the member, and by when, and no more', async () => {
  asks(card('aa'));
  await pass();
  expect(shown()).toEqual([
    'A case needs you | By Fri, Jan 1 at 14:30. Open the app to see it.',
  ]);
});

test('several cases share it, dated by the soonest', async () => {
  asks(card('aa', {move_by: DUE}), card('bb', {move_by: DUE + 86_400, your_move: 'vote'}));
  await pass();
  expect(shown()).toEqual([
    'Cases need you | The first by Fri, Jan 1 at 14:30. Open the app to see them.',
  ]);
});

test('it is shown before a subscribe that never answers is given up on', async () => {
  asks(card('aa'));
  await pass(async () => {
    throw new StationClientError('unreachable', 'Aborted');
  });
  expect(displayed).toHaveLength(1);
});

test('the same cases are not announced again, whatever their date or stage', async () => {
  asks(card('aa'));
  await pass();
  asks(card('aa', {stage: 'ruled'}));
  await pass();
  expect(displayed).toHaveLength(1);
});

test('a date the station moves is corrected without a second alert', async () => {
  asks(card('aa'));
  await pass();
  asks(card('aa', {move_by: DUE + 86_400}));
  await pass();
  expect(shown()).toEqual([
    'A case needs you | By Sat, Jan 2 at 14:30. Open the app to see it.',
  ]);
  expect(alerts()).toHaveLength(1);
});

test('a new move replaces it under the same id', async () => {
  asks(card('aa'));
  await pass();
  asks(card('aa', {your_move: 'vote', move_by: DUE + 86_400}));
  await pass();
  expect(alerts()).toHaveLength(2);
  expect(screen.size).toBe(1);
  expect(shown()[0]).toContain('By Sat, Jan 2');
});

test('a case that no longer asks is taken out of it', async () => {
  asks(card('aa'), card('bb', {move_by: DUE + 86_400}));
  await pass();
  asks(card('bb', {move_by: DUE + 86_400}));
  await pass();
  expect(shown()).toEqual([
    'A case needs you | By Sat, Jan 2 at 14:30. Open the app to see it.',
  ]);
  expect(alerts()).toHaveLength(1);
});

test('a notification the member cleared is not brought back by a case ending', async () => {
  asks(card('aa'), card('bb'));
  await pass();
  screen.clear();
  asks(card('bb'));
  await pass();
  expect(screen.size).toBe(0);
});

test('it is removed when nothing is asked', async () => {
  asks(card('aa'));
  await pass();
  asks(card('aa', {your_move: null, move_by: null, stage: 'closed', outcome: 'stood'}));
  await pass();
  expect(screen.size).toBe(0);
});

test('a card pushed past the station’s limit is not announced again', async () => {
  asks(card('aa'));
  await pass();
  reply = {cards: [card('bb')], more: 1};
  await pass();
  asks(card('aa'), card('bb'));
  await pass();
  expect(alerts()).toHaveLength(2);
});

test.each([
  ['a station that cannot be reached', new StationClientError('unreachable', 'timeout')],
  ['an older station', new StationClientError('method-error', 'not available', -32601)],
  ['a replica', new StationClientError('method-error', 'read-replica', -32010)],
])('%s changes nothing', async (_, error) => {
  asks(card('aa'));
  await pass();
  reply = error;
  await pass();
  expect(screen.size).toBe(1);
  expect(calls.filter(c => c === 'subscribe')).toHaveLength(2);
  asks(card('aa'));
  await pass();
  expect(displayed).toHaveLength(1);
});

test('what was announced is kept for each station', async () => {
  asks(card('aa'));
  await pass();
  screen.clear();
  station = AWAY;
  await pass();
  expect(alerts()).toHaveLength(2);
});

test.each([
  ['nothing asked', []],
  ['a later date', [card('bb', {move_by: DUE + 10 * 86_400})]],
])(
  'after a look at another station with %s, this one is said again',
  async (_, there) => {
    asks(card('aa'));
    await pass();
    station = AWAY;
    asks(...there);
    await pass();
    station = HOME;
    asks(card('aa'));
    await pass();
    expect(shown()).toEqual([
      'A case needs you | By Fri, Jan 1 at 14:30. Open the app to see it.',
    ]);
  },
);

test('with notifications blocked on the phone a case is announced once they are allowed', async () => {
  permitted = false;
  asks(card('aa'));
  await pass();
  permitted = true;
  await pass();
  expect(screen.size).toBe(1);
});

test('with notifications off the station is not asked and nothing stays shown', async () => {
  asks(card('aa'));
  await pass();
  calls = [];
  prefs({notificationsEnabled: false});
  await pass();
  expect(calls).toEqual(['subscribe']);
  expect(screen.size).toBe(0);

  prefs();
  await pass();
  expect(screen.size).toBe(1);
});

test('with background sync off a wake removes it', async () => {
  asks(card('aa'));
  await pass();
  prefs({backgroundSyncEnabled: false});
  await pass();
  expect(screen.size).toBe(0);
});

test('unpairing a station takes the notification down and forgets its cases', async () => {
  asks(card('aa'));
  await pass();
  registerNotifier(notifier);
  try {
    await unpairStation(HOME.address, () => {}, store);
  } finally {
    resetNotifierForTests();
  }
  expect(screen.size).toBe(0);
  prefs();
  await pass();
  expect(displayed).toHaveLength(2);
});

test('unpairing another station leaves the cases of this one to be said again', async () => {
  asks(card('aa'));
  await pass();
  registerNotifier(notifier);
  try {
    await unpairStation(AWAY.address, () => {}, store);
  } finally {
    resetNotifierForTests();
  }
  prefs();
  await pass();
  expect(screen.size).toBe(1);
});

const idle = card('zz', {your_move: null, move_by: null, stage: 'closed', outcome: 'stood'});

test('every card that asks is read, and no further', async () => {
  pages = {
    0: {cards: [card('aa')], more: 2},
    1: {cards: [card('bb'), idle], more: 7},
  };
  await pass();
  expect(skips).toEqual([0, 1]);
  expect(shown()).toEqual([
    'Cases need you | The first by Fri, Jan 1 at 14:30. Open the app to see them.',
  ]);
});

test('a case that moved between pages is not announced as new', async () => {
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('bb')], more: 0}};
  await pass();
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('cc')], more: 0}};
  await pass();
  expect(alerts()).toHaveLength(2);
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('bb')], more: 0}};
  await pass();
  expect(alerts()).toHaveLength(2);
});

test('a case two reads in a row do not list is new when it comes back', async () => {
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('bb')], more: 0}};
  await pass();
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('cc')], more: 0}};
  await pass();
  await pass();
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('bb')], more: 0}};
  await pass();
  expect(alerts()).toHaveLength(3);
});

test('what was read within the time limit is said, and nothing else is forgotten', async () => {
  pages = {0: {cards: [card('aa')], more: 1}, 1: {cards: [card('bb')], more: 0}};
  await pass();
  screen.clear();
  displayed = [];
  pages = {0: {cards: [card('aa'), card('cc')], more: 1}, 2: 'hangs'};

  await pass(undefined, 20);
  expect(alerts()).toHaveLength(1);
  expect(calls.filter(c => c === 'subscribe')).toHaveLength(2);

  pages = {0: {cards: [card('aa'), card('bb')], more: 0}};
  await pass();
  expect(alerts()).toHaveLength(1);
});
