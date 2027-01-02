/**
 * @format
 *
 * What the phone holds in memory about a station that is then restored from an
 * older backup. The phone learns of it from a cursor that comes back lower than
 * the one it sent.
 */
import {noInquiries} from '../__mocks__/noInquiries';
import {SecureStoreKeys} from '../src/crypto/constants';
import type {SecureStore} from '../src/crypto/SecureStore';
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {
  clearAttempts,
  dismissUnseenPayments,
  hasUnansweredPayment,
  payOnce,
  unseenPayments,
  type PaymentRequest,
} from '../src/ledger/attempts';
import {applyDecisions, clearDecisions, recordDecision} from '../src/ledger/decisions';
import {addToOutbox, clearOutbox, getOutbox} from '../src/ledger/outbox';
import type {Transaction} from '../src/ledger/types';
import {runBackgroundSync} from '../src/network/backgroundSync';
import {StationClient, StationClientError} from '../src/network/StationClient';
import {setCursor} from '../src/network/stationCursor';
import {runSubscription} from '../src/network/stationSubscription';
import {useStationSubscription} from '../src/network/useStationSubscription';
import {noteLock} from '../src/wallet/dropped';
import type {Wallet} from '../src/wallet/Wallet';

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);
jest.mock('../src/network/useStation', () => ({
  useStationClient: () => mockClient,
  useActiveStation: () => ({station: {address: 'rrn1station'}}),
}));

let mockSigned = 0;
jest.mock('../src/wallet/proposal', () => ({
  createSendProposal: async () => {
    const id = `p${++mockSigned}`;
    return {
      id,
      payloadBytes: new Uint8Array([mockSigned]),
      signature: new Uint8Array(),
      memo: undefined,
      proposedAt: Math.floor(Date.now() / 1000),
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      nonce: 0,
    };
  },
}));

const STATION = 'rrn1station';
const wallet = {address: 'rrn1self'} as unknown as Wallet;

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

/** The ids the station's log holds. */
const log = new Set<string>();
const submitted: string[] = [];
let loseReply = false;
let duringSubmit = () => {};

const mockClient = {
  stationAddress: STATION,
  subscribe: () => new Promise(() => {}),
  nextNonce: async () => ({nonce: 0}),
  submitSignedRecord: async (_method: string, _key: string, payload: Uint8Array) => {
    const id = `p${payload[0]}`;
    submitted.push(id);
    log.add(id);
    duringSubmit();
    if (loseReply) {
      loseReply = false;
      throw new StationClientError('unreachable', 'Aborted');
    }
  },
  signedRecord: async (id: string) => {
    if (!log.has(id)) {
      throw new StationClientError('method-error', 'not found', -32602);
    }
    return {};
  },
} as unknown as StationClient;

const request = (amountCenti: number): PaymentRequest => ({
  receiverAddress: 'rrn1friend',
  amountCenti,
  memo: undefined,
});

const pay = (what: PaymentRequest) =>
  payOnce(mockClient, wallet, what, async row => addToOutbox(STATION, row));

/** The subscribe loop meets a station whose log ends before the phone's cursor. */
async function noticeRestore(): Promise<void> {
  const store = new MemStore();
  await setCursor(STATION, {sent: 0, answered: 500}, store);
  const controller = new AbortController();
  let replies = 0;
  await runSubscription(
    {
      subscribe: async () => {
        if (++replies > 1) {
          controller.abort();
        }
        return {lastSeenEventId: 4, events: []};
      },
    } as unknown as StationClient,
    STATION,
    {signal: controller.signal, store, onEvent: () => {}},
  );
}

const pending = (id: string): Transaction => ({
  id,
  counterparty: 'rrn1friend',
  counterpartyAddress: 'rrn1friend',
  direction: 'in',
  amountCenti: 100,
  state: 'pending',
  timestamp: 1,
  nonce: 0,
});

const states = (...ids: string[]) => applyDecisions(ids.map(pending)).map(tx => tx.state);

beforeEach(() => {
  jest.restoreAllMocks();
  clearAttempts();
  dismissUnseenPayments();
  clearDecisions();
  clearOutbox();
  log.clear();
  submitted.length = 0;
  mockSigned = 0;
  loseReply = false;
  duringSubmit = () => {};
});

test('a restore drops what it lost, and keeps what was set aside', async () => {
  await pay(request(100));
  recordDecision('confirmed', {state: 'confirmed', confirmedAt: 5});
  recordDecision('aside', {state: 'set-aside'});

  addToOutbox('rrn1other', pending('elsewhere'));

  log.clear();
  await noticeRestore();

  expect(getOutbox(STATION)).toEqual([]);
  expect(getOutbox('rrn1other')).toHaveLength(1);
  // What was set aside never went to the station, so a restore cannot have lost it.
  expect(applyDecisions(['confirmed', 'aside'].map(pending)).map(tx => tx.setAside)).toEqual([
    undefined,
    true,
  ]);
  expect(states('confirmed')).toEqual(['pending']);
});

