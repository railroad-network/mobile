/**
 * @format
 *
 * A phone that will no longer release the stored wallet has a way back from the
 * lock screen. Drives the whole app over a model of the Android keychain.
 */
import React from 'react';
import {AppState, Platform, type AppStateStatus} from 'react-native';
import {QueryClient} from '@tanstack/react-query';
import * as Keychain from 'react-native-keychain';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import type {KeychainModel} from '../__mocks__/keychainModel';
import App from '../src/App';
import {bytesToBase64} from '../src/crypto/base64';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {loadHeldShards, saveHeldShard} from '../src/wallet/heldShards';
import {saveProfile} from '../src/wallet/profile';
import {createWallet, loadWallet, saveWalletToBytes, Wallet} from '../src/wallet/Wallet';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);
// Without native insets the real provider renders nothing.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const EXPORT_PASS = 'an export from before';
const NEW_PASS = 'staple gun forever';
const OFFER = 'Restore this wallet';

type Renderer = ReactTestRenderer.ReactTestRenderer;
let app: Renderer;
let appStateListeners: ((state: AppStateStatus) => void)[];

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
  phone.reset();
  installSealingFfi();
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.push(listener);
    return {
      remove: () => appStateListeners.splice(appStateListeners.indexOf(listener), 1),
    } as never;
  });
});

afterEach(async () => {
  await act(async () => app.unmount());
  jest.useRealTimers();
});

const settle = (ms = 10) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

/** The topmost control with this label: screens under it stay mounted. */
function control(label: string, handler: 'onPress' | 'onChangeText') {
  const found = app.root.findAll(
    n => n.props.accessibilityLabel === label && typeof n.props[handler] === 'function',
  );
  if (found.length === 0) {
    throw new Error(`no ${label}`);
  }
  return found[found.length - 1];
}

const offered = (label: string) =>
  app.root.findAll(n => n.props.accessibilityLabel === label).length > 0;

async function press(label: string) {
  await act(async () => control(label, 'onPress').props.onPress());
  await settle();
}

async function type(label: string, value: string) {
  await act(async () => control(label, 'onChangeText').props.onChangeText(value));
}

const shown = () => JSON.stringify(app.toJSON());

const leaveAndReturn = () =>
  act(async () => {
    [...appStateListeners].forEach(listener => listener('background'));
    [...appStateListeners].forEach(listener => listener('active'));
  });

async function launch() {
  await act(async () => {
    app = ReactTestRenderer.create(<App />);
  });
  await settle();
}

async function unlock(passphrase = PASS) {
  await type('Passphrase', passphrase);
  await press('Unlock');
}

/** A wallet with a piece held for a friend beside it, and a nickname. */
async function memberPhone(options: {locked: boolean}) {
  const wallet = await createWallet(PASS, undefined, {requireBiometric: options.locked});
  await saveHeldShard({
    originalAddress: 'rrn1friend',
    holderAddress: wallet.address,
    threshold: 2,
    total: 3,
    payload: 'c2VhbGVk',
    receivedAt: 1,
  });
  await saveProfile({nickname: 'Ada Stored'});
  phone.boot();
  return {
    address: wallet.address,
    export: bytesToBase64(await saveWalletToBytes(wallet, EXPORT_PASS)),
  };
}

async function exportOfAnotherIdentity() {
  const other = Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());
  return bytesToBase64(await saveWalletToBytes(other, EXPORT_PASS));
}

async function restoreUpToNotNow(exported: string) {
  await press(OFFER);
  await press('Recover from an exported wallet');
  await type('Wallet export', exported);
  await type('Export passphrase', EXPORT_PASS);
  await press('Continue');
  await type('Passphrase', NEW_PASS);
  await type('Confirm passphrase', NEW_PASS);
  await press('Continue');
  await press('Not now');
}

async function restoreUpToSave(exported: string) {
  await restoreUpToNotNow(exported);
  await settle(5000);
}

const lockedOut = async () => {
  await launch();
  await unlock();
};

test('a wallet the phone will not release is restored, and held pieces stay', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();

  expect(shown()).toContain('your passphrase was not checked');
  await restoreUpToSave(member.export);

  expect(offered('Unlock')).toBe(false);
  phone.boot();
  expect((await loadWallet(NEW_PASS))?.address).toBe(member.address);
  expect(Object.keys(await loadHeldShards())).toEqual(['rrn1friend']);
});

test('nothing stored is shown on the way to a restore', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await press(OFFER);

  expect(shown()).toContain('wallet export');
  expect(shown()).toContain('recovery circle');
  expect(shown()).not.toContain('Ada Stored');
  expect(shown()).not.toContain('rrn1friend');
  expect(offered('Create a new wallet instead')).toBe(false);
});

test('leaving half way changes nothing', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();

  await press(OFFER);
  await press('Recover from an exported wallet');
  await type('Wallet export', member.export);
  await type('Export passphrase', EXPORT_PASS);
  await press('Continue');

  expect(phone.services()).toEqual(before);
});

test('a wrong passphrase offers no restore', async () => {
  await memberPhone({locked: false});
  await launch();
  await unlock('not the passphrase');

  expect(shown()).toContain('That passphrase didn’t unlock your wallet.');
  expect(offered(OFFER)).toBe(false);
});

test('a cancelled fingerprint offers no restore and can be tried again', async () => {
  await memberPhone({locked: true});
  phone.prompt = 'cancel';
  await lockedOut();

  expect(offered(OFFER)).toBe(false);
  expect(shown()).not.toContain('your passphrase was not checked');

  phone.prompt = 'succeed';
  await press('Unlock');
  expect(offered('Unlock')).toBe(false);
});

test('another identity is named before anything is replaced', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();

  await restoreUpToSave(await exportOfAnotherIdentity());

  expect(shown()).toContain('This is a different identity');
  expect(shown()).not.toContain('Ada Stored');
  expect(phone.services()).toEqual(before);

  await press('Keep the stored wallet');
  expect(offered('Unlock')).toBe(true);
  expect(phone.services()).toEqual(before);
});

test('another identity replaces the wallet only once the member says so', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToSave(await exportOfAnotherIdentity());

  await press('Replace it anyway');
  await settle(5000);

  expect(offered('Unlock')).toBe(false);
  phone.boot();
  expect((await loadWallet(NEW_PASS))?.address).not.toBe(member.address);
  expect(Object.keys(await loadHeldShards())).toEqual(['rrn1friend']);
});

test('leaving the app while it restores ends at the lock screen', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToNotNow(member.export);

  await leaveAndReturn();
  await settle(5000);

  expect(offered('Unlock')).toBe(true);
  expect(offered('Confirm passphrase')).toBe(false);
  expect(shown()).not.toContain('Ada Stored');
  phone.boot();
  await unlock(NEW_PASS);
  expect(offered('Unlock')).toBe(false);
});

test('nothing the replaced wallet fetched is kept', async () => {
  const cleared = jest.spyOn(QueryClient.prototype, 'clear');
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();

  await press(OFFER);

  expect(cleared).toHaveBeenCalled();
  cleared.mockRestore();
});

test('leaving the app before saying to replace does not lock the restored wallet', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToSave(await exportOfAnotherIdentity());

  await leaveAndReturn();
  await press('Replace it anyway');
  await settle(5000);

  expect(offered('Unlock')).toBe(false);
});
