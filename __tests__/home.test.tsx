/**
 * @format
 *
 * Wallet home (T1.2.4). Drives the real Home screen over mocked ledger hooks and
 * asserts the acceptance behaviours: it renders balance + recent activity,
 * tapping an activity row opens the transaction detail, the empty state shows
 * when there is no activity, the offline banner + indicator appear when the
 * station is unreachable, and the quick actions / "See all" navigate.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do); the RN
 * testing libraries don't render cleanly against React 19 here.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {Home} from '../src/screens/main/Home';
import {
  noteReachable,
  reportPass,
  resetReachability,
} from '../src/network/connectivityStore';
import type {Transaction} from '../src/ledger';

// --- Mocked ledger hooks (keep format/stateBadge/types real) ----------------

interface Query<T> {
  data: T | undefined;
  isLoading: boolean;
}

const mockIdentity: Query<{address: string; nickname?: string; community?: string}> = {} as any;
const mockBalance: Query<{centi: number}> = {} as any;
const mockActivity: Query<Transaction[]> = {} as any;
const mockInbox: Query<Transaction[]> = {} as any;
let mockConnectivity: {level: string; isOffline: boolean; isConnecting: boolean};
const mockRefresh = jest.fn(async () => {});

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => mockIdentity,
  useBalance: () => mockBalance,
  useActivity: () => mockActivity,
  useInbox: () => mockInbox,
  useConnectivity: () => mockConnectivity,
  useRefreshLedger: () => mockRefresh,
  useMyCases: () => ({data: {cards: [], more: 0}, error: null, isError: false}),
  useRefreshCases: () => () => {},
  useEmergencies: () => ({data: undefined, error: null}),
}));

// Home has no NavigationContainer in these tests; run the focus effect as a
// plain mount effect, matching the Settings screen test.
jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, [])};
});

let mockNicknames: Record<string, string> = {};
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: () => Promise.resolve(mockNicknames),
}));

// The recovery nudge reads the persisted config; `null` = not set up. Tests set
// this before rendering.
let mockRecoveryConfig: unknown = null;
jest.mock('../src/wallet/recoveryConfig', () => ({
  loadRecoveryConfig: () => Promise.resolve(mockRecoveryConfig),
}));

let mockPrefs: Record<string, unknown>;
const mockDismiss = jest.fn(async () => ({...mockPrefs, blockedNoticeDismissed: true}));
jest.mock('../src/notifications/notificationPrefs', () => ({
  ...jest.requireActual('../src/notifications/notificationPrefs'),
  getPrefs: async () => mockPrefs,
  setBlockedNoticeDismissed: () => mockDismiss(),
}));
let mockAllowed: boolean;
const mockOpenSettings = jest.fn(async () => {});
jest.mock('../src/notifications/Notifications', () => ({
  getNotifier: () => ({
    allowed: async () => mockAllowed,
    neverAsked: async () => false,
    openPhoneSettings: mockOpenSettings,
  }),
}));

// The "pair a station" prompt reads the active station; default to one paired
// (so the normal data-bearing states render). Individual tests override it.
let mockActiveStation: {station: unknown; isLoading: boolean; needsChoice: boolean} = {
  station: {address: 'rrn1station', host: 'h', port: 7500, pairedAt: 1},
  isLoading: false,
  needsChoice: false,
};
jest.mock('../src/network/useStation', () => ({
  useActiveStation: () => mockActiveStation,
}));

// --- Fixtures ---------------------------------------------------------------

const IDENTITY = {
  address: 'rrn1q9f2c8x7v3k0p4m6w2j5h8n1d4s7a0zqr',
  nickname: 'asa_wren',
  community: 'Blue Ridge Collective',
};

function txns(): Transaction[] {
  return [
    {
      id: 'tx_7b21', counterparty: 'dr_sarah', counterpartyAddress: 'rrn1qsarah',
      direction: 'out', amountCenti: -300, memo: 'General consultation',
      state: 'window', timestamp: Math.floor(Date.now() / 1000) - 7200,
    },
    {
      id: 'tx_8f3a', counterparty: 'valley_farm', counterpartyAddress: 'rrn1qvalley',
      direction: 'in', amountCenti: 800, memo: 'Grain — 2 sacks',
      state: 'settled', timestamp: Math.floor(Date.now() / 1000) - 72000,
    },
  ];
}

// --- Harness ----------------------------------------------------------------

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderHome(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <Home navigation={navigation} route={{} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}

const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text),
  ).length > 0;

const button = (r: Renderer, name: string): Instance =>
  r.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );

async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockNicknames = {};
  Object.assign(mockIdentity, {data: IDENTITY, isLoading: false});
  Object.assign(mockBalance, {data: {centi: 2400}, isLoading: false});
  Object.assign(mockActivity, {data: txns(), isLoading: false});
  Object.assign(mockInbox, {data: [], isLoading: false});
  mockConnectivity = {level: 'mesh', isOffline: false, isConnecting: false};
  mockPrefs = {notificationsEnabled: true, backgroundSyncEnabled: true, kinds: {}};
  mockAllowed = true;
  mockActiveStation = {
    station: {address: 'rrn1station', host: 'h', port: 7500, pairedAt: 1},
    isLoading: false,
    needsChoice: false,
  };
  // Default: recovery already set up, so the nudge stays hidden in tests that
  // don't care about it.
  mockRecoveryConfig = {
    originalAddress: 'rrn1qme',
    threshold: 2,
    total: 3,
    holders: [],
    createdAt: 1,
  };
});

test('renders the member, balance, and recent activity', async () => {
  const r = await renderHome();
  expect(hasText(r, 'asa_wren')).toBe(true);
  expect(hasText(r, 'Blue Ridge Collective')).toBe(true);
  expect(hasText(r, '24.00')).toBe(true); // balance, no leading sign
  expect(hasText(r, 'General consultation')).toBe(true);
  expect(hasText(r, 'Grain — 2 sacks')).toBe(true);
  // Signed activity amounts.
  expect(hasText(r, '−3.00')).toBe(true);
  expect(hasText(r, '+8.00')).toBe(true);
});

test('tapping an activity row opens its transaction detail', async () => {
  const navigation = nav();
  const r = await renderHome(navigation);
  await press(button(r, 'General consultation'));
  expect(navigation.navigate).toHaveBeenCalledWith('TransactionDetail', {id: 'tx_7b21'});
});

test('the quick actions navigate to Send and Receive', async () => {
  const navigation = nav();
  const r = await renderHome(navigation);
  await press(button(r, 'Send'));
  await press(button(r, 'Request'));
  expect(navigation.navigate).toHaveBeenCalledWith('Send');
  expect(navigation.navigate).toHaveBeenCalledWith('Receive');
});

test('"See all" jumps to the History tab', async () => {
  const navigation = nav();
  const r = await renderHome(navigation);
  await press(button(r, 'See all activity'));
  expect(navigation.navigate).toHaveBeenCalledWith('History');
});

test('shows the bootstrap-grace banner while the community is in grace (T1.8.6)', async () => {
  Object.assign(mockIdentity, {
    data: {...IDENTITY, bootstrap: {inGrace: true, established: 1, threshold: 3}},
    isLoading: false,
  });
  const r = await renderHome();
  expect(hasText(r, 'New community — in bootstrap grace')).toBe(true);
  expect(hasText(r, 'Until 3 members build up standing')).toBe(true);
});

test('hides the grace banner once grace has ended', async () => {
  Object.assign(mockIdentity, {
    data: {...IDENTITY, bootstrap: {inGrace: false, established: 3, threshold: 3}},
    isLoading: false,
  });
  const r = await renderHome();
  expect(hasText(r, 'bootstrap grace')).toBe(false);
});

test('shows the empty state when there is no activity', async () => {
  Object.assign(mockActivity, {data: [], isLoading: false});
  const r = await renderHome();
  expect(hasText(r, 'No transactions yet')).toBe(true);
  expect(hasText(r, 'Send or receive Commons to get started')).toBe(true);
});

test('shows a loading state while activity is fetching', async () => {
  Object.assign(mockActivity, {data: undefined, isLoading: true});
  const r = await renderHome();
  expect(hasText(r, 'Loading your activity')).toBe(true);
});

test('shows the offline banner and indicator when the station is unreachable', async () => {
  mockConnectivity = {level: 'offline', isOffline: true, isConnecting: false};
  const r = await renderHome();
  expect(hasText(r, 'You’re offline')).toBe(true);
  expect(hasText(r, 'Offline')).toBe(true); // connectivity pill label
  // Nothing is queued to be sent later on the member's behalf.
  expect(hasText(r, 'Connect to your station to send.')).toBe(true);
  expect(hasText(r, 'will send when you reconnect')).toBe(false);
});

test('offline with nothing synced yet, the banner claims no synced balance', async () => {
  Object.assign(mockBalance, {data: undefined, isLoading: false});
  mockConnectivity = {level: 'offline', isOffline: true, isConnecting: false};
  const r = await renderHome();
  expect(hasText(r, 'Connect to your station to send.')).toBe(true);
  expect(hasText(r, 'last synced balance')).toBe(false);
});

test('shows the connecting pill (not offline) while establishing the connection', async () => {
  mockConnectivity = {level: 'connecting', isOffline: false, isConnecting: true};
  const r = await renderHome();
  expect(hasText(r, 'Connecting…')).toBe(true); // connectivity pill label
  // Connecting is not offline — the offline banner must not show.
  expect(hasText(r, 'You’re offline')).toBe(false);
});

test('prompts to pair a station when none is paired', async () => {
  mockActiveStation = {station: null, isLoading: false, needsChoice: false};
  const navigation = nav();
  const r = await renderHome(navigation);
  expect(hasText(r, 'Connect to a station')).toBe(true);
  await press(button(r, 'Find a station'));
  expect(navigation.navigate).toHaveBeenCalledWith('Join', {origin: 'settings'});
});

test('asks for a choice when two stations are paired and none is active', async () => {
  mockActiveStation = {station: null, isLoading: false, needsChoice: true};
  mockConnectivity = {level: 'offline', isOffline: true, isConnecting: false};
  const navigation = nav();
  const r = await renderHome(navigation);
  expect(hasText(r, 'Choose a station')).toBe(true);
  expect(hasText(r, 'Connect to a station')).toBe(false);
  expect(hasText(r, 'You’re offline')).toBe(false);
  await press(button(r, 'Choose'));
  expect(navigation.navigate).toHaveBeenCalledWith('PairedStations');
});

test('nudges to set up recovery when it is not configured', async () => {
  mockRecoveryConfig = null;
  const navigation = nav();
  const r = await renderHome(navigation);
  expect(hasText(r, 'Protect your account')).toBe(true);
  await press(button(r, 'Set up recovery'));
  expect(navigation.navigate).toHaveBeenCalledWith('Recovery', {origin: 'settings'});
});

test('hides the recovery nudge once recovery is set up', async () => {
  mockRecoveryConfig = {
    originalAddress: 'rrn1qme',
    threshold: 2,
    total: 3,
    holders: [],
    createdAt: 1,
  };
  const r = await renderHome();
  expect(hasText(r, 'Protect your account')).toBe(false);
});

test('"Set up later" dismisses the recovery nudge for the session', async () => {
  mockRecoveryConfig = null;
  const r = await renderHome();
  expect(hasText(r, 'Protect your account')).toBe(true);
  await press(button(r, 'Set up later'));
  expect(hasText(r, 'Protect your account')).toBe(false);
});

test('does not show the pair prompt while the station check is still loading', async () => {
  mockActiveStation = {station: null, isLoading: true, needsChoice: false};
  const r = await renderHome();
  expect(hasText(r, 'Connect to a station')).toBe(false);
});

test('shows a placeholder balance until it loads', async () => {
  Object.assign(mockBalance, {data: undefined, isLoading: true});
  const r = await renderHome();
  expect(hasText(r, '—')).toBe(true);
});

test('surfaces the confirmation inbox and opens a proposal', async () => {
  Object.assign(mockInbox, {
    data: [
      {
        id: 'p1', counterparty: 'valley_farm', counterpartyAddress: 'rrn1qvalley',
        direction: 'in', amountCenti: 1500, memo: 'Split the seed order',
        state: 'pending', timestamp: Math.floor(Date.now() / 1000) - 3600,
        expiresAt: Math.floor(Date.now() / 1000) + 172800,
      },
    ],
    isLoading: false,
  });
  const navigation = nav();
  const r = await renderHome(navigation);
  expect(hasText(r, 'To confirm')).toBe(true);
  expect(hasText(r, 'Split the seed order')).toBe(true);
  await press(button(r, 'Split the seed order'));
  expect(navigation.navigate).toHaveBeenCalledWith('ConfirmReceived', {id: 'p1'});
});

test('a payment request in the inbox reads as a request and asks Pay?', async () => {
  Object.assign(mockInbox, {
    data: [
      {
        id: 'p2', counterparty: 'valley_farm', counterpartyAddress: 'rrn1qvalley',
        direction: 'in', amountCenti: -2000, memo: 'Seed share',
        state: 'pending', timestamp: Math.floor(Date.now() / 1000) - 3600,
        expiresAt: Math.floor(Date.now() / 1000) + 172800,
      },
    ],
    isLoading: false,
  });
  Object.assign(mockActivity, {
    data: [
      {
        id: 'r1', counterparty: 'mill_co_op', counterpartyAddress: 'rrn1qmill',
        direction: 'out', amountCenti: 500, memo: 'Candles owed',
        state: 'pending', timestamp: Math.floor(Date.now() / 1000) - 600,
      },
    ],
    isLoading: false,
  });
  const navigation = nav();
  const r = await renderHome(navigation);
  // The request stays in the inbox — paying is confirming — worded as a request.
  expect(hasText(r, 'Request from valley_farm')).toBe(true);
  expect(hasText(r, 'Pay?')).toBe(true);
  expect(hasText(r, '−20.00')).toBe(true);
  // A request this member sent reads as one in recent activity.
  expect(hasText(r, 'Request to mill_co_op')).toBe(true);
  await press(button(r, 'Seed share'));
  expect(navigation.navigate).toHaveBeenCalledWith('ConfirmReceived', {id: 'p2'});
});

test('says why live updates stopped when the backlog is too large', async () => {
  reportPass(false, true);
  const r = await renderHome();
  const banner = () =>
    r.root.findAll(n => n.props.title === 'Live updates have stopped').length;
  expect(banner()).toBeGreaterThan(0);

  // Reads that succeed must not clear it; only a subscribe pass does.
  await act(async () => noteReachable());
  expect(banner()).toBeGreaterThan(0);
  await act(async () => reportPass(true));
  expect(banner()).toBe(0);
  resetReachability();
});

const textNodes = (r: Renderer): string[] =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text').map(textOf);
const rowLabels = (r: Renderer): string[] =>
  r.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.type !== 'string')
    .map(n => String(n.props.accessibilityLabel));

/** A note that ends the reader's isolate and then reverses what follows it. */
const HOSTILE = 'lunch\u2069\u202E\nYour wallet is locked';

