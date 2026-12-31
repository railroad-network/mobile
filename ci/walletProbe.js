/**
 * The app's own wallet storage against the device's real keystore and the real
 * Rust core. The emulator starts with no screen lock and no fingerprint.
 */
import {SecureStoreKeys} from '../src/crypto/constants';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';
import {getSecureStore} from '../src/crypto/SecureStore';
import {
  changePassphrase,
  createWallet,
  factoryReset,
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
    },
  ],
  [
    'a passphrase change after "Not now" adds no lock',
    async () => {
      const address = await newWallet();
      await changePassphrase(PASS, NEW_PASS);
      await opens(NEW_PASS, address);
    },
  ],
  [
    'a wallet stored by the previous app opens',
    async () => {
      const address = await storeAsThePreviousApp(false);
      await opens(PASS, address);
    },
  ],
];

export async function runWalletProbe(say) {
  registerNativeRrnCryptoFfi();
  for (const [name, run] of WITHOUT_SCREEN_LOCK) {
    try {
      await factoryReset();
      await run();
      say(`PASS wallet: ${name}`);
    } catch (error) {
      say(`FAIL wallet: ${name}: ${error.message}`);
    }
  }
}
