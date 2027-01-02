/**
 * @format
 *
 * The equivocation case list (ADR-0025): each row names the accused, the
 * basis, the round and where the case stands, flags a case awaiting this
 * member's ballot, and opens the case by its id.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {EquivocationCases} from '../src/screens/main/EquivocationCases';
import {shortAddress} from '../src/ledger/format';
import type {EquivocationCaseView} from '../src/network/StationClient';

const SELF = 'rrn1selfaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaself';
const BOB = 'rrn1bobcccccccccccccccccccccccccccccccccccccccccccccccccccbob';
const DAVE = 'rrn1daveeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeedave';

const mockCases: {data?: EquivocationCaseView[]; isLoading: boolean; isError: boolean} = {
  isLoading: false,
  isError: false,
};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useEquivocationCases: () => mockCases,
  useIdentity: () => ({data: {address: SELF}}),
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

function view(overrides: Partial<EquivocationCaseView>): EquivocationCaseView {
  return {
    case_id: 'aa'.repeat(32),
    subject: BOB,
    basis: 'cert_return',
    attached: [],
    round: 0,
    round_opened_at: 1,
    round_closes_at: 2,
    panel: [],
    eligible_pool_size: 5,
    resolution: 'pending',
    next_reseat_round: null,
    ...overrides,
  };
}

async function render(navigation: any): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <EquivocationCases navigation={navigation} route={{} as any} />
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
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

test('rows name the accused, basis, round and resolution, and flag an awaited ballot', async () => {
  mockCases.data = [
    view({panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}]}),
    view({
      case_id: 'bb'.repeat(32),
      subject: DAVE,
      basis: 'cert_return',
      round: 1,
      resolution: 'lapsed',
      next_reseat_round: 2,
    }),
  ];
  const r = await render({navigate: jest.fn()});
  expect(hasText(r, shortAddress(BOB))).toBe(true);
  expect(hasText(r, 'Spent past what a certificate return declared')).toBe(true);
  expect(hasText(r, shortAddress(DAVE))).toBe(true);
  expect(hasText(r, 'Spent past what a certificate return declared')).toBe(true);
  expect(hasText(r, 'round 1')).toBe(true);
  expect(hasText(r, 'Lapsed')).toBe(true);
  expect(
    r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n) === 'Your ballot is awaited'),
  ).toHaveLength(1);
});

test('a round that is over awaits no ballot', async () => {
  mockCases.data = (['confirmed', 'overturned', 'lapsed'] as const).map((resolution, i) =>
    view({
      case_id: `${i}`.repeat(64),
      resolution,
      panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
    }),
  );
  const r = await render({navigate: jest.fn()});
  expect(hasText(r, 'Your ballot is awaited')).toBe(false);
});

test('a row opens its case by id', async () => {
  mockCases.data = [view({})];
  const navigation = {navigate: jest.fn()};
  const r = await render(navigation);
  const row = r.root.find(
    n =>
      n.props.accessibilityLabel === `Case about ${shortAddress(BOB)}` &&
      typeof n.props.onPress === 'function',
  );
  await act(async () => {
    row.props.onPress();
  });
  expect(navigation.navigate).toHaveBeenCalledWith('EquivocationCase', {caseId: 'aa'.repeat(32)});
});

test('an empty community says no one has been recorded', async () => {
  mockCases.data = [];
  const r = await render({navigate: jest.fn()});
  expect(hasText(r, 'No one in this community has been recorded')).toBe(true);
});
