/**
 * @format
 *
 * What is left on the phone after the last station is unpaired, after a
 * background wake with nothing to sync, and after a factory reset, including one
 * that stops part-way. Runs the real storage code over a model of the Android
 * keychain.
 */
import {noInquiries} from '../__mocks__/noInquiries';
import React from 'react';
import {Platform} from 'react-native';
import {NavigationContainer} from '@react-navigation/native';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import * as Keychain from 'react-native-keychain';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import type {KeychainModel} from '../__mocks__/keychainModel';
import {SecureStoreKeys} from '../src/crypto/constants';
import {getSecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {RootNavigator} from '../src/navigation/RootNavigator';
import {
  hasBackgroundCredential,
  provisionBackgroundCredential,
} from '../src/network/backgroundCredential';
import {runBackgroundSync} from '../src/network/backgroundSync';
import {addPairedStation, loadPairedStations} from '../src/network/pairedStation';
import {getCursor, setCursor} from '../src/network/stationCursor';
import {nextNonce} from '../src/network/stationNonce';
import {getPrefs, setBackgroundSyncEnabled} from '../src/notifications/notificationPrefs';
import {NotificationSettings} from '../src/screens/main/NotificationSettings';
import {PairedStations} from '../src/screens/main/PairedStations';
import {ThemeProvider} from '../src/theme';
import {createWallet, factoryReset, hasWallet, type Wallet} from '../src/wallet/Wallet';
import {useWalletSession, WalletSessionProvider, type WalletSession} from '../src/wallet/WalletSession';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);
// The screens read insets, and there are no native ones here.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  const React2 = require('react');
  return {...actual, useFocusEffect: (cb: () => void) => React2.useEffect(cb, [cb])};
});

jest.mock('../src/notifications/batteryOptimization', () => ({
  requestBatteryExemption: async () => true,
}));

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const HOME = {address: 'rrn1home', host: '10.0.0.5', port: 7500, pairedAt: 1};
const AWAY = {address: 'rrn1away', host: '10.0.0.6', port: 7500, pairedAt: 2};
const BG_KEYS = [SecureStoreKeys.BG_SYNC_BLOB, SecureStoreKeys.BG_SYNC_SECRET] as const;

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
  phone.reset();
  installSealingFfi();
});

const trees: ReactTestRenderer.ReactTestRenderer[] = [];
afterEach(() => {
  act(() => trees.splice(0).forEach(tree => tree.unmount()));
});

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
  }
}

async function render(element: React.ReactElement) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(element);
  });
  trees.push(tree);
  await flush();
  return tree;
}

/** A member with background sync on, paired to `stations`. */
async function member(...stations: (typeof HOME)[]): Promise<Wallet> {
  const wallet = await createWallet(PASS);
  for (const station of stations) {
    await addPairedStation(station);
    await setCursor(station.address, {sent: 0, answered: 40});
    await nextNonce(station.address);
  }
  await provisionBackgroundCredential(wallet);
  await setBackgroundSyncEnabled(true);
  return wallet;
}

const backgroundKeys = () => phone.services().filter(s => (BG_KEYS as readonly string[]).includes(s));

