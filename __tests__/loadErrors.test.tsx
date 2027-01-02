/**
 * @format
 *
 * A screen that could not load says whether the station was out of reach or
 * answered with an error.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {Contracts} from '../src/screens/main/Contracts';
import {Governance} from '../src/screens/main/Governance';
import {Inquiries} from '../src/screens/main/Inquiries';
import {Marketplace} from '../src/screens/main/Marketplace';
import {MyListings} from '../src/screens/main/MyListings';
import {Standing} from '../src/screens/main/Standing';
import {StationClientError} from '../src/network/StationClient';
import {ThemeProvider} from '../src/theme';

jest.mock('../src/marketplace/useInquiryNews', () => ({
  useMarkInquirySeen: () => {},
  useUnreadInquiries: () => new Set(),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

let mockError: Error;
const mockFailed = () => ({
  data: undefined,
  isLoading: false,
  isError: true,
  error: mockError,
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: () => {},
});
const mockIdle = () => ({data: undefined, isLoading: false, isError: false, error: null});
let mockProposals: () => object = mockIdle;
let mockCharter: () => object = mockFailed;

jest.mock('../src/marketplace', () => ({
  ...jest.requireActual('../src/marketplace'),
  useMyContracts: () => mockFailed(),
  useMyInquiries: () => mockFailed(),
  useMyListings: () => mockFailed(),
  useMarketplaceSearch: () => mockFailed(),
  useRefreshMarketplace: () => async () => {},
  useDebouncedValue: <T,>(v: T) => v,
}));
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useCharter: () => mockCharter(),
  useProposals: () => mockProposals(),
  useStatutes: () => mockIdle(),
  useIdentity: () => mockIdle(),
  usePendingCharter: () => mockIdle(),
  useReputation: () => mockFailed(),
  useEmergencies: () => mockIdle(),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));

type Instance = ReactTestRenderer.ReactTestInstance;

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}

let current: ReactTestRenderer.ReactTestRenderer | undefined;

async function shownBy(Screen: React.ComponentType<any>): Promise<string> {
  await act(async () => {
    current = ReactTestRenderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: {x: 0, y: 0, width: 390, height: 844},
          insets: {top: 47, left: 0, right: 0, bottom: 34},
        }}>
        <ThemeProvider>
          <Screen navigation={{navigate: jest.fn(), goBack: jest.fn()}} route={{}} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return current!.root
    .findAll(n => (n.type as unknown as string) === 'Text')
    .map(textOf)
    .join('\n');
}

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
  mockProposals = mockIdle;
  mockCharter = mockFailed;
});

describe.each([
  ['Contracts', Contracts],
  ['Governance', Governance],
  ['Inquiries', Inquiries],
  ['Marketplace', Marketplace],
  ['MyListings', MyListings],
  ['Standing', Standing],
])('%s', (_name, Screen) => {
  test('a station that answered with an error is not called out of reach', async () => {
    mockError = Object.assign(
      new StationClientError('method-error', 'disk full', -32603),
      {reason: 'station.internal'},
    );

    const shown = await shownBy(Screen);

    expect(shown).not.toContain('Can’t reach your station');
    expect(shown).toContain('Couldn’t load this');
    expect(shown).toContain('Your station had a problem. Tell whoever runs it.');
  });

  test('a station out of reach is', async () => {
    mockError = new StationClientError('unreachable', 'Aborted');

    expect(await shownBy(Screen)).toContain('Can’t reach your station');
  });
});

test('Governance says so when only the proposals could not be loaded', async () => {
  mockError = Object.assign(
    new StationClientError('method-error', 'disk full', -32603),
    {reason: 'station.internal'},
  );
  mockProposals = mockFailed;
  mockCharter = mockIdle;

  expect(await shownBy(Governance)).toContain(
    'Your station had a problem. Tell whoever runs it.',
  );
});
