/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import type {SecureStore} from '../src/crypto/SecureStore';
import * as ledger from '../src/ledger/useLedger';
import {clearOutbox} from '../src/ledger/outbox';
import * as marketplace from '../src/marketplace/useMarketplace';
import {addPairedStation, type PairedStation} from '../src/network/pairedStation';
import {stationKeys, useActiveStation, useSetActiveStation} from '../src/network/useStation';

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

jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1member'}}),
}));

const A: PairedStation = {address: 'rrn1aaaa', host: 'a.local', port: 7500, pairedAt: 1};
const B: PairedStation = {address: 'rrn1bbbb', host: 'b.local', port: 7500, pairedAt: 2};
const CENTI: Record<string, number> = {[A.address]: 100, [B.address]: 200};

function mockAnswer(station: string) {
  const row = {from: station};
  return {
    from: station,
    community: station,
    balance_centi: CENTI[station],
    committed_centi: 7,
    floor_centi: -2000,
    transactions: [
      {
        id: `row-${station}`,
        counterparty_address: `peer-of-${station}`,
        direction: 'in',
        amount_centi: 1,
        state: 'pending',
        timestamp: 1000,
        nonce: 1,
      },
    ],
    proposals: [row],
    statutes: [row],
    listings: [row],
    inquiries: [row],
    contracts: [row],
    given: [row],
    received: [row],
  };
}

interface Read {
  station: string;
  resolve: () => void;
}
let mockReads: Read[] = [];
let mockHoldReads = false;

jest.mock('../src/network/StationClient', () => ({
  ...jest.requireActual('../src/network/StationClient'),
  StationClient: class {
    readonly stationAddress: string;
    constructor(_wallet: unknown, address: string) {
      this.stationAddress = address;
      return new Proxy(this, {
        get(target, prop) {
          if (prop === 'stationAddress') {
            return target.stationAddress;
          }
          if (prop === 'then') {
            return undefined;
          }
          return () =>
            new Promise(resolve => {
              const read = {
                station: target.stationAddress,
                resolve: () => resolve(mockAnswer(target.stationAddress)),
              };
              mockReads.push(read);
              if (!mockHoldReads) {
                read.resolve();
              }
            });
        },
      });
    }
  },
}));

const FILTERS: marketplace.MarketplaceFilters = {surface: 'goods', text: ''};

const HOOKS: Record<string, () => {data: unknown; refetch: () => Promise<unknown>}> = {
  identity: () => ledger.useIdentity(),
  balance: () => ledger.useBalance(),
  activity: () => ledger.useActivity(),
  inbox: () => ledger.useInbox(),
  vouchCounts: () => ledger.useVouchCounts(true),
  vouches: () => ledger.useVouches(),
  reputation: () => ledger.useReputation(),
  charter: () => ledger.useCharter(),
  pendingCharter: () => ledger.usePendingCharter(),
  proposals: () => ledger.useProposals(),
  proposal: () => ledger.useProposal('p1'),
  statutes: () => ledger.useStatutes(),
  dispute: () => ledger.useDispute('t1'),
  search: () => marketplace.useMarketplaceSearch(FILTERS),
  listing: () => marketplace.useListingDetail('l1'),
  mine: () => marketplace.useMyListings(),
  inquiry: () => marketplace.useInquiryThread('i1'),
  inquiries: () => marketplace.useMyInquiries(),
  contract: () => marketplace.useContractDetail('c1'),
  contracts: () => marketplace.useMyContracts(),
};

interface Frame {
  hook: string;
  active: string | null;
  shows: string[];
}
let frames: Frame[] = [];
let refetches: Array<() => Promise<unknown>> = [];
let setActive: (address: string) => Promise<void>;

function stationsNamedIn(data: unknown): string[] {
  const text = JSON.stringify(data ?? null);
  return [A.address, B.address].filter(
    address => text.includes(address) || text.includes(`"centi":${CENTI[address]}`),
  );
}

function HookProbe({hook}: {hook: string}) {
  const {station} = useActiveStation();
  const {data, refetch} = HOOKS[hook]();
  refetches.push(refetch);
  frames.push({hook, active: station?.address ?? null, shows: stationsNamedIn(data)});
  return null;
}

function Controls() {
  setActive = useSetActiveStation();
  return null;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
  }
}

async function mount(): Promise<{client: QueryClient; unmount: () => void}> {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <QueryClientProvider client={client}>
        {Object.keys(HOOKS).map(hook => (
          <HookProbe key={hook} hook={hook} />
        ))}
        <Controls />
      </QueryClientProvider>,
    );
  });
  await flush();
  return {client, unmount: () => act(() => tree.unmount())};
}