describe('unpairing', () => {
  const textOf = (tree: ReactTestRenderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

  const screen = () =>
    render(
      <QueryClientProvider client={new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}})}>
        <ThemeProvider>
          <WalletSessionProvider>
            <PairedStations navigation={{goBack() {}} as never} route={{} as never} />
          </WalletSessionProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );

  /** Confirms the removal of the first station listed. */
  async function unpairFirst(tree: ReactTestRenderer.ReactTestRenderer) {
    for (let press = 0; press < 2; press++) {
      const [button] = tree.root.findAll(
        n => n.props.accessibilityLabel === 'Unpair' && n.props.onPress,
      );
      await act(async () => button.props.onPress());
      await flush();
    }
  }

  test('the last station takes the background key, the switch and the bookmark', async () => {
    await member(HOME);
    const counter = await getSecureStore().load(SecureStoreKeys.STATION_NONCES);
    const tree = await screen();

    await unpairFirst(tree);

    expect(await loadPairedStations()).toEqual([]);
    expect(backgroundKeys()).toEqual([]);
    expect((await getPrefs()).backgroundSyncEnabled).toBe(false);
    expect(await getCursor(HOME.address)).toBe(0);
    // A later pairing must never send a lower request counter.
    expect(await getSecureStore().load(SecureStoreKeys.STATION_NONCES)).toEqual(counter);
    expect(textOf(tree)).toContain('Background sync is off');
  });

  test('one of two keeps background sync and the other bookmark', async () => {
    await member(HOME, AWAY);
    const tree = await screen();

    await unpairFirst(tree);

    expect((await loadPairedStations()).map(s => s.address)).toEqual([HOME.address]);
    expect(backgroundKeys()).toHaveLength(2);
    expect((await getPrefs()).backgroundSyncEnabled).toBe(true);
    expect(await getCursor(HOME.address)).toBe(40);
    expect(await getCursor(AWAY.address)).toBe(0);
    expect(textOf(tree)).not.toContain('Background sync is off');
  });

  test('a key the phone will not delete leaves the station listed, and again finishes', async () => {
    await member(HOME);
    phone.resetRefused.add(SecureStoreKeys.BG_SYNC_SECRET);
    const tree = await screen();

    await unpairFirst(tree);

    expect(await loadPairedStations()).toHaveLength(1);
    expect(textOf(tree)).toContain('Couldn’t unpair');

    phone.resetRefused.clear();
    await unpairFirst(tree);

    expect(await loadPairedStations()).toEqual([]);
    expect(backgroundKeys()).toEqual([]);
    expect(textOf(tree)).toContain('Background sync is off');
  });

  test('the member is told even when a later step fails', async () => {
    await member(HOME);
    const store = getSecureStore();
    const write = store.save.bind(store);
    // The bookmark cannot be rewritten.
    const save = jest.spyOn(store, 'save').mockImplementation(async (key, value, options) => {
      if (key === SecureStoreKeys.STATION_CURSORS) {
        throw new Error('the keystore refused the write');
      }
      await write(key, value, options);
    });
    const tree = await screen();

    await unpairFirst(tree);

    save.mockRestore();
    expect(await loadPairedStations()).toHaveLength(1);
    expect(textOf(tree)).toContain('Background sync is off');
  });
});

