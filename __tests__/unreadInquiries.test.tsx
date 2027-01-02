/**
 * @format
 *
 * What the inbox calls new, beside what an open thread has already shown.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {markInquirySeen} from '../src/marketplace/inquiryNews';
import {useUnreadInquiries} from '../src/marketplace/useInquiryNews';
import type {StationInquiryThread, StationMyInquiryRow} from '../src/network/StationClient';

const SELF = 'rrn1self';
const OTHER = 'rrn1other';
const mockMap = new Map<string, Uint8Array>();
const mockStore = {
  save: async (key: string, value: Uint8Array) => {
    mockMap.set(key, value);
  },
  load: async (key: string) => mockMap.get(key) ?? null,
  delete: async (key: string) => {
    mockMap.delete(key);
  },
  has: async (key: string) => mockMap.has(key),
};
jest.mock('../src/crypto/SecureStore', () => ({getSecureStore: () => mockStore}));

const mockClient = {
  stationAddress: 'rrn1station',
  myInquiries: jest.fn(),
  inquiryThread: jest.fn(),
};
jest.mock('../src/network/useStation', () => ({useStationClient: () => mockClient}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: SELF}}),
}));

const row = (at: number): StationMyInquiryRow =>
  ({
    inquiry_id: 'inq',
    state: 'open',
    counterparty: OTHER,
    last_sender: OTHER,
    last_activity_at: at,
  }) as StationMyInquiryRow;
const thread = (at: number) =>
  ({
    inquiry_id: 'inq',
    buyer: OTHER,
    messages: [{sender: OTHER, sent_at: at}],
    last_activity_at: at,
  }) as unknown as StationInquiryThread;

async function unreadFrom(cached: StationMyInquiryRow[]): Promise<string[]> {
  let unread = new Set<string>();
  function Probe() {
    unread = useUnreadInquiries(cached);
    return null;
  }
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => new Promise<void>(resolve => setTimeout(resolve, 0)));
  }
  act(() => r.unmount());
  client.clear();
  return [...unread];
}

beforeEach(async () => {
  mockMap.clear();
  mockClient.myInquiries.mockResolvedValue({inquiries: [row(200)]});
  mockClient.inquiryThread.mockResolvedValue(thread(200));
  await markInquirySeen(thread(200), 'rrn1station', SELF, mockStore);
});

test.each([
  ['from before the message', [row(100)]],
  ['from before the inquiry', [] as StationMyInquiryRow[]],
])('a message read in its thread stays read over a list %s', async (_, cached) => {
  expect(await unreadFrom(cached)).toEqual([]);
  expect(await unreadFrom([row(200)])).toEqual([]);
});
