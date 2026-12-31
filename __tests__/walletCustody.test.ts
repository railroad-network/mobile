/**
 * @format
 *
 * The stored wallet survives whatever goes wrong while the app changes how it is
 * stored. Drives the real wallet and secure-store modules over a model of the
 * Android keychain.
 */
import {Platform} from 'react-native';
import * as Keychain from 'react-native-keychain';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import type {KeychainModel} from '../__mocks__/keychainModel';
import {SecureStoreKeys} from '../src/crypto/constants';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  changePassphrase,
  createWallet,
  loadWallet,
  saveWalletToBytes,
  setBiometricUnlock,
} from '../src/wallet/Wallet';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const NEW_PASS = 'staple gun forever';

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
  phone.reset();
  installSealingFfi();
});

async function makeWallet(locked: boolean): Promise<string> {
  const wallet = await createWallet(PASS, undefined, {requireBiometric: locked});
  phone.boot();
  return wallet.address;
}

async function addressOpenedBy(passphrase: string): Promise<string | undefined> {
  return (await loadWallet(passphrase))?.address;
}

describe('a refused change leaves the wallet openable', () => {
  test('turning the lock on with no screen lock', async () => {
    const address = await makeWallet(false);
    phone.screenLock = false;

    await expect(setBiometricUnlock(true)).rejects.toThrow();

    expect(await addressOpenedBy(PASS)).toBe(address);
  });

  test('changing the passphrase after "Not now" with no screen lock', async () => {
    const address = await makeWallet(false);
    phone.screenLock = false;

    await changePassphrase(PASS, NEW_PASS);

    expect(await addressOpenedBy(NEW_PASS)).toBe(address);
  });

  test('turning the lock on and cancelling the prompt, asked once', async () => {
    const address = await makeWallet(false);
    phone.prompt = 'cancel';

    await expect(setBiometricUnlock(true)).rejects.toThrow();

    expect(phone.prompts).toBe(1);
    expect(await addressOpenedBy(PASS)).toBe(address);
  });
});

/** Stores a wallet the way the app did before it kept the lock in the slot. */
async function storeAsThePreviousApp(locked: boolean): Promise<string> {
  const wallet = await createWallet(PASS);
  const bytes = await saveWalletToBytes(wallet, PASS);
  phone.reset();
  await getSecureStore().save(SecureStoreKeys.WALLET_FILE, bytes, {requireBiometric: locked});
  phone.boot();
  return wallet.address;
}

test.each([false, true])('a wallet the previous app stored (locked: %s) opens', async locked => {
  const address = await storeAsThePreviousApp(locked);

  expect(await addressOpenedBy(PASS)).toBe(address);
  phone.boot();
  expect(await addressOpenedBy(PASS)).toBe(address);
});
