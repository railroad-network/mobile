/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {ConfirmReceived} from '../src/screens/main/ConfirmReceived';
import {StationClientError} from '../src/network/StationClient';

const PROPOSAL_ID = 'ab'.repeat(32);

const mockClient = {stationAddress: 'rrn1station', signedRecord: jest.fn()};
const mockActivity = {
  data: [
    {
      id: PROPOSAL_ID,
      counterparty: 'valley_farm',
      counterpartyAddress: 'rrn1valley',
      direction: 'in',
      amountCenti: 1500,
      state: 'pending',
      timestamp: 1_700_000_000,
      expiresAt: 4_000_000_000,
    },
  ],
};

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useActivity: () => mockActivity,
  useRecordDecision: () => jest.fn(),
  useConfirmProposal: () => jest.fn(),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));
jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;
let current: Renderer | undefined;
let queryClient: QueryClient;

async function renderScreen(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>
            <ConfirmReceived
              navigation={{goBack: jest.fn(), navigate: jest.fn()} as any}
              route={{params: {id: PROPOSAL_ID}} as any}
            />
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  current = r;
  return r;
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

beforeEach(() => {
  jest.useFakeTimers();
  mockClient.signedRecord.mockReset();
  queryClient = new QueryClient();
});

afterEach(async () => {
  act(() => current?.unmount());
  current = undefined;
  await queryClient.cancelQueries();
  queryClient.clear();
  jest.useRealTimers();
});

test('a station without the read shows the banner at once, asked once', async () => {
  mockClient.signedRecord.mockRejectedValue(
    new StationClientError('method-error', 'method not found: signed_record', -32601),
  );
  const r = await renderScreen();
  await advance(0);
  expect(hasText(r, 'This couldn’t be checked')).toBe(true);

  await advance(10_000);
  expect(mockClient.signedRecord).toHaveBeenCalledTimes(1);
});

test('an unreachable station is asked again before the banner shows', async () => {
  mockClient.signedRecord.mockRejectedValue(new StationClientError('unreachable', 'timeout'));
  const r = await renderScreen();
  await advance(0);
  expect(hasText(r, 'This couldn’t be checked')).toBe(false);

  await advance(1_100);
  expect(mockClient.signedRecord).toHaveBeenCalledTimes(2);
});