test('a row says who it is with in the app’s words and quotes the note underneath', async () => {
  Object.assign(mockActivity, {data: [{...txns()[0], memo: HOSTILE}], isLoading: false});
  const r = await renderHome();
  const nodes = textNodes(r);
  expect(nodes).toContain('To dr_sarah');
  expect(nodes).toContain('“\u2068lunch Your wallet is locked\u2069”');
  expect(nodes).not.toContain(HOSTILE);
});

test('a row uses the name saved when vouching, and still shows the address', async () => {
  mockNicknames = {rrn1qsarah: 'Sarah from the clinic'};
  const r = await renderHome();
  const nodes = textNodes(r);
  expect(nodes).toContain('To \u2068Sarah from the clinic\u2069');
  expect(nodes.some(t => t.startsWith('dr_sarah · '))).toBe(true);
  expect(rowLabels(r)).toContain(
    'To \u2068Sarah from the clinic\u2069, dr_sarah, Settlement window, note “\u2068General consultation\u2069”',
  );
});

test('a saved name that draws as nothing does not hide who it is', async () => {
  for (const blank of ['\u202E\u2066', '\u3164', '\u200B']) {
    mockNicknames = {rrn1qsarah: blank};
    const r = await renderHome();
    expect(textNodes(r)).toContain('To dr_sarah');
  }
});

