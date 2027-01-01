/**
 * @format
 *
 * Transaction history (T1.2.7). Drives the real History screen over a mocked
 * activity source, asserting the acceptance behaviours: it renders the seeded
 * transactions grouped under day headers, the filter chips narrow the list,
 * tapping a row opens its detail, and an empty filter shows a message.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import {AppState} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {History} from '../src/screens/main/History';
import type {Transaction} from '../src/ledger';

const mockActivity: {data?: Transaction[]; isLoading: boolean} = {isLoading: false};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useActivity: () => mockActivity,
}));

// History has no NavigationContainer here; run the focus effect as a plain one.
jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, [cb])};
});

let mockNicknames: Record<string, string> = {};
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: () => Promise.resolve(mockNicknames),
}));

const LOCAL_NOON_MS = new Date(2026, 6, 15, 12).getTime();
const now = LOCAL_NOON_MS / 1000;
function txns(): Transaction[] {
  return [
    {
      id: 'a', counterparty: 'dr_sarah', counterpartyAddress: 'rrn1qsarah',
      direction: 'out', amountCenti: -300, memo: 'Consultation',
      state: 'settled', timestamp: now - 3600,
    },
    {
      id: 'b', counterparty: 'valley_farm', counterpartyAddress: 'rrn1qvalley',
      direction: 'in', amountCenti: 800, memo: 'Grain delivery',
      state: 'pending', timestamp: now - 7200,
    },
    {
      id: 'c', counterparty: 'mill_co_op', counterpartyAddress: 'rrn1qmill',
      direction: 'out', amountCenti: -250, memo: 'Candles',
      state: 'cancelled', timestamp: now - 5 * 86400,
    },
  ];
}

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

let current: Renderer | undefined;

async function renderHistory(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <History navigation={navigation} route={{} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  current = r;
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text)).length > 0;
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

afterEach(() => {
  // Unmount so the SectionList's async cell-render timers are cleared.
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockNicknames = {};
  jest.spyOn(Date, 'now').mockReturnValue(LOCAL_NOON_MS);
  mockActivity.data = txns();
  mockActivity.isLoading = false;
});

test('renders transactions grouped by day', async () => {
  const r = await renderHistory();
  expect(hasText(r, 'Activity')).toBe(true);
  expect(hasText(r, 'Consultation')).toBe(true);
  expect(hasText(r, 'Grain delivery')).toBe(true);
  expect(hasText(r, 'TODAY')).toBe(true); // day header (uppercased)
});

test('the "Sent" filter shows only outgoing transactions', async () => {
  const r = await renderHistory();
  await press(button(r, 'Filter: Sent'));
  expect(hasText(r, 'Consultation')).toBe(true); // out
  expect(hasText(r, 'Grain delivery')).toBe(false); // in — filtered out
});

test('the "Received" filter shows only incoming transactions', async () => {
  const r = await renderHistory();
  await press(button(r, 'Filter: Received'));
  expect(hasText(r, 'Grain delivery')).toBe(true);
  expect(hasText(r, 'Consultation')).toBe(false);
});

test('tapping a row opens its transaction detail', async () => {
  const navigation = nav();
  const r = await renderHistory(navigation);
  await press(button(r, 'Consultation'));
  expect(navigation.navigate).toHaveBeenCalledWith('TransactionDetail', {id: 'a'});
});

test('a filter with no matches shows an empty message', async () => {
  mockActivity.data = txns().filter(t => t.direction === 'out');
  const r = await renderHistory();
  await press(button(r, 'Filter: Received'));
  expect(hasText(r, 'Nothing matches this filter')).toBe(true);
});

/** Two payment requests: one asked of this member (money out), one they sent (money in). */
function withRequests(): Transaction[] {
  return [
    ...txns(),
    {
      id: 'd', counterparty: 'seed_bank', counterpartyAddress: 'rrn1qseed',
      direction: 'in', amountCenti: -1200, memo: 'Seed share request',
      state: 'confirmed', timestamp: now - 1800,
    },
    {
      id: 'e', counterparty: 'orchard', counterpartyAddress: 'rrn1qorchard',
      direction: 'out', amountCenti: 400, memo: 'Apples owed',
      state: 'pending', timestamp: now - 900,
    },
  ];
}

test('rows word a payment request as a request', async () => {
  mockActivity.data = withRequests();
  const r = await renderHistory();
  expect(hasText(r, 'Request from seed_bank')).toBe(true);
  expect(hasText(r, 'Request to orchard')).toBe(true);
  expect(hasText(r, 'To dr_sarah')).toBe(true);
  expect(hasText(r, 'From valley_farm')).toBe(true);
});

test('"Sent" and "Received" follow the money, not who proposed', async () => {
  mockActivity.data = withRequests();
  const r = await renderHistory();
  await press(button(r, 'Filter: Sent'));
  expect(hasText(r, 'Consultation')).toBe(true); // an ordinary out-flow
  expect(hasText(r, 'Seed share request')).toBe(true); // a request this member pays
  expect(hasText(r, 'Apples owed')).toBe(false); // a request they sent: money in

  await press(button(r, 'Filter: Received'));
  expect(hasText(r, 'Apples owed')).toBe(true);
  expect(hasText(r, 'Grain delivery')).toBe(true);
  expect(hasText(r, 'Seed share request')).toBe(false);
});

const textNodes = (r: Renderer): string[] =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text').map(textOf);

test('a row says who it is with and quotes the note underneath', async () => {
  mockNicknames = {rrn1qvalley: 'Valley Farm'};
  const r = await renderHistory();
  const nodes = textNodes(r);
  expect(nodes).toContain('To dr_sarah');
  expect(nodes).toContain('“\u2068Consultation\u2069”');
  expect(nodes).toContain('From \u2068Valley Farm\u2069');
  expect(nodes.some(t => t.startsWith('valley_farm · '))).toBe(true);
});

describe('left open across midnight', () => {
  const BEFORE = new Date(2026, 6, 15, 23, 59, 50).getTime();
  const AFTER = new Date(2026, 6, 16, 0, 0, 20).getTime();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Date, 'now').mockReturnValue(BEFORE);
    mockActivity.data = [{...txns()[0], timestamp: BEFORE / 1000 - 60}];
  });
  afterEach(() => {
    act(() => current?.unmount());
    current = undefined;
    jest.useRealTimers();
  });

  test('the day headers follow the clock with no new data', async () => {
    const r = await renderHistory();
    expect(textNodes(r)).toContain('TODAY');

    jest.spyOn(Date, 'now').mockReturnValue(AFTER);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(textNodes(r)).toContain('YESTERDAY');
    expect(textNodes(r)).not.toContain('TODAY');
  });

  test('coming back to the app catches up at once', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    const r = await renderHistory();

    jest.spyOn(Date, 'now').mockReturnValue(AFTER);
    await act(async () => {
      for (const [, onChange] of listen.mock.calls) {
        onChange('active');
      }
    });
    expect(textNodes(r)).toContain('YESTERDAY');
  });
});