describe('a background wake', () => {
  const idle = {
    ...noInquiries,
    myCases: async () => ({cards: [], more: 0}),
    subscribe: async () => ({lastSeenEventId: 40, events: []}),
  };
  const wake = (loadCredential: jest.Mock) =>
    runBackgroundSync({notifier: null, loadCredential, makeClient: () => idle});

  test('with no station removes the key without opening it', async () => {
    // How an earlier build left a phone that unpaired its last station.
    await member();
    const open = jest.fn();

    expect((await wake(open)).skipped).toBe('no-station');

    expect(open).not.toHaveBeenCalled();
    expect(backgroundKeys()).toEqual([]);
    expect((await getPrefs()).backgroundSyncEnabled).toBe(false);
  });

  test('with the switch off removes a key left behind', async () => {
    await member(HOME);
    await setBackgroundSyncEnabled(false);
    const open = jest.fn();

    expect((await wake(open)).skipped).toBe('disabled');

    expect(open).not.toHaveBeenCalled();
    expect(backgroundKeys()).toEqual([]);
  });

  test('with a station keeps the key', async () => {
    const wallet = await member(HOME);

    expect((await wake(jest.fn(async () => wallet))).skipped).toBeNull();

    expect(backgroundKeys()).toHaveLength(2);
  });

  test('while the switch is being turned on leaves the new key', async () => {
    const wallet = await createWallet(PASS);
    await addPairedStation(HOME);
    let session!: WalletSession;
    function Probe() {
      session = useWalletSession();
      return null;
    }
    const tree = await render(
      <ThemeProvider>
        <WalletSessionProvider>
          <Probe />
          <NotificationSettings navigation={{goBack() {}} as never} route={{} as never} />
        </WalletSessionProvider>
      </ThemeProvider>,
    );
    await act(async () => session.adopt(wallet));
    const store = getSecureStore();
    const write = store.save.bind(store);
    let woken: Promise<unknown> | undefined;
    const save = jest.spyOn(store, 'save').mockImplementation(async (key, value, options) => {
      // The key is stored and the switch still reads off.
      if (key === SecureStoreKeys.NOTIFICATION_PREFS && woken === undefined) {
        woken = wake(jest.fn(async () => null));
        for (let tick = 0; tick < 10; tick++) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }
      await write(key, value, options);
    });

    const [toggle] = tree.root.findAll(
      n => n.props.accessibilityLabel === 'Sync while the app is closed' && n.props.onValueChange,
    );
    await act(async () => toggle.props.onValueChange(true));
    await flush();
    await woken;
    save.mockRestore();

    expect((await getPrefs()).backgroundSyncEnabled).toBe(true);
    expect(backgroundKeys()).toHaveLength(2);
  });

  test('that is answered after a factory reset stores nothing', async () => {
    const wallet = await member(HOME);

    await runBackgroundSync({
      notifier: null,
      loadCredential: async () => wallet,
      makeClient: () => ({
        ...noInquiries,
        myCases: idle.myCases,
        subscribe: async () => {
          await factoryReset();
          return {lastSeenEventId: 41, events: []};
        },
      }),
    });

    expect(phone.services()).toEqual([]);
  });
});

describe('a factory reset', () => {
  async function erasable() {
    await member(HOME);
    await getSecureStore().save(SecureStoreKeys.PROFILE, utf8ToBytes('{}'));
    await getSecureStore().save(SecureStoreKeys.RECOVERY_SHARDS, utf8ToBytes('{}'));
    phone.boot();
  }

  test('that stops at any step still shows the wallet, and can be repeated', async () => {
    await erasable();
    const everything = phone.services();
    await factoryReset();
    const steps = phone.steps.length;
    expect(phone.services()).toEqual([]);
    expect(steps).toBeGreaterThanOrEqual(2 * everything.length);

    for (let stop = 0; stop < steps; stop++) {
      phone.reset();
      await erasable();
      phone.killAt = stop;
      await expect(factoryReset()).rejects.toThrow('KILLED');
      phone.boot();

      const left = phone.services();
      const walletShown = await hasWallet();
      // Nothing of this identity outlives the wallet that the phone shows.
      expect({stop, walletShown, left: walletShown ? [] : left}).toEqual({
        stop,
        walletShown,
        left: [],
      });
      // The copy that signs unattended is the first to go.
      if (left.length < everything.length) {
        expect({stop, signs: await hasBackgroundCredential()}).toEqual({stop, signs: false});
      }

      await factoryReset();
      expect(phone.services()).toEqual([]);
    }
  });

  test('leaves no wallet in the session and no cached reads', async () => {
    await createWallet(PASS);
    const queryClient = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}});
    let session!: WalletSession;
    function Probe() {
      session = useWalletSession();
      return null;
    }
    await render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <WalletSessionProvider>
            <Probe />
            <NavigationContainer>
              <RootNavigator />
            </NavigationContainer>
          </WalletSessionProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );
    await act(async () => {
      await session.unlock(PASS);
    });
    await flush();
    // Inquiry and contract reads are not keyed by who asked.
    const inquiry = ['marketplace', 'inquiry', HOME.address, 'i1'];
    queryClient.setQueryData(inquiry, {message: 'for the erased member'});

    await factoryReset();
    await act(async () => {
      await session.refresh();
    });
    await flush();

    expect(session.hasWallet).toBe(false);
    expect(session.wallet).toBeNull();
    expect(queryClient.getQueryData(inquiry)).toBeUndefined();
    queryClient.clear();
  });
});
