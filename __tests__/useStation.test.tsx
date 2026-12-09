/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider, notifyManager} from '@tanstack/react-query';

import {SecureStoreKeys} from '../src/crypto/constants';
import type {SecureStore} from '../src/crypto/SecureStore';
import {bytesToUtf8} from '../src/crypto/utf8';
import {clearOutbox} from '../src/ledger/outbox';
import {ledgerKeys, useActivity, useBalance, useSendProposal} from '../src/ledger/useLedger';
import {marketplaceKeys, useInquiryThread} from '../src/marketplace/useMarketplace';
import {addPairedStation, type PairedStation} from '../src/network/pairedStation';
import {
  useActiveStation,
  useRefreshActiveStation,
  useSetActiveStation,
} from '../src/network/useStation';

class MemStore implements SecureStore {
  readonly map = new Map<string, Uint8Array>();
  failActiveLoads = 0;
  heldActiveLoads: Array<() => void> | null = null;
  async save(key: string, value: Uint8Array): Promise<void> {
    this.map.set(key, value);
  }
  async load(key: string): Promise<Uint8Array | null> {
    if (key === SecureStoreKeys.ACTIVE_STATION && this.failActiveLoads > 0) {
      this.failActiveLoads--;
      throw new Error('keystore read failed');
    }
    const value = this.map.get(key) ?? null;
    const held = this.heldActiveLoads;
    if (key === SecureStoreKeys.ACTIVE_STATION && held !== null) {
      return new Promise(resolve => held.push(() => resolve(value)));
    }
    return value;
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

jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1member'}}),
}));

jest.mock('../src/wallet/proposal', () => ({
  ...jest.requireActual('../src/wallet/proposal'),
  createSendProposal: async (
    _wallet: unknown,
    _receiver: string,
    _amount: number,
    memo: string | undefined,
    envelope: {nonce: number; proposedAt: number; expiresAt: number},
  ) => ({
    id: 'tx-sent',
    memo,
    ...envelope,
    payloadBytes: new Uint8Array(),
    signature: new Uint8Array(),
  }),
}));

jest.mock('../src/network/StationClient', () => ({
  ...jest.requireActual('../src/network/StationClient'),
  StationClient: class {
    readonly stationAddress: string;
    constructor(_wallet: unknown, address: string) {
      this.stationAddress = address;
    }
    balance() {
      return mockRead(this.stationAddress, {balance_centi: mockCentiOf(this.stationAddress)});
    }
    transactions() {
      return mockRead(this.stationAddress, {transactions: []});
    }
    inquiryThread() {
      return mockRead(this.stationAddress, {from: this.stationAddress});
    }
    async nextNonce() {
      return {nonce: 1};
    }
    async submitSignedRecord() {}
  },
}));

const A: PairedStation = {address: 'rrn1aaaa', host: 'a.local', port: 7500, pairedAt: 1};
const B: PairedStation = {address: 'rrn1bbbb', host: 'b.local', port: 7500, pairedAt: 2};

function mockCentiOf(station: string): number {
  return station === A.address ? 100 : 200;
}

function stationOfCenti(centi: number): string {
  return centi === 100 ? A.address : B.address;
}

interface Read {
  station: string;
  resolve: () => void;
}

let reads: Read[];
let holdReads: boolean;

function mockRead<T>(station: string, answer: T): Promise<T> {
  return new Promise(resolve => {
    const read = {station, resolve: () => resolve(answer)};
    reads.push(read);
    if (!holdReads) {
      read.resolve();
    }
  });
}

interface Frame {
  station: string | null;
  shows: string | null;
}

let frames: Frame[];
let activityFrames: Array<{station: string | null; ids: string[]}>;
let setActive: (address: string) => Promise<void>;
let refreshActive: () => Promise<unknown>;
let send: ReturnType<typeof useSendProposal>;

function BalanceProbe() {
  const {station} = useActiveStation();
  const {data} = useBalance();
  frames.push({
    station: station?.address ?? null,
    shows: data === undefined ? null : stationOfCenti(data.centi),
  });
  return null;
}

