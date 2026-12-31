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
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  changePassphrase,
  createWallet,
  hasWallet,
  isBiometricUnlockOn,
  loadWallet,
  persistWallet,
  saveWalletToBytes,
  setBiometricUnlock,
  Wallet,
  WalletUnreadableError,
} from '../src/wallet/Wallet';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const NEW_PASS = 'staple gun forever';

const PLAIN = SecureStoreKeys.WALLET_FILE_PLAIN;
const GATED = SecureStoreKeys.WALLET_FILE_GATED;
const OLD = SecureStoreKeys.WALLET_FILE;

const onPlatform = (os: 'ios' | 'android') =>
  Object.defineProperty(Platform, 'OS', {value: os, configurable: true});

beforeEach(() => {
  onPlatform('android');
  phone.reset();
  installSealingFfi();
});

async function makeWallet(locked: boolean): Promise<string> {
  const wallet = await createWallet(PASS, undefined, {requireBiometric: locked});
  phone.boot();
  return wallet.address;
}

/** Stores a wallet the way the app did before the lock state was in the slot. */
async function storeAsThePreviousApp(locked: boolean): Promise<string> {
  const wallet = await createWallet(PASS);
  const bytes = await saveWalletToBytes(wallet, PASS);
  phone.reset();
  await getSecureStore().save(OLD, bytes, {requireBiometric: locked});
  phone.boot();
  return wallet.address;
}

async function addressOpenedBy(passphrase: string): Promise<string | undefined> {
  return (await loadWallet(passphrase))?.address;
}

/** Writes an entry whose key is gone, as a refused write over a key does. */
async function leaveUnreadableEntry(service: string): Promise<void> {
  await getSecureStore().save(service, new Uint8Array([1]));
  phone.screenLock = false;
  await expect(
    getSecureStore().save(service, new Uint8Array([2]), {requireBiometric: true}),
  ).rejects.toThrow();
  phone.screenLock = true;
  phone.boot();
}

describe('a refused change leaves the wallet openable', () => {
  test('turning the lock on with no screen lock', async () => {
    const address = await makeWallet(false);
    phone.screenLock = false;

    await expect(setBiometricUnlock(true)).rejects.toThrow();

    expect(await addressOpenedBy(PASS)).toBe(address);
    expect(await isBiometricUnlockOn()).toBe(false);
  });

  test('changing the passphrase after "Not now" with no screen lock', async () => {
    const address = await makeWallet(false);
    phone.screenLock = false;

    await changePassphrase(PASS, NEW_PASS);

    expect(await addressOpenedBy(NEW_PASS)).toBe(address);
    expect(await isBiometricUnlockOn()).toBe(false);
  });

  test('turning the lock on and cancelling the prompt, asked once', async () => {
    const address = await makeWallet(false);
    phone.prompt = 'cancel';

    await expect(setBiometricUnlock(true)).rejects.toThrow();

    expect(phone.prompts).toBe(1);
    expect(await addressOpenedBy(PASS)).toBe(address);
  });

  test.each([
    ['turning the lock off', () => setBiometricUnlock(false)],
    ['changing the passphrase', () => changePassphrase(PASS, NEW_PASS)],
  ])('%s and cancelling the prompt', async (_, change) => {
    const address = await makeWallet(true);
    phone.prompt = 'cancel';

    await expect(change()).rejects.toThrow(WalletUnreadableError);

    phone.boot();
    phone.prompt = 'succeed';
    expect(await addressOpenedBy(PASS)).toBe(address);
    expect(await isBiometricUnlockOn()).toBe(true);
  });
});

type Stored = (locked: boolean) => Promise<string>;

const CHANGES: [string, Stored, boolean, () => Promise<unknown>][] = [
  ['turning the lock on', makeWallet, false, () => setBiometricUnlock(true)],
  ['turning the lock off', makeWallet, true, () => setBiometricUnlock(false)],
  ['changing the passphrase, lock off', makeWallet, false, () => changePassphrase(PASS, NEW_PASS)],
  ['changing the passphrase, lock on', makeWallet, true, () => changePassphrase(PASS, NEW_PASS)],
  ...[false, true].flatMap((locked): [string, Stored, boolean, () => Promise<unknown>][] => {
    const of = `a previous-app wallet, lock ${locked ? 'on' : 'off'}`;
    return [
      [`unlocking ${of}`, storeAsThePreviousApp, locked, () => loadWallet(PASS)],
      [`switching the lock of ${of}`, storeAsThePreviousApp, locked, () => setBiometricUnlock(!locked)],
      [`changing the passphrase of ${of}`, storeAsThePreviousApp, locked, () => changePassphrase(PASS, NEW_PASS)],
    ];
  }),
];