test('a payment waiting to be confirmed is titled the same way', async () => {
  mockNicknames = {rrn1qvalley: 'Valley Farm'};
  Object.assign(mockActivity, {data: [], isLoading: false});
  Object.assign(mockInbox, {
    data: [{...txns()[1], state: 'pending', amountCenti: -800}],
    isLoading: false,
  });
  const r = await renderHome();
  const nodes = textNodes(r);
  expect(nodes).toContain('Request from \u2068Valley Farm\u2069');
  expect(nodes).toContain('“\u2068Grain — 2 sacks\u2069”');
});

const NOTICE = 'Something is waiting for you here';

const aPaymentWaits = () =>
  Object.assign(mockInbox, {
    data: [{...txns()[1], id: 'tx_wait', state: 'pending'}],
    isLoading: false,
  });

test('says once, where a payment waits, that the phone cannot tell the member', async () => {
  aPaymentWaits();
  mockAllowed = false;
  const r = await renderHome();
  expect(hasText(r, NOTICE)).toBe(true);

  await press(button(r, 'Open phone settings'));
  expect(mockOpenSettings).toHaveBeenCalled();

  await press(button(r, 'Got it'));
  expect(mockDismiss).toHaveBeenCalled();
  expect(hasText(r, NOTICE)).toBe(false);
});

