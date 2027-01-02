/**
 * @format
 *
 * What the inquiry thread says beside its own poll: the listing and the buyer's
 * standing are read again while the thread stays open.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {Inquiry} from '../src/screens/main/Inquiry';

jest.mock('../src/marketplace/useInquiryNews', () => ({
  useMarkInquirySeen: () => {},
  useUnreadInquiries: () => new Set(),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('@react-navigation/native', () => ({useFocusEffect: () => {}}));
jest.mock('../src/wallet/vouchNicknames', () => ({loadVouchNicknames: async () => ({})}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: mockWallet}),
}));
jest.mock('../src/network/useStation', () => ({useStationClient: () => mockClient}));

const BUYER = 'rrn1qbuyeraaaaaaaaaaaaaaaaaaaaaaaa';
const PROVIDER = 'rrn1qproviderbbbbbbbbbbbbbbbbbbbb';
const mockWallet = {address: BUYER};
let listing: {state: string; amount_centi: number};
let band: string;
const mockClient = {
  stationAddress: 'rrn1station',
  inquiryThread: async () => ({
    inquiry_id: 'iq1',
    listing_id: 'l1',
    listing_title: 'Barn raising',
    listed_amount_centi: 500,
    negotiable: false,
    buyer: BUYER,
    provider: PROVIDER,
    initial_message: 'Next week?',
    opened_at: 1_800_000_000,
    messages: [],
    state: 'open',
    last_activity_at: 1_800_000_000,
  }),
  marketplaceListing: async () => listing,
  reputationBand: async () => {
    if (band === '') {
      throw new Error('unreachable');
    }
    return {band};
  },
};

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Instance = ReactTestRenderer.ReactTestInstance;
let current: ReactTestRenderer.ReactTestRenderer;
let queries: QueryClient;

const wait = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

async function render() {
  await act(async () => {
    current = ReactTestRenderer.create(
      <QueryClientProvider client={queries}>
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>
            <Inquiry
              navigation={{goBack: jest.fn()} as any}
              route={{params: {inquiryId: 'iq1'}} as any}
            />
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  await wait(100);
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (text: string): boolean =>
  current.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

beforeEach(() => {
  jest.useFakeTimers();
  // A cleanup timer started after the fake clock is gone would hold Jest open.
  queries = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}});
  mockWallet.address = BUYER;
  listing = {state: 'active', amount_centi: 400};
  band = 'Trusted';
});

afterEach(() => {
  act(() => current.unmount());
  queries.clear();
  jest.useRealTimers();
});

test.each([
  ['goes up again', {state: 'active', amount_centi: 600}],
  ['closes', {state: 'closed', amount_centi: 400}],
])('the advice to withdraw goes when the listing %s', async (_, later) => {
  await render();
  expect(hasText('This listing now says 4.00')).toBe(true);

  listing = later;
  await wait(6_000);

  expect(hasText('This listing now says')).toBe(false);
});

test('a price cut made while the thread is open is said', async () => {
  listing = {state: 'active', amount_centi: 500};
  await render();

  listing = {state: 'active', amount_centi: 400};
  await wait(6_000);

  expect(hasText('This listing now says 4.00')).toBe(true);
});

test('the buyer’s standing is read again while the thread is open', async () => {
  mockWallet.address = PROVIDER;
  await render();
  expect(hasText('Trusted')).toBe(true);

  band = 'New';
  await wait(61_000);

  expect(hasText('Trusted')).toBe(false);
  expect(hasText('New')).toBe(true);
});

test('a standing never read stays said while it is asked for again', async () => {
  mockWallet.address = PROVIDER;
  band = '';
  await render();
  await wait(8_000);
  expect(hasText('Couldn’t read the buyer’s standing.')).toBe(true);

  // The next read has begun and is still retrying.
  await wait(31_000);

  expect(hasText('Couldn’t read the buyer’s standing.')).toBe(true);
});
