/**
 * @format
 *
 * What a restore may change. Drives the real storage modules over a model of the
 * Android keychain.
 */
import {Platform} from 'react-native';
import * as Keychain from 'react-native-keychain';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import type {KeychainModel} from '../__mocks__/keychainModel';
import {SecureStoreKeys} from '../src/crypto/constants';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  loadBackgroundCredential,
  provisionBackgroundCredential,
} from '../src/network/backgroundCredential';
import {addPairedStation, loadPairedStations} from '../src/network/pairedStation';
import {getCursor, setCursor} from '../src/network/stationCursor';
import {getPrefs, setBackgroundSyncEnabled} from '../src/notifications/notificationPrefs';
import {loadHeldShards, saveHeldShard} from '../src/wallet/heldShards';
import {loadProfile, saveProfile} from '../src/wallet/profile';
import {loadRecoveryConfig, saveRecoveryConfig} from '../src/wallet/recoveryConfig';
import {
  OtherIdentityError,
  restoreWallet,
  UnnamedIdentityError,
} from '../src/wallet/restore';
import {createWallet, loadWallet, Wallet} from '../src/wallet/Wallet';
import {loadVouchNicknames, saveVouchNickname} from '../src/wallet/vouchNicknames';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const NEW_PASS = 'staple gun forever';
const STATION = 'rrn1station';

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
  phone.reset();
  installSealingFfi();
});

const anotherWallet = () =>
  Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());

const restore = (wallet: Wallet, replaceOtherIdentity = false) =>
  restoreWallet(wallet, NEW_PASS, {requireBiometric: false, replaceOtherIdentity});

const piece = (originalAddress: string, holderAddress: string) => ({
  originalAddress,
  holderAddress,
  threshold: 2,
  total: 3,
  payload: 'c2VhbGVk',
  receivedAt: 1,
});

const setupFor = (originalAddress: string) =>
  saveRecoveryConfig({originalAddress, threshold: 2, total: 3, holders: [], createdAt: 1});

async function everythingBesideTheWallet() {
  await saveHeldShard(piece('rrn1friend', (await storedOwner()).address));
  await addPairedStation({address: STATION, host: '10.0.0.2', port: 7000, pairedAt: 1});
  await saveVouchNickname('rrn1neighbour', 'the baker');
  await saveProfile({nickname: 'Ada'});
  await setCursor(STATION, {sent: 0, answered: 42});
}

let owner: Wallet;
const storedOwner = async () => owner;

async function memberPhone() {
  owner = await createWallet(PASS);
  await everythingBesideTheWallet();
  return owner;
}

async function expectEverythingKept() {
  expect(Object.keys(await loadHeldShards())).toEqual(['rrn1friend']);
  expect((await loadPairedStations()).map(s => s.address)).toEqual([STATION]);
  expect(await loadVouchNicknames()).toEqual({rrn1neighbour: 'the baker'});
  expect(await loadProfile()).toEqual({nickname: 'Ada'});
}

const openedAddress = async () => (await loadWallet(NEW_PASS))?.address;

describe('the identity the phone belongs to', () => {
  test('goes back in place, with everything beside it and the background copy', async () => {
    const wallet = await memberPhone();
    await setupFor(wallet.address);
    await provisionBackgroundCredential(wallet);
    await setBackgroundSyncEnabled(true);

    await restore(wallet);

    expect(await openedAddress()).toBe(wallet.address);
    await expectEverythingKept();
    expect(await getCursor(STATION)).toBe(42);
    expect((await loadRecoveryConfig())?.originalAddress).toBe(wallet.address);
    expect((await loadBackgroundCredential())?.address).toBe(wallet.address);
    expect((await getPrefs()).backgroundSyncEnabled).toBe(true);
  });

  test('waits for the member where nothing stored says whose phone this is', async () => {
    await createWallet(PASS);
    const other = anotherWallet();
    const before = phone.services();

    await expect(restore(other)).rejects.toThrow(UnnamedIdentityError);
    expect(phone.services()).toEqual(before);

    await restore(other, true);
    expect(await openedAddress()).toBe(other.address);
  });

  test('is not called another because of one stray piece sealed to someone else', async () => {
    const wallet = await memberPhone();
    await saveHeldShard(piece('rrn1stranger', 'rrn1somebodyelse'));

    await expect(restore(wallet)).rejects.toThrow(UnnamedIdentityError);
  });

  test.each([
    ['notification preferences', SecureStoreKeys.NOTIFICATION_PREFS],
  ])('is not blocked by %s the phone cannot read', async (_, record) => {
    const wallet = await memberPhone();
    await setupFor(wallet.address);
    await setBackgroundSyncEnabled(false);
    phone.screenLock = false;
    await expect(
      getSecureStore().save(record, new Uint8Array([1]), {requireBiometric: true}),
    ).rejects.toThrow();
    phone.boot();

    await restore(wallet);

    expect(await openedAddress()).toBe(wallet.address);
  });

  test('is asked about where the held pieces that would name it cannot be read', async () => {
    const wallet = await memberPhone();
    phone.screenLock = false;
    await expect(
      getSecureStore().save(SecureStoreKeys.RECOVERY_SHARDS, new Uint8Array([1]), {
        requireBiometric: true,
      }),
    ).rejects.toThrow();
    phone.boot();

    await expect(restore(wallet)).rejects.toThrow(UnnamedIdentityError);

    await restore(wallet, true);
    expect(await openedAddress()).toBe(wallet.address);
  });

  test.each([
    ['recovery setup', (wallet: Wallet) => setupFor(wallet.address)],
    ['background copy', (wallet: Wallet) => provisionBackgroundCredential(wallet)],
  ])('is not doubted for old pieces when its own %s names it', async (_, record) => {
    const wallet = await createWallet(PASS);
    await saveHeldShard(piece('rrn1friend', 'rrn1theidentitybefore'));
    await record(wallet);

    await restore(wallet);

    expect(await openedAddress()).toBe(wallet.address);
  });
});