function ThreadProbe() {
  const {station} = useActiveStation();
  const {data} = useInquiryThread('inquiry-1');
  frames.push({
    station: station?.address ?? null,
    shows: (data as unknown as {from: string} | undefined)?.from ?? null,
  });
  return null;
}

function ActivityProbe() {
  const {station} = useActiveStation();
  const {data} = useActivity();
  send = useSendProposal();
  activityFrames.push({station: station?.address ?? null, ids: (data ?? []).map(t => t.id)});
  return null;
}

function Controls() {
  setActive = useSetActiveStation();
  refreshActive = useRefreshActiveStation();
  return null;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
  }
}

async function mount(
  probes: React.ReactNode,
  client = new QueryClient({defaultOptions: {queries: {retry: false}}}),
): Promise<{client: QueryClient; tree: ReactTestRenderer.ReactTestRenderer}> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <QueryClientProvider client={client}>
        {probes}
        <Controls />
      </QueryClientProvider>,
    );
  });
  await flush();
  return {client, tree};
}

function storedActive(): string | null {
  const bytes = mockStore.map.get(SecureStoreKeys.ACTIVE_STATION);
  return bytes === undefined ? null : bytesToUtf8(bytes);
}

function crossovers(): Frame[] {
  return frames.filter(f => f.shows !== null && f.shows !== f.station);
}

function lastFrame(): Frame {
  return frames[frames.length - 1];
}

async function resetStations(): Promise<void> {
  mockStore = new MemStore();
  reads = [];
  frames = [];
  activityFrames = [];
  holdReads = false;
  await addPairedStation(A);
  await addPairedStation(B);
}

beforeEach(async () => {
  clearOutbox();
  await resetStations();
});

test('a read still in flight through the previous station never shows under the next', async () => {
  holdReads = true;
  const {client} = await mount(<BalanceProbe />);
  reads[0].resolve();
  await flush();
  expect(lastFrame()).toEqual({station: A.address, shows: A.address});

  await act(async () => {
    client.invalidateQueries({queryKey: ledgerKeys.root});
  });
  await act(async () => {
    await setActive(B.address);
  });
  await flush();
  reads[1].resolve();
  await flush();
  expect(reads.map(r => r.station)).toEqual([A.address, A.address, B.address]);
  reads[2].resolve();
  await flush();

  expect(lastFrame()).toEqual({station: B.address, shows: B.address});
  expect(crossovers()).toEqual([]);
});

test('a refresh that keeps the same station keeps its data', async () => {
  await mount(<BalanceProbe />);

  await act(async () => {
    await refreshActive();
  });
  await flush();

  expect(lastFrame()).toEqual({station: A.address, shows: A.address});
  expect(reads.map(r => r.station)).toEqual([A.address]);
});

test('a refresh that cannot read the choice reports it as unreadable', async () => {
  await mount(<BalanceProbe />);
  mockStore.failActiveLoads = 1;

  let read: unknown;
  await act(async () => {
    read = await refreshActive();
  });

  expect(read).toEqual({kind: 'unreadable'});
});

test('a switch that saved but could not re-read the choice resolves, and shows no stale data', async () => {
  await mount(<BalanceProbe />);
  mockStore.failActiveLoads = 1;

  await act(async () => {
    await expect(setActive(B.address)).resolves.toBeUndefined();
  });
  await flush();

  expect(storedActive()).toBe(B.address);
  expect(lastFrame()).toEqual({station: B.address, shows: B.address});
  expect(crossovers()).toEqual([]);
});

test('a refetch of the active station racing the switch never shows stale data', async () => {
  for (let ticks = 0; ticks <= 15; ticks++) {
    await resetStations();
    const {client, tree} = await mount(<BalanceProbe />);

    await act(async () => {
      const switching = setActive(B.address);
      for (let i = 0; i < ticks; i++) {
        await Promise.resolve();
      }
      client.refetchQueries({queryKey: ['stations', 'active']}).catch(() => {});
      await switching;
    });
    await flush();

    expect({ticks, last: lastFrame(), crossovers: crossovers()}).toEqual({
      ticks,
      last: {station: B.address, shows: B.address},
      crossovers: [],
    });
    act(() => tree.unmount());
  }
});