/** Whichever passphrase opens the wallet now: the change may or may not have landed. */
async function passphraseThatOpens(address: string): Promise<string> {
  for (const passphrase of [PASS, NEW_PASS]) {
    const opened = await addressOpenedBy(passphrase).catch(() => undefined);
    if (opened === address) return passphrase;
  }
  throw new Error(`no passphrase opens the wallet; stored: ${phone.services()}`);
}

describe.each(CHANGES)('%s, interrupted', (name, stored, locked, change) => {
  const passphraseAfter = name.startsWith('changing the passphrase') ? NEW_PASS : PASS;

  async function interruptedAt(step: number): Promise<{address: string; died: boolean}> {
    phone.reset();
    installSealingFfi();
    const address = await stored(locked);
    phone.killAt = step;
    await change().catch(() => {});
    const died = phone.dead;
    phone.boot();
    return {address, died};
  }

  test('at any step, one passphrase still opens the wallet, and one copy remains', async () => {
    let step = 0;
    for (let died = true; died; step++) {
      const after = await interruptedAt(step);
      died = after.died;

      const passphrase = await passphraseThatOpens(after.address);

      expect(phone.services()).toHaveLength(1);
      expect(await isBiometricUnlockOn()).toBe(phone.services()[0] === GATED);
      expect(await addressOpenedBy(passphrase)).toBe(after.address);
    }
    expect(step).toBeGreaterThan(1);
  });

  test('at any step, doing it again afterwards completes it', async () => {
    let step = 0;
    for (let died = true; died; step++) {
      const after = await interruptedAt(step);
      died = after.died;
      if ((await passphraseThatOpens(after.address)) !== PASS) continue;
      phone.boot();

      await change();

      expect(await passphraseThatOpens(after.address)).toBe(passphraseAfter);
      expect(phone.services()).toHaveLength(1);
    }
  });
});

describe('a copy that cannot be read', () => {
  test.each([
    [PLAIN, GATED, true],
    [GATED, PLAIN, false],
    [PLAIN, OLD, false],
    [OLD, PLAIN, false],
    [OLD, GATED, true],
  ])('in %s does not hide the one in %s', async (dead, good, locked) => {
    const wallet = await createWallet(PASS);
    const bytes = await saveWalletToBytes(wallet, PASS);
    phone.reset();
    await getSecureStore().save(good, bytes, {requireBiometric: locked});
    await leaveUnreadableEntry(dead);

    expect(await addressOpenedBy(PASS)).toBe(wallet.address);
    // The unreadable entry goes; an old-slot file it was in the way of moves next time.
    phone.boot();
    expect(await addressOpenedBy(PASS)).toBe(wallet.address);
    expect(phone.services()).toEqual([good === OLD ? PLAIN : good]);
  });

  test('because the phone cannot even say whether it is there does not hide the rest', async () => {
    const address = await makeWallet(false);
    const has = jest.mocked(Keychain.hasGenericPassword);
    const real = has.getMockImplementation()!;
    has.mockImplementation(async options => {
      if (options?.service === GATED) throw new Error('storage read failed');
      return real(options);
    });

    try {
      expect(await hasWallet()).toBe(true);
      expect(await addressOpenedBy(PASS)).toBe(address);
    } finally {
      has.mockImplementation(real);
    }
  });

  test('is reported as the phone refusing, when it is the only one', async () => {
    await makeWallet(true);
    phone.removeScreenLock();

    await expect(loadWallet(PASS)).rejects.toThrow(WalletUnreadableError);
    expect(await hasWallet()).toBe(true);
  });
});

test.each([
  ['the gated slot', () => makeWallet(true)],
  ['the previous layout', () => storeAsThePreviousApp(true)],
])('a cancelled unlock is asked once: %s', async (_, stored) => {
  const address = await stored();
  phone.prompt = 'cancel';

  await expect(loadWallet(PASS)).rejects.toThrow(WalletUnreadableError);
  expect(phone.prompts).toBe(1);

  phone.boot();
  phone.prompt = 'succeed';
  expect(await addressOpenedBy(PASS)).toBe(address);
});

test('a cancelled unlock is asked once when both layouts hold a gated copy', async () => {
  const wallet = await createWallet(PASS);
  const bytes = await saveWalletToBytes(wallet, PASS);
  phone.reset();
  await getSecureStore().save(OLD, bytes, {requireBiometric: true});
  await getSecureStore().save(GATED, bytes, {requireBiometric: true});
  phone.boot();
  phone.prompt = 'cancel';

  await expect(loadWallet(PASS)).rejects.toThrow(WalletUnreadableError);

  expect(phone.prompts).toBe(1);
});