function lastFrames(): Array<{hook: string; active: string | null; shows: string[]}> {
  const last = new Map<string, Frame>();
  for (const frame of frames) {
    last.set(frame.hook, frame);
  }
  return [...last.values()];
}

function framesShowingAnotherStation(): Frame[] {
  return frames.filter(frame => frame.shows.some(address => address !== frame.active));
}

function everyHookShows(address: string) {
  return Object.keys(HOOKS).map(hook => ({hook, active: address, shows: [address]}));
}

async function pairBoth(): Promise<void> {
  mockStore = new MemStore();
  mockReads = [];
  mockHoldReads = false;
  frames = [];
  refetches = [];
  clearOutbox();
  await addPairedStation(A);
  await addPairedStation(B);
}

beforeEach(pairBoth);

test('every station-scoped hook reads through the active station', async () => {
  await mount();

  expect(lastFrames()).toEqual(everyHookShows(A.address));
});

test('a switch moves every hook to the new station and never shows the old one under it', async () => {
  await mount();

  await act(async () => {
    await setActive(B.address);
  });
  await flush();

  expect(framesShowingAnotherStation()).toEqual([]);
  expect(lastFrames()).toEqual(everyHookShows(B.address));
});

test('reads still in flight through the old station never show under the new one', async () => {
  const {client} = await mount();
  mockHoldReads = true;
  const before = mockReads.length;
  await act(async () => {
    client.invalidateQueries({queryKey: ledger.ledgerKeys.root});
    client.invalidateQueries({queryKey: marketplace.marketplaceKeys.root});
  });
  await flush();
  const inFlightThroughA = mockReads.slice(before);
  expect(new Set(inFlightThroughA.map(read => read.station))).toEqual(new Set([A.address]));

  await act(async () => {
    await setActive(B.address);
  });
  await flush();
  inFlightThroughA.forEach(read => read.resolve());
  await flush();
  mockReads.forEach(read => read.resolve());
  await flush();

  expect(framesShowingAnotherStation()).toEqual([]);
  expect(lastFrames()).toEqual(everyHookShows(B.address));
});

test('a refetch of the choice racing the switch never shows the old station', async () => {
  for (let ticks = 0; ticks <= 20; ticks++) {
    await pairBoth();
    const {client, unmount} = await mount();

    await act(async () => {
      const switching = setActive(B.address);
      for (let i = 0; i < ticks; i++) {
        await Promise.resolve();
      }
      client.refetchQueries({queryKey: stationKeys.active}).catch(() => {});
      await switching;
    });
    await flush();

    expect({ticks, wrong: framesShowingAnotherStation()}).toEqual({ticks, wrong: []});
    expect(lastFrames()).toEqual(everyHookShows(B.address));
    unmount();
  }
});

test('a refetch through the previous render, fired as the new choice lands, never shows the old station', async () => {
  const {client} = await mount();
  const setQueryData = client.setQueryData.bind(client);
  const pollsFromPreviousRender = [...refetches];
  let polled = false;
  jest.spyOn(client, 'setQueryData').mockImplementation(((key: readonly unknown[], value: unknown) => {
    const result = setQueryData(key, value);
    if (!polled && JSON.stringify(key) === JSON.stringify(stationKeys.active)) {
      polled = true;
      pollsFromPreviousRender.forEach(refetch => refetch().catch(() => {}));
    }
    return result;
  }) as typeof client.setQueryData);
  mockHoldReads = true;
  const before = mockReads.length;

  await act(async () => {
    await setActive(B.address);
  });
  await flush();
  const started = mockReads.slice(before);
  started.filter(read => read.station === B.address).forEach(read => read.resolve());
  await flush();
  started.filter(read => read.station === A.address).forEach(read => read.resolve());
  await flush();
  mockReads.forEach(read => read.resolve());
  await flush();

  expect(started.some(read => read.station === A.address)).toBe(true);
  expect(framesShowingAnotherStation()).toEqual([]);
  expect(lastFrames()).toEqual(everyHookShows(B.address));
});

test('the balance carries what the station says is committed, and the floor', async () => {
  let seen: unknown;
  function Probe() {
    seen = ledger.useBalance().data;
    return null;
  }
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  await act(async () => {
    ReactTestRenderer.create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  await flush();

  expect(seen).toEqual({centi: 100, committedCenti: 7, floorCenti: -2000});
});
