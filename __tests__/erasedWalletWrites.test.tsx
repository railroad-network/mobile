/**
 * @format
 *
 * A write still waiting on the station when its wallet is erased or replaced is
 * not signed and sent by that wallet afterwards.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import {getRrnCryptoFfi, type WalletContents} from '../src/crypto/ffi';
import {utf8ToBytes} from '../src/crypto/utf8';
import type {SecureStore} from '../src/crypto/SecureStore';
import {useSubmitVouch} from '../src/ledger/useLedger';
import {forgetWalletMemory} from '../src/ledger/walletMemory';
import {useCreateListing, useOpenInquiry, useSendInquiryMessage} from '../src/marketplace/useMarketplace';
import {addPairedStation} from '../src/network/pairedStation';
import {StationClient} from '../src/network/StationClient';
import {createWallet, type Wallet} from '../src/wallet/Wallet';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);

let mockClient: unknown;
let mockWallet: unknown;
jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: mockWallet}),
}));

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

const STATION = 'rrn1station';
const ID = '11'.repeat(32);

/** Every message any wallet signed. */
let signed: Uint8Array[];

beforeEach(() => {
  signed = [];
  installSealingFfi();
  const ffi = getRrnCryptoFfi();
  const createNew = ffi.WalletContents.createNew;
  ffi.WalletContents.createNew = () =>
    ({
      ...createNew(),
      keypair: () => ({
        sign: (message: Uint8Array) => {
          signed.push(message);
          return {toBytes: () => new Uint8Array(64)};
        },
      }),
    }) as unknown as WalletContents;
  ffi.canonicalBytes = (json: string) => utf8ToBytes(json);
  ffi.Hash = {of: () => ({toHex: () => ID})} as never;
  ffi.PublicKey.fromAddress = (address: string) =>
    ({toBytes: () => utf8ToBytes(address), seal: (bytes: Uint8Array) => bytes}) as never;
});

/** A station whose first answer waits. */
function heldRead() {
  let answer!: () => void;
  const reply = new Promise<{community: string}>(resolve => {
    answer = () => resolve({community: 'Elm'});
  });
  return {whoami: () => reply, answer};
}

function hook<T>(use: () => T): T {
  let value!: T;
  function Probe() {
    value = use();
    return null;
  }
  act(() => {
    ReactTestRenderer.create(
      <QueryClientProvider client={new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}})}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  return value;
}

async function memberWallet(): Promise<Wallet> {
  const wallet = await createWallet('correct horse battery', new MemStore());
  mockWallet = wallet;
  return wallet;
}

const gone = {ok: false, failure: {outcome: 'not-sent', cause: {problem: 'wallet-gone'}}};

describe('erased while the station had not answered the read before signing', () => {
  const station = () => {
    const read = heldRead();
    const submit = jest.fn(async () => ({vouchId: 'v', listingId: 'l'}));
    mockClient = {stationAddress: STATION, whoami: read.whoami, submitVouch: submit, submitListing: submit};
    return {read, submit};
  };

  test.each([
    ['a vouch', () => {
      const vouch = hook(useSubmitVouch);
      return () => vouch('rrn1friend', 'a good neighbour', 100);
    }],
    ['a listing', () => {
      const publish = hook(useCreateListing);
      return () =>
        publish({
          surface: 'commons',
          category: 'food',
          title: 'Seed potatoes',
          description: 'A sack',
          amountCenti: 100,
          pricingModel: 'fixed',
          negotiable: false,
          availabilityStatus: 'available',
          capacity: null,
          nextSlot: null,
          minReputation: 0,
          communityMemberOnly: false,
          oracleTier: 1,
          expiresAt: null,
        });
    }],
  ])('%s is neither signed nor sent', async (_, prepare) => {
    await memberWallet();
    const {read, submit} = station();
    const send = prepare() as () => Promise<unknown>;

    const result = send();
    forgetWalletMemory();
    read.answer();

    expect(await result).toMatchObject(gone);
    expect(signed).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('replaced while the station had not answered the read before sending', () => {
  async function station() {
    const wallet = await memberWallet();
    const store = new MemStore();
    await addPairedStation({address: STATION, host: '10.0.0.5', port: 7500, pairedAt: 1}, store);
    const post = jest.fn(async () => {
      throw new Error('out of reach');
    });
    const client = new StationClient(wallet, STATION, {store, fetchImpl: post as never});
    const read = heldRead();
    client.whoami = read.whoami as never;
    mockClient = client;
    return {read, post};
  }

  test.each([
    ['an inquiry', () => {
      const open = hook(useOpenInquiry);
      return () => open({listingId: ID, message: 'still there?', offerCenti: null});
    }],
    ['a message', () => {
      const message = hook(useSendInquiryMessage);
      return () => message({inquiryId: ID, body: 'yes', counterOfferCenti: null});
    }],
  ])('%s is not sent', async (_, prepare) => {
    const {read, post} = await station();
    const send = prepare();

    const result = send();
    // The record itself was signed while its wallet was still the phone's.
    await act(async () => {});
    const before = signed.length;
    forgetWalletMemory('rrn1someoneelse');
    read.answer();

    expect(await result).toMatchObject(gone);
    expect(signed).toHaveLength(before);
    expect(post).not.toHaveBeenCalled();
  });

  test('restoring the same identity lets it go on', async () => {
    const {read, post} = await station();
    const open = hook(useOpenInquiry);

    const result = open({listingId: ID, message: 'still there?', offerCenti: null});
    await act(async () => {});
    forgetWalletMemory((mockWallet as Wallet).address);
    read.answer();
    await result;

    expect(post).toHaveBeenCalled();
  });
});
