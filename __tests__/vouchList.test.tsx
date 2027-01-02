/**
 * @format
 *
 * The vouching browser (T1.4.5). Drives the real VouchList screen over a mocked
 * `useVouches` and nickname store, asserting: the "made" tab labels a subject
 * with the local nickname and shows its statement; the "received" tab shows the
 * other set; search filters the visible rows; and an empty tab shows its empty
 * state. Uses `react-test-renderer` directly, as the other screen tests do.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {VouchList} from '../src/screens/main/VouchList';
import {shortAddress} from '../src/ledger/format';
import type {StationVouchEffect, StationVouchLists} from '../src/network/StationClient';

// --- Mocks ------------------------------------------------------------------

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactActual = require('react');
    ReactActual.useEffect(cb, [cb]);
  },
}));

let mockVouches: {data?: StationVouchLists; isLoading: boolean};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useVouches: () => mockVouches,
}));

jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: async () => ({rrn1subjectaaaaaaaaaaaaaaaa: 'Maria'}),
}));

// --- Harness ----------------------------------------------------------------

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn(), goBack: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderList(
  initial: 'given' | 'received' = 'given',
  navigation = nav(),
): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <VouchList navigation={navigation} route={{params: {initial}} as any} />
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
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text)).length > 0;
const tab = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityRole === 'tab' && textOf(n).includes(label));
const search = (r: Renderer): Instance =>
  r.root.find(
    n => n.props.placeholder === 'Search name, address, or statement' && typeof n.props.onChangeText === 'function',
  );

async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}
async function type(node: Instance, text: string): Promise<void> {
  await act(async () => {
    node.props.onChangeText?.(text);
  });
}

const LISTS: StationVouchLists = {
  given: [
    {
      vouch_id: 'a'.repeat(64),
      voucher_address: 'rrn1me',
      subject_address: 'rrn1subjectaaaaaaaaaaaaaaaa',
      community: 'rrn-phase0',
      statement: 'trusted neighbor',
      // An older station still sends this.
      ...{stake_centi: 150},
      issued_at: 1_700_000_000,
    },
  ],
  received: [
    {
      vouch_id: 'b'.repeat(64),
      voucher_address: 'rrn1voucherbbbbbbbbbbbbbbbb',
      subject_address: 'rrn1me',
      community: 'rrn-phase0',
      statement: 'known for years',
      issued_at: 1_700_000_500,
    },
  ],
};

beforeEach(() => {
  mockVouches = {data: LISTS, isLoading: false};
});

test('the made tab labels the subject with the local nickname and its statement', async () => {
  const r = await renderList('given');
  expect(hasText(r, 'Maria')).toBe(true);
  expect(hasText(r, 'trusted neighbor')).toBe(true);
});

test('a saved name is shown beside the address, not in place of it', async () => {
  const r = await renderList('given');
  expect(hasText(r, 'Maria')).toBe(true);
  expect(hasText(r, shortAddress('rrn1subjectaaaaaaaaaaaaaaaa'))).toBe(true);
  expect(
    r.root.findAll(
      n =>
        n.props.accessibilityLabel ===
        `Vouch with \u2068Maria\u2069, ${shortAddress('rrn1subjectaaaaaaaaaaaaaaaa')}`,
    ),
  ).not.toHaveLength(0);
});

test('the received tab shows the other set, not the made rows', async () => {
  const r = await renderList('received');
  expect(hasText(r, 'known for years')).toBe(true);
  expect(hasText(r, 'Maria')).toBe(false);
});

test('switching tabs swaps which vouches are shown', async () => {
  const r = await renderList('given');
  expect(hasText(r, 'trusted neighbor')).toBe(true);
  await press(tab(r, 'received'));
  expect(hasText(r, 'known for years')).toBe(true);
  expect(hasText(r, 'trusted neighbor')).toBe(false);
});

test('search filters the visible rows', async () => {
  const r = await renderList('given');
  await type(search(r), 'maria');
  expect(hasText(r, 'trusted neighbor')).toBe(true);
  await type(search(r), 'no such person');
  expect(hasText(r, 'Nothing matches your search')).toBe(true);
});

test('an empty tab shows its empty state', async () => {
  mockVouches = {data: {given: [], received: []}, isLoading: false};
  const r = await renderList('given');
  expect(hasText(r, 'You’ve vouched for')).toBe(false);
  expect(hasText(r, 'haven’t vouched for anyone yet')).toBe(true);
});

test('the browser can be left again', async () => {
  // It is reached from Community and pushes over the tabs, so without an
  // on-screen Back the only way out is the OS gesture/button — a dead end on a
  // device where that is hidden. Every other pushed screen offers one.
  const navigation = nav();
  const r = await renderList('given', navigation);
  // Exactly one, counted by the chevron: taking the first match let a duplicate
  // back link ship here once already. ScreenHeader's back is a Pressable, so
  // the accessibility label appears on both the composite and its host view and
  // cannot be counted directly.
  const backs = r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes('‹'),
  );
  expect(backs).toHaveLength(1);
  await press(r.root.findAll(n => n.props.accessibilityLabel === 'Back')[0]);
  expect(navigation.goBack).toHaveBeenCalled();
});

test('a statement is quoted and cannot reorder the line it sits in', async () => {
  mockVouches = {
    data: {
      given: [],
      received: [{...LISTS.received[0], statement: 'kind\u2069\u202Eneighbour'}],
    },
    isLoading: false,
  };
  const r = await renderList('received');
  expect(hasText(r, '“\u2068kindneighbour\u2069” · ')).toBe(true);
  expect(hasText(r, '\u202E')).toBe(false);
});

const withEffect = (effect: StationVouchEffect) => ({
  given: [{...LISTS.given[0], effect}],
  received: [{...LISTS.received[0], effect}],
});

test.each<[StationVouchEffect, string]>([
  ['counts', 'Counts'],
  ['waiting', 'Waiting to count'],
  ['not_enrolled', 'Not counting'],
  ['never', 'Never counts'],
])('a vouch the member made says its effect: %s', async (effect, words) => {
  mockVouches = {data: withEffect(effect), isLoading: false};
  const r = await renderList('given');
  expect(hasText(r, words)).toBe(true);
});

test('a vouch received says nothing of its effect', async () => {
  mockVouches = {data: withEffect('waiting'), isLoading: false};
  const r = await renderList('received');
  expect(hasText(r, 'Waiting to count')).toBe(false);
});

test('with no effect from the station a row says nothing of it', async () => {
  const r = await renderList('given');
  for (const words of ['Counts', 'Waiting to count', 'Never counts']) {
    expect(hasText(r, words)).toBe(false);
  }
});

test('no stake is shown, even one an older station still sends', async () => {
  const r = await renderList('given');
  expect(hasText(r, 'trusted neighbor')).toBe(true);
  expect(hasText(r, 'staked')).toBe(false);
  expect(hasText(r, '1.50')).toBe(false);
});