describe('a previous-app wallet', () => {
  test.each([false, true])('moves to the slot for its lock state (locked: %s)', async locked => {
    const address = await storeAsThePreviousApp(locked);

    expect(await addressOpenedBy(PASS)).toBe(address);

    expect(phone.services()).toEqual([locked ? GATED : PLAIN]);
    expect(await isBiometricUnlockOn()).toBe(locked);
  });

  test('still opens after a wrong passphrase was tried on it', async () => {
    const address = await storeAsThePreviousApp(false);

    await expect(loadWallet('not the passphrase')).rejects.toThrow('wrong passphrase');

    expect(await addressOpenedBy(PASS)).toBe(address);
  });

  // iOS does not say whether an entry is behind the gate.
  test.each([false, true])(
    'on a phone that cannot say its lock state, stays put until it is changed (locked: %s)',
    async locked => {
      const address = await storeAsThePreviousApp(locked);
      onPlatform('ios');

      expect(await addressOpenedBy(PASS)).toBe(address);
      expect(phone.services()).toEqual([OLD]);

      phone.boot();
      await changePassphrase(PASS, NEW_PASS);
      expect(phone.services()).toEqual([PLAIN]);
      expect(await addressOpenedBy(NEW_PASS)).toBe(address);
    },
  );
});

test('of two readable copies, the one that needs no prompt is kept', async () => {
  const address = await makeWallet(false);
  phone.resetRefused.add(PLAIN);
  await setBiometricUnlock(true);
  phone.resetRefused.clear();
  expect(phone.services()).toEqual([GATED, PLAIN]);
  phone.boot();

  expect(await addressOpenedBy(PASS)).toBe(address);

  expect(phone.prompts).toBe(0);
  expect(phone.services()).toEqual([PLAIN]);
});

describe('a removal that fails', () => {
  test.each([
    [false, PLAIN],
    [true, GATED],
  ])('does not fail a lock change (from locked: %s)', async (locked, old) => {
    const address = await makeWallet(locked);
    phone.resetRefused.add(old);

    await setBiometricUnlock(!locked);

    expect(await addressOpenedBy(PASS)).toBe(address);
  });

  test.each([
    [PLAIN, () => makeWallet(false)],
    [OLD, () => storeAsThePreviousApp(false)],
  ])('leaves the switch off while an ungated copy is still in %s', async (slot, stored) => {
    await stored();
    phone.resetRefused.add(slot);

    await setBiometricUnlock(true);

    expect(phone.services()).toEqual([GATED, slot].sort());
    expect(await isBiometricUnlockOn()).toBe(false);
  });

  test('stops a passphrase change before the old passphrase could be left beside the new', async () => {
    const address = await makeWallet(false);
    phone.resetRefused.add(PLAIN);
    await setBiometricUnlock(true);
    phone.resetRefused.add(GATED);
    phone.boot();

    await expect(changePassphrase(PASS, NEW_PASS)).rejects.toMatchObject({
      name: 'WalletRefusedError',
      cause: {message: expect.stringContaining('refused the delete')},
    });

    expect(await addressOpenedBy(PASS)).toBe(address);
    await expect(loadWallet(NEW_PASS)).rejects.toThrow('wrong passphrase');
  });
});

test('changes made at the same time still leave the wallet', async () => {
  const address = await makeWallet(false);

  await Promise.all([true, false, true, false].map(on => setBiometricUnlock(on)));

  expect(await addressOpenedBy(PASS)).toBe(address);
  expect(await isBiometricUnlockOn()).toBe(false);
});

describe('replacing the stored wallet', () => {
  const restored = () =>
    Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());
  const replace = (wallet: Wallet, locked: boolean) =>
    persistWallet(wallet, NEW_PASS, undefined, {requireBiometric: locked, overwrite: true});

  test.each([false, true])(
    'keeps the old one when the phone will not release the new one, lock %s',
    async locked => {
      const address = await makeWallet(locked);
      phone.writesUnreadable = true;

      await expect(replace(restored(), locked)).rejects.toThrow();

      phone.writesUnreadable = false;
      phone.boot();
      expect(await addressOpenedBy(PASS)).toBe(address);
    },
  );

  test.each([false, true])(
    'leaves one of the two openable wherever the app dies, lock %s',
    async locked => {
      for (let step = 0; ; step++) {
        phone.reset();
        const old = await makeWallet(locked);
        const next = restored();
        phone.killAt = step;
        const finished = await replace(next, locked).then(
          () => true,
          () => false,
        );
        phone.boot();
        const opened =
          (await addressOpenedBy(NEW_PASS).catch(() => undefined)) ??
          (await addressOpenedBy(PASS).catch(() => undefined));
        expect([old, next.address]).toContain(opened);
        if (finished) {
          expect(opened).toBe(next.address);
          return;
        }
      }
    },
  );

  test('leaves no second copy behind once it opens', async () => {
    await makeWallet(false);
    await replace(restored(), false);
    await addressOpenedBy(NEW_PASS);

    expect(phone.services()).toEqual([PLAIN]);
  });
});
