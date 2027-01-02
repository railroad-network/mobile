/**
 * The app's own wallet storage against the device's real keystore and the real
 * Rust core. The emulator has no fingerprint, and no screen lock until the
 * script sets a PIN and keeps it recently entered, which authorizes gated
 * entries without a prompt. The script then removes the PIN, which destroys the
 * keys of gated entries.
 */
import {bytesToBase64} from '../src/crypto/base64';
import {SecureStoreKeys} from '../src/crypto/constants';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  loadBackgroundCredential,
  provisionBackgroundCredential,
} from '../src/network/backgroundCredential';
import {runBackgroundSync} from '../src/network/backgroundSync';
import {
  addPairedStation,
  loadPairedStations,
} from '../src/network/pairedStation';
import {unpairStation} from '../src/network/unpair';
import {
  getPrefs,
  setBackgroundSyncEnabled,
} from '../src/notifications/notificationPrefs';
import {loadHeldShards, saveHeldShard} from '../src/wallet/heldShards';
import {
  OtherIdentityError,
  restoreWallet,
  UnnamedIdentityError,
} from '../src/wallet/restore';
import {
  changePassphrase,
  createWallet,
  exportWalletBytes,
  factoryReset,
  hasWallet,
  importWalletFromExport,
  isBiometricUnlockOn,
  loadWallet,
  saveWalletToBytes,
  setBiometricUnlock,
  Wallet,
  WalletUnreadableError,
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

const FRIEND = 'rrn1friend';
const EXPORT_FOR_NEXT_LAUNCH = 'probe.export';

async function holdAPieceFor(holderAddress) {
  await saveHeldShard({
    originalAddress: FRIEND,
    holderAddress,
    threshold: 2,
    total: 3,
    payload: 'c2VhbGVk',
    receivedAt: 1,
  });
}

async function cannotBeOpened() {
  const refusal = await loadWallet(PASS).then(
    () => null,
    error => error,
  );
  check(
    refusal instanceof WalletUnreadableError && !refusal.promptNotPassed,
    `the wallet should be beyond opening, got ${refusal?.cause?.message}`,
  );
}

async function restore(wallet, requireBiometric, replaceOtherIdentity = false) {
  await restoreWallet(wallet, NEW_PASS, {
    requireBiometric,
    replaceOtherIdentity,
  });
}

// A held piece alone does not say whose the phone is, so the app asks first.
async function restoreOnceAsked(wallet, requireBiometric) {
  const asked = await restore(wallet, requireBiometric).then(
    () => null,
    error => error,
  );
  check(
    asked instanceof UnnamedIdentityError,
    `the phone should ask first, got ${asked?.message}`,
  );
  await restore(wallet, requireBiometric, true);
}

async function restoredWithThePiece(address, locked) {
  await opens(NEW_PASS, address);
  await lockIs(locked);
  check(
    Object.keys(await loadHeldShards()).includes(FRIEND),
    'the held piece is gone',
  );
  check(
    !(await getSecureStore().has(SecureStoreKeys.WALLET_FILE_STAGED)),
    'the staged copy was left behind',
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

const STATION = {
  address: 'rrn1station',
  host: '10.0.0.5',
  port: 7500,
  pairedAt: 1,
};

async function backgroundSyncOn() {
  const address = await newWallet();
  await provisionBackgroundCredential(await loadWallet(PASS));
  await setBackgroundSyncEnabled(true);
  check(
    (await loadBackgroundCredential())?.address === address,
    'the background key did not open',
  );
  return address;
}

async function noBackgroundKey() {
  const store = getSecureStore();
  check(
    !(await store.has(SecureStoreKeys.BG_SYNC_BLOB)) &&
      !(await store.has(SecureStoreKeys.BG_SYNC_SECRET)),
    'the background key was left in the keystore',
  );
}

function refusingToDelete(entry) {
  const store = getSecureStore();
  return {
    save: (...args) => store.save(...args),
    load: (...args) => store.load(...args),
    has: key => store.has(key),
    delete: async key => {
      if (key === entry) {
        throw new Error('refused');
      }
      await store.delete(key);
    },
  };
}

const WITHOUT_SCREEN_LOCK = [
  [
    'unpairing the last station removes the background key',
    async () => {
      const address = await backgroundSyncOn();
      await addPairedStation(STATION);
      let told = false;
      await unpairStation(STATION.address, () => {
        told = true;
      });
      await noBackgroundKey();
      check(told, 'background sync was not reported off');
      check(!(await getPrefs()).backgroundSyncEnabled, 'the switch stayed on');
      check(
        (await loadPairedStations()).length === 0,
        'the station is still paired',
      );
      await opens(PASS, address);
    },
  ],
  [
    'a background wake with no station removes the key',
    async () => {
      await backgroundSyncOn();
      const {skipped} = await runBackgroundSync({notifier: null});
      check(skipped === 'no-station', `the wake answered ${skipped}`);
      await noBackgroundKey();
    },
  ],
  [
    'a reset stopped half way keeps the wallet, not the background key',
    async () => {
      const address = await backgroundSyncOn();
      await holdAPieceFor(address);
      await refused(
        factoryReset(refusingToDelete(SecureStoreKeys.RECOVERY_SHARDS)),
      );
      await noBackgroundKey();
      await opens(PASS, address);
      await factoryReset();
      check(!(await hasWallet()), 'the repeated reset left the wallet');
      check(
        Object.keys(await loadHeldShards()).length === 0,
        'the repeated reset left the held piece',
      );
    },
  ],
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
  [
    'a wallet that cannot be opened is restored, and held pieces stay',
    async () => {
      const address = await newWallet();
      const exported = await exportWalletBytes(PASS);
      await holdAPieceFor(address);
      // As above: the refused write takes the only copy's key with it.
      await refused(
        getSecureStore().save(
          SecureStoreKeys.WALLET_FILE_PLAIN,
          new Uint8Array([2]),
          {requireBiometric: true},
        ),
      );
      await cannotBeOpened();

      const stranger = Wallet.fromContents(
        getRrnCryptoFfi().WalletContents.createNew(),
      );
      const refusal = await restore(stranger, false).then(
        () => null,
        error => error,
      );
      check(
        refusal instanceof OtherIdentityError,
        `another identity should be stopped, got ${refusal?.message}`,
      );
      await cannotBeOpened();

      await restoreOnceAsked(
        await importWalletFromExport(exported, PASS),
        false,
      );
      await restoredWithThePiece(address, false);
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
  [
    'a locked wallet is replaced by a locked one',
    async () => {
      const address = await newWallet();
      await holdAPieceFor(address);
      await setBiometricUnlock(true);
      await restoreOnceAsked(await loadWallet(PASS), true);
      await restoredWithThePiece(address, true);
    },
  ],
];

const LEAVE_A_LOCKED_WALLET_FOR_THE_NEXT_LAUNCH = [
  'a locked wallet and a held piece are left for the next launch',
  async () => {
    const address = await newWallet();
    await holdAPieceFor(address);
    await getSecureStore().save(
      EXPORT_FOR_NEXT_LAUNCH,
      await saveWalletToBytes(await loadWallet(PASS), PASS),
    );
    await setBiometricUnlock(true);
    await lockIs(true);
  },
];

const AFTER_THE_SCREEN_LOCK_IS_REMOVED = [
  [
    'a locked wallet is restored, and held pieces stay',
    async () => {
      await cannotBeOpened();
      const exported = bytesToBase64(
        await getSecureStore().load(EXPORT_FOR_NEXT_LAUNCH),
      );
      const wallet = await importWalletFromExport(exported, PASS);
      await restoreOnceAsked(wallet, false);
      await restoredWithThePiece(wallet.address, false);
    },
  ],
];

/** Whether an earlier launch left a locked wallet behind. */
export function lockedWalletStored() {
  return getSecureStore().has(SecureStoreKeys.WALLET_FILE_GATED);
}

export async function runWalletProbe(say, screenLock) {
  registerNativeRrnCryptoFfi();
  const removed = !screenLock && (await lockedWalletStored());
  // Cases about what an earlier launch stored must not start from nothing.
  const [phone, cases, startFresh] = screenLock
    ? [
        'WITH A SCREEN LOCK',
        [...WITH_SCREEN_LOCK, LEAVE_A_LOCKED_WALLET_FOR_THE_NEXT_LAUNCH],
        true,
      ]
    : removed
      ? ['WITH THE SCREEN LOCK REMOVED', AFTER_THE_SCREEN_LOCK_IS_REMOVED, false]
      : ['WITHOUT A SCREEN LOCK', WITHOUT_SCREEN_LOCK, true];
  say(phone);
  for (const [name, run] of cases) {
    try {
      if (startFresh) {
        await factoryReset();
      }
      await run();
      say(`PASS wallet: ${name}`);
    } catch (error) {
      say(`FAIL wallet: ${name}: ${error.message}`);
    }
  }
}
