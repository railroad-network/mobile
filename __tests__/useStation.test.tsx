/**
 * @format
 *
 * Switching the active station. The real hooks run over an in-memory store, and
 * a probe reads a ledger-like query through a closure over the active station,
 * the way useStationClient builds its client. Ledger keys do not name the
 * station, so these tests guard that a switch never shows, or caches, the
 * previous station's data.
 */
import React, {useMemo} from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';

import type {SecureStore} from '../src/crypto/SecureStore';
import {addPairedStation, type PairedStation} from '../src/network/pairedStation';
import {
  useActiveStation,
  useRefreshActiveStation,
  useSetActiveStation,
} from '../src/network/useStation';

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

let mockStore = new MemStore();
jest.mock('../src/crypto/SecureStore', () => ({
  ...jest.requireActual('../src/crypto/SecureStore'),
  getSecureStore: () => mockStore,
}));

const A: PairedStation = {address: 'rrn1aaaa', host: 'a.local', port: 7500, pairedAt: 1};
const B: PairedStation = {address: 'rrn1bbbb', host: 'b.local', port: 7500, pairedAt: 2};

interface Deferred {
  address: string;
  resolve: (value: string) => void;
}

let calls: Deferred[];
let renders: Array<{station: string | null; balance: string | null}>;
let setActive: (address: string) => Promise<unknown>;
let refreshActive: () => Promise<unknown>;

function fetchBalance(address: string): Promise<string> {
  return new Promise(resolve => calls.push({address, resolve}));
}

function Probe() {
  const {station} = useActiveStation();
  const address = station?.address ?? null;
  const fetcher = useMemo(
    () => (address === null ? null : () => fetchBalance(address)),
    [address],
  );
  const balance = useQuery({
    queryKey: ['ledger', 'balance'],
    enabled: fetcher !== null,
    queryFn: () => fetcher!(),
  });
  setActive = useSetActiveStation();
  refreshActive = useRefreshActiveStation();
  renders.push({station: address, balance: balance.data ?? null});
  return null;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
  }
}

async function mount(): Promise<QueryClient> {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  await act(async () => {
    ReactTestRenderer.create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  await flush();
  return client;
}

function rendersFrom(address: string) {
  return renders.slice(renders.findIndex(r => r.station === address));
}

beforeEach(async () => {
  mockStore = new MemStore();
  calls = [];
  renders = [];
  await addPairedStation(A);
  await addPairedStation(B);
});

test('switching never shows the previous station’s data, even from a fetch in flight', async () => {
  const client = await mount();
  expect(calls.map(c => c.address)).toEqual(['rrn1aaaa']);
  calls[0].resolve('A-balance');
  await flush();
  expect(renders[renders.length - 1]).toEqual({station: 'rrn1aaaa', balance: 'A-balance'});

  // A refetch through station A is still in flight when the user switches.
  await act(async () => {
    client.invalidateQueries({queryKey: ['ledger']});
  });
  expect(calls.map(c => c.address)).toEqual(['rrn1aaaa', 'rrn1aaaa']);
  await act(async () => {
    await setActive('rrn1bbbb');
  });
  await flush();
  calls[1].resolve('A-late');
  await flush();

  expect(calls.map(c => c.address)).toEqual(['rrn1aaaa', 'rrn1aaaa', 'rrn1bbbb']);
  calls[2].resolve('B-balance');
  await flush();

  expect(renders[renders.length - 1]).toEqual({station: 'rrn1bbbb', balance: 'B-balance'});
  expect(rendersFrom('rrn1bbbb').map(r => r.station)).not.toContain('rrn1aaaa');
  expect(rendersFrom('rrn1bbbb').map(r => r.balance)).toEqual(
    expect.not.arrayContaining(['A-balance', 'A-late']),
  );
  expect(client.getQueryData(['ledger', 'balance'])).toBe('B-balance');
});

test('a refresh that keeps the same station keeps its data', async () => {
  const client = await mount();
  calls[0].resolve('A-balance');
  await flush();

  await act(async () => {
    await refreshActive();
  });
  await flush();

  expect(renders[renders.length - 1]).toEqual({station: 'rrn1aaaa', balance: 'A-balance'});
  expect(calls.map(c => c.address)).toEqual(['rrn1aaaa']);
  expect(client.getQueryData(['ledger', 'balance'])).toBe('A-balance');
});