async function backgroundPassNoticesRestore(): Promise<void> {
  const store = new MemStore();
  store.map.set(
    SecureStoreKeys.NOTIFICATION_PREFS,
    new TextEncoder().encode(
      JSON.stringify({notificationsEnabled: true, backgroundSyncEnabled: true, kinds: {}}),
    ),
  );
  await setCursor(STATION, {sent: 0, answered: 500}, store);

  await runBackgroundSync({
    store,
    notifier: null,
    loadCredential: async () => wallet,
    loadStations: async () => [
      {address: STATION, host: '10.0.0.5', port: 7500, pairedAt: 1},
    ],
    makeClient: () => ({
      ...noInquiries,
      myCases: async () => ({cards: [], more: 0}),
      subscribe: async () => ({lastSeenEventId: 4, events: []}),
    }),
  });
}

test('a background pass that notices the restore clears them too', async () => {
  await pay(request(100));

  await backgroundPassNoticesRestore();

  expect(getOutbox(STATION)).toEqual([]);
});

test('an unanswered payment is kept, and pressing again presents the same record', async () => {
  loseReply = true;
  const first = await pay(request(100));
  expect(first).toMatchObject({ok: false, unanswered: {id: 'p1'}});

  log.clear();
  await noticeRestore();

  expect(hasUnansweredPayment()).toBe(true);
  expect(await pay(request(100))).toMatchObject({ok: true, id: 'p1'});
  expect(submitted).toEqual(['p1', 'p1']);
});

/** An unanswered payment that a second one then finds the station holds. */
async function foundHeld() {
  loseReply = true;
  const lost = await pay(request(100));
  await pay(request(200));
  if (lost.ok || lost.unanswered === undefined) {
    throw new Error('the first payment was answered');
  }
  return {...request(100), checking: lost.unanswered};
}

test('a check does not report a payment the restore lost as sent', async () => {
  const check = await foundHeld();

  log.clear();
  await noticeRestore();

  expect(await pay(check)).toMatchObject({ok: true, id: 'p2', repeat: false});
});

test('a check of a payment the restored station holds does not send another', async () => {
  const check = await foundHeld();

  await noticeRestore();

  expect(await pay(check)).toMatchObject({ok: true, id: 'p1', repeat: true});
  expect(submitted).toEqual(['p1']);
});

/** The app as it is while unlocked, with screens to refetch. */
async function unlocked() {
  const queryClient = new QueryClient();
  const refetch = jest.spyOn(queryClient, 'invalidateQueries');
  function Subscribed() {
    useStationSubscription();
    return null;
  }
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <QueryClientProvider client={queryClient}>
        <Subscribed />
      </QueryClientProvider>,
    );
  });
  return {refetch, lock: () => act(() => tree.unmount())};
}

test('screens refetch when the background pass is the one that notices', async () => {
  const app = await unlocked();

  await act(backgroundPassNoticesRestore);

  expect(app.refetch).toHaveBeenCalled();
  app.lock();
});

/** A payment that reached the station after the app locked. */
async function paidAfterLock() {
  duringSubmit = noteLock;
  await pay(request(100));
  expect(unseenPayments()).toHaveLength(1);
}

test('the notice that a payment arrived stays while the station holds it', async () => {
  await paidAfterLock();
  const app = await unlocked();

  await act(noticeRestore);

  expect(unseenPayments()).toHaveLength(1);
  app.lock();
});

test('the notice is dropped once the restored station does not hold it', async () => {
  await paidAfterLock();
  const app = await unlocked();

  log.clear();
  await act(noticeRestore);

  expect(unseenPayments()).toEqual([]);
  app.lock();
});

test('the notice stays when the station cannot be asked', async () => {
  await paidAfterLock();
  jest
    .spyOn(mockClient, 'signedRecord')
    .mockRejectedValue(new StationClientError('unreachable', 'Aborted'));

  const app = await unlocked();

  expect(unseenPayments()).toHaveLength(1);
  app.lock();
});

test('a check that failed at unlock is made again once the station answers', async () => {
  await paidAfterLock();
  log.clear();
  jest
    .spyOn(mockClient, 'signedRecord')
    .mockRejectedValueOnce(new StationClientError('unreachable', 'Aborted'));
  let reconnect!: () => void;
  jest.spyOn(mockClient, 'subscribe').mockImplementationOnce(
    () =>
      new Promise(resolve => {
        reconnect = () => resolve({lastSeenEventId: 0, events: []});
      }),
  );

  const app = await unlocked();
  expect(unseenPayments()).toHaveLength(1);
  await act(async () => reconnect());

  expect(unseenPayments()).toEqual([]);
  app.lock();
});

test('a restore noticed while locked is checked against on unlock', async () => {
  await paidAfterLock();
  log.clear();
  await noticeRestore();

  const app = await unlocked();

  expect(unseenPayments()).toEqual([]);
  app.lock();
});