describe('another identity', () => {
  test.each([
    ['the recovery setup names', async (was: Wallet) => setupFor(was.address)],
    ['the background copy holds', async (was: Wallet) => provisionBackgroundCredential(was)],
    ['the held pieces are sealed to', async () => {}],
  ])('changes nothing when %s someone else', async (_, record) => {
    const wallet = await createWallet(PASS);
    await record(wallet);
    owner = wallet;
    if ((await loadRecoveryConfig()) === null && (await loadBackgroundCredential()) === null) {
      await saveHeldShard(piece('rrn1friend', wallet.address));
    }
    const before = phone.services();

    await expect(restore(anotherWallet())).rejects.toThrow(OtherIdentityError);

    expect(phone.services()).toEqual(before);
    expect((await loadWallet(PASS))?.address).toBe(wallet.address);
  });

  test('once confirmed replaces the wallet and only what was made for the old one', async () => {
    const wallet = await memberPhone();
    await setupFor(wallet.address);
    await provisionBackgroundCredential(wallet);
    await setBackgroundSyncEnabled(true);
    const other = anotherWallet();

    await restore(other, true);

    expect(await openedAddress()).toBe(other.address);
    await expectEverythingKept();
    expect(await getCursor(STATION)).toBe(0);
    expect(await loadRecoveryConfig()).toBeNull();
    expect(await loadBackgroundCredential()).toBeNull();
    expect((await getPrefs()).backgroundSyncEnabled).toBe(false);
  });
});

test('a piece left from before does not say the phone is still that identity’s', async () => {
  const before = await memberPhone();
  await restore(anotherWallet(), true);

  await expect(restore(before)).rejects.toThrow(UnnamedIdentityError);
});

describe('the event bookmark', () => {
  test.each([
    ['recovery setup', (wallet: Wallet) => setupFor(wallet.address)],
    ['background copy', (wallet: Wallet) => provisionBackgroundCredential(wallet)],
  ])('stays when the %s names the restored identity', async (_, record) => {
    const wallet = await memberPhone();
    await record(wallet);

    await restore(wallet);

    expect(await getCursor(STATION)).toBe(42);
  });

  test('goes when nothing says whose it is', async () => {
    const wallet = await memberPhone();

    await restore(wallet, true);

    expect(await getCursor(STATION)).toBe(0);
  });

  // Pieces sealed to an identity stay behind when another one takes over, so
  // they do not say whose bookmark this is.
  test('goes when only a held piece is sealed to the restored identity', async () => {
    const before = await memberPhone();
    await restore(anotherWallet(), true);
    await setCursor(STATION, {sent: 0, answered: 42});

    await restore(before, true);

    expect(await getCursor(STATION)).toBe(0);
  });

  test('goes when one record names the restored identity and another does not', async () => {
    const wallet = await memberPhone();
    await setupFor('rrn1somebodyelse');
    await provisionBackgroundCredential(wallet);

    await restore(wallet, true);

    expect(await getCursor(STATION)).toBe(0);
  });

  test('stays when the restore is refused', async () => {
    const wallet = await memberPhone();
    await setupFor(wallet.address);

    await expect(restore(anotherWallet())).rejects.toThrow(OtherIdentityError);

    expect(await getCursor(STATION)).toBe(42);
  });
});

test('once the new file is in place, a dismissed prompt cannot leave the old records', async () => {
  const wallet = await memberPhone();
  await setupFor(wallet.address);
  await provisionBackgroundCredential(wallet);
  const store = getSecureStore();
  const load = store.load.bind(store);
  const reading = jest.spyOn(store, 'load').mockImplementation((key, reportGate) =>
    key === SecureStoreKeys.WALLET_FILE_PLAIN
      ? Promise.reject(new Error('code: 13, msg: Cancel'))
      : load(key, reportGate),
  );
  const other = anotherWallet();

  await restore(other, true);

  reading.mockRestore();
  expect(await openedAddress()).toBe(other.address);
  expect(await loadRecoveryConfig()).toBeNull();
  expect(await loadBackgroundCredential()).toBeNull();
});

test('a restore the phone refuses leaves the wallet, the setup and the copy', async () => {
  const wallet = await memberPhone();
  await setupFor(wallet.address);
  await provisionBackgroundCredential(wallet);
  phone.writesUnreadable = true;

  await expect(restore(anotherWallet(), true)).rejects.toThrow();

  phone.writesUnreadable = false;
  phone.boot();
  expect((await loadWallet(PASS))?.address).toBe(wallet.address);
  expect((await loadRecoveryConfig())?.originalAddress).toBe(wallet.address);
  expect((await loadBackgroundCredential())?.address).toBe(wallet.address);
});