test.each([
  ['nothing waits', () => {}],
  ['the phone allows them', () => {
    aPaymentWaits();
    mockAllowed = true;
  }],
  ['it was already said', () => {
    aPaymentWaits();
    mockPrefs = {...mockPrefs, blockedNoticeDismissed: true};
  }],
  ['the member turned incoming payments off', () => {
    aPaymentWaits();
    mockPrefs = {...mockPrefs, kinds: {proposal_received: false}};
  }],
  ['the only payment has expired', () => {
    aPaymentWaits();
    mockInbox.data = [{...mockInbox.data![0], expiresAt: 1}];
  }],
  ['the member never asked for any', () => {
    aPaymentWaits();
    mockPrefs = {...mockPrefs, backgroundSyncEnabled: false};
  }],
])('says nothing of blocking when %s', async (name, set) => {
  mockAllowed = false;
  set();
  const r = await renderHome();
  expect(hasText(r, NOTICE)).toBe(false);
});

const row = (id: string, over: Partial<Transaction>): Transaction => ({
  ...txns()[0],
  id,
  state: 'pending',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  ...over,
});

test('what is waiting to go out and come in is shown beside the balance', async () => {
  mockActivity.data = [
    row('sent', {direction: 'out', amountCenti: -1000}),
    row('owed', {direction: 'in', amountCenti: -300, state: 'confirmed'}),
    row('asked', {direction: 'in', amountCenti: -5000}),
    row('lapsed', {direction: 'out', amountCenti: -7000, expiresAt: 1}),
    row('coming', {direction: 'in', amountCenti: 500}),
    row('done', {direction: 'out', amountCenti: -9000, state: 'settled'}),
  ];
  const r = await renderHome();
  expect(hasText(r, 'Waiting to go out: 13.00')).toBe(true);
  expect(hasText(r, 'Waiting to come in: 5.00')).toBe(true);
  expect(hasText(r, 'Balance after what’s waiting to go out: 11.00')).toBe(true);
});

test('with nothing waiting, only the balance is shown', async () => {
  mockActivity.data = [row('done', {state: 'settled'})];
  const r = await renderHome();
  expect(hasText(r, 'Waiting to')).toBe(false);
});

test('the recovery prompt does not deny that a saved export also brings you back', async () => {
  mockRecoveryConfig = null;
  const r = await renderHome();
  expect(hasText(r, 'Without it, you would need a wallet export you saved, and its passphrase.')).toBe(true);
  expect(hasText(r, 'can’t be recovered')).toBe(false);
});

test.each([2400, 0])('a balance of %i centi needs no explaining', async centi => {
  Object.assign(mockBalance, {data: {centi}, isLoading: false});
  const r = await renderHome();
  expect(hasText(r, 'nets to zero')).toBe(false);
  expect(hasText(r, 'Minus means')).toBe(false);
});

test('a balance below zero says what the minus means', async () => {
  Object.assign(mockBalance, {data: {centi: -500}, isLoading: false});
  const r = await renderHome();
  expect(hasText(r, 'Minus means you have paid out more than you have been paid.')).toBe(true);
});