test('a refetch that read the choice before the switch cannot undo it', async () => {
  const {client} = await mount(<BalanceProbe />);
  expect(lastFrame()).toEqual({station: A.address, shows: A.address});

  mockStore.heldActiveLoads = [];
  await act(async () => {
    client.refetchQueries({queryKey: ['stations', 'active']}).catch(() => {});
  });
  await flush();
  const staleRead = mockStore.heldActiveLoads.splice(0);
  mockStore.heldActiveLoads = null;
  expect(staleRead).toHaveLength(1);

  await act(async () => {
    await setActive(B.address);
  });
  await flush();
  await act(async () => {
    staleRead[0]();
  });
  await flush();

  expect(storedActive()).toBe(B.address);
  expect(lastFrame()).toEqual({station: B.address, shows: B.address});
});

describe('a poll that ticks after the switch but before the next render', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    notifyManager.setScheduler(cb => setTimeout(cb, 0));
    jest.useRealTimers();
  });

  async function advance(ms: number): Promise<void> {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }

  test('fills only the previous station’s entry', async () => {
    const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
    await act(async () => {
      ReactTestRenderer.create(
        <QueryClientProvider client={client}>
          <ThreadProbe />
          <Controls />
        </QueryClientProvider>,
      );
    });
    await advance(100);
    expect(lastFrame()).toEqual({station: A.address, shows: A.address});
    expect(reads.map(r => r.station)).toEqual([A.address]);

    notifyManager.setScheduler(cb => setTimeout(cb, 2000));
    await advance(4000);
    await act(async () => {
      await setActive(B.address);
    });
    await advance(1500);
    expect(reads.map(r => r.station)).toEqual([A.address, A.address]);

    notifyManager.setScheduler(cb => setTimeout(cb, 0));
    await advance(2000);

    expect(lastFrame()).toEqual({station: B.address, shows: B.address});
    expect(crossovers()).toEqual([]);
  });
});

test('a switch drops the previous station’s marketplace data', async () => {
  const {client} = await mount(<ThreadProbe />);
  expect(lastFrame()).toEqual({station: A.address, shows: A.address});

  await act(async () => {
    await setActive(B.address);
  });
  await flush();

  expect(client.getQueryData(marketplaceKeys.inquiry(A.address, 'inquiry-1'))).toBeUndefined();
  expect(client.getQueryData(marketplaceKeys.inquiry(B.address, 'inquiry-1'))).toBeDefined();
});

test('a refresh before the choice was ever loaded drops cached station data', async () => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const balanceKey = [...ledgerKeys.balance(A.address), 'rrn1member'];
  client.setQueryData(balanceKey, {centi: 100});
  await mount(null, client);

  await act(async () => {
    await refreshActive();
  });

  expect(client.getQueryData(balanceKey)).toBeUndefined();
  expect(client.getQueryData(['stations', 'active'])).toMatchObject({
    kind: 'chosen',
    station: {address: A.address},
  });
});

test('two paired stations and no stored choice need a choice', async () => {
  mockStore.map.delete(SecureStoreKeys.ACTIVE_STATION);
  let seen: ReturnType<typeof useActiveStation> | null = null;
  function ChoiceProbe() {
    seen = useActiveStation();
    return null;
  }

  await mount(<ChoiceProbe />);

  expect(seen).toEqual({station: null, isLoading: false, needsChoice: true});
});

test('a payment sent through one station is pending only under that station', async () => {
  await mount(<ActivityProbe />);
  const lastIds = () => activityFrames[activityFrames.length - 1];

  await act(async () => {
    await expect(send('rrn1receiver', 500, 'lunch')).resolves.toMatchObject({ok: true});
  });
  await flush();
  expect(lastIds()).toEqual({station: A.address, ids: ['tx-sent']});

  await act(async () => {
    await setActive(B.address);
  });
  await flush();
  expect(lastIds()).toEqual({station: B.address, ids: []});
  expect(
    activityFrames.filter(f => f.station === B.address && f.ids.includes('tx-sent')),
  ).toEqual([]);

  await act(async () => {
    await setActive(A.address);
  });
  await flush();
  expect(lastIds()).toEqual({station: A.address, ids: ['tx-sent']});
});
