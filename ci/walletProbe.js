/**
 * The app's own wallet storage against the device's real keystore and the real
 * Rust core. The emulator has no fingerprint, and no screen lock until the
 * script sets a PIN and keeps it recently entered, which authorizes gated
 * entries without a prompt.
 */
import {SecureStoreKeys} from '../src/crypto/constants';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  changePassphrase,
  createWallet,
  factoryReset,
  isBiometricUnlockOn,
  loadWallet,
  saveWalletToBytes,
  setBiometricUnlock,
  Wallet,
} from '../src/wallet/Wallet';

const PASS = 'correct horse battery';
const NEW_PASS = 'staple gun forever';

function check(holds, otherwise) {
  if (!holds) {
    throw new Error(otherwise);
  }
}

async function opens(passphrase, address) {
  const wallet = await loadWallet(passphrase);
  check(wallet?.address === address, 'the wallet did not open');
}

async function refused(change) {
  await change.then(
    () => check(false, 'the change was accepted'),
    () => {},
  );
}

async function newWallet() {
  const wallet = await createWallet(PASS, undefined, {
    requireBiometric: false,
  });
  return wallet.address;
}

async function lockIs(on) {
  check(
    (await isBiometricUnlockOn()) === on,
    `the lock should be ${on ? 'on' : 'off'}`,
  );
}

async function movedOutOfTheOldSlot() {
  check(
    !(await getSecureStore().has(SecureStoreKeys.WALLET_FILE)),
    'the old file was left in place',
  );
}

// The layout the app used before the lock state was kept in the slot.
async function storeAsThePreviousApp(locked) {
  const wallet = Wallet.fromContents(
    getRrnCryptoFfi().WalletContents.createNew(),
  );
  await getSecureStore().save(
    SecureStoreKeys.WALLET_FILE,
    await saveWalletToBytes(wallet, PASS),
    {requireBiometric: locked},
  );
  return wallet.address;
}

const WITHOUT_SCREEN_LOCK = [
  [
    'a refused lock leaves the wallet openable',
    async () => {
      const address = await newWallet();
      await refused(setBiometricUnlock(true));
      await opens(PASS, address);
      await lockIs(false);
    },
  ],
  [
    'a passphrase change after "Not now" adds no lock',
    async () => {
      const address = await newWallet();
      await changePassphrase(PASS, NEW_PASS);
      await opens(NEW_PASS, address);
      await lockIs(false);
    },
  ],
  [
    'a wallet stored by the previous app opens and moves',
    async () => {
      const address = await storeAsThePreviousApp(false);
      await opens(PASS, address);
      await movedOutOfTheOldSlot();
      await lockIs(false);
    },
  ],
  [
    'a copy that cannot be read does not hide one that can',
    async () => {
      const address = await storeAsThePreviousApp(false);
      const slot = SecureStoreKeys.WALLET_FILE_PLAIN;
      await getSecureStore().save(slot, new Uint8Array([1]));
      // Refused for want of a screen lock, after the slot's key has gone.
      await refused(
        getSecureStore().save(slot, new Uint8Array([2]), {
          requireBiometric: true,
        }),
      );
      await refused(getSecureStore().load(slot));
      await opens(PASS, address);
    },
  ],
];

const WITH_SCREEN_LOCK = [
  [
    'a locked wallet stored by the previous app opens and moves',
    async () => {
      const address = await storeAsThePreviousApp(true);
      await opens(PASS, address);
      await movedOutOfTheOldSlot();
      await lockIs(true);
      await opens(PASS, address);
    },
  ],
  [
    'the lock stays through a passphrase change, and comes off and on',
    async () => {
      const address = await newWallet();
      await setBiometricUnlock(true);
      await lockIs(true);
      await changePassphrase(PASS, NEW_PASS);
      await lockIs(true);
      await setBiometricUnlock(false);
      await lockIs(false);
      await opens(NEW_PASS, address);
      await setBiometricUnlock(true);
      await lockIs(true);
      await opens(NEW_PASS, address);
    },
  ],
];

export async function runWalletProbe(say, screenLock) {
  registerNativeRrnCryptoFfi();
  say(screenLock ? 'WITH A SCREEN LOCK' : 'WITHOUT A SCREEN LOCK');
  for (const [name, run] of screenLock
    ? WITH_SCREEN_LOCK
    : WITHOUT_SCREEN_LOCK) {
    try {
      await factoryReset();
      await run();
      say(`PASS wallet: ${name}`);
    } catch (error) {
      say(`FAIL wallet: ${name}: ${error.message}`);
    }
  }
}
