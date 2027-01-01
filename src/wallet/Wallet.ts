/**
 * The mobile wallet: one identity, sealed as a `.rrnwallet` file (M1.1 T1.1.5).
 *
 * The file format — a canonical-CBOR envelope whose secret is sealed with
 * XChaCha20-Poly1305 under an argon2id key (M0.3.3) — lives entirely in the
 * Rust `rrn_identity::wallet` code, reached here through the uniffi FFI. Mobile
 * does **not** reimplement encryption, key derivation, or the CBOR layout, so a
 * wallet created on mobile opens on the station and vice versa (proven by
 * `__tests__/fixtures/cross_platform_wallet.json`).
 *
 * Two layers of protection guard the secret at rest:
 *   1. **Passphrase** — the `.rrnwallet` bytes are encrypted; without the
 *      passphrase they are opaque.
 *   2. **Keychain / Keystore** — those bytes are then stored in the OS secure
 *      store ({@link SecureStore}), in the slots {@link wallet/walletFile} keeps,
 *      so other apps cannot even read the ciphertext.
 *
 * All operations are `async`: FFI may run on a worker thread, and SecureStore is
 * inherently asynchronous.
 */
import {
  getRrnCryptoFfi,
  type EncryptedWallet,
  type PublicKey,
  type RecoveryPackage,
  type Signature,
  type WalletContents,
} from '../crypto/ffi';
import {base64ToBytes, bytesToBase64} from '../crypto/base64';
import {SecureStoreKeys} from '../crypto/constants';
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {forgetPairedStations} from '../network/pairedStation';
import {WalletGoneError, watchForDrop} from './dropped';
import {
  isWalletFileLocked,
  openWalletFile,
  resealWalletFile,
  setWalletFileLock,
  storeWalletFile,
  WALLET_FILE_KEYS,
  walletFileExists,
} from './walletFile';

export {WalletRefusedError, WalletUnreadableError} from './walletFile';

/**
 * An opened, in-memory wallet. Wraps the FFI {@link WalletContents} handle; the
 * secret seed stays in Rust and is never exposed here.
 */
export class Wallet {
  /**
   * The underlying FFI handle. Internal to this module (consumed by
   * {@link saveWalletToBytes}); not part of the public surface.
   * @internal
   */
  readonly contents: WalletContents;

  private readonly dropped: () => boolean;

  private constructor(contents: WalletContents) {
    this.contents = contents;
    this.dropped = watchForDrop(contents.address());
  }

  /** @internal Wraps a raw FFI handle. */
  static fromContents(contents: WalletContents): Wallet {
    return new Wallet(contents);
  }

  /** The bech32m `rrn1…` address of this identity. */
  get address(): string {
    return this.contents.address();
  }

  /** This identity's public key. */
  publicKey(): PublicKey {
    return this.contents.publicKey();
  }

  /** Unix seconds when the identity was created. */
  createdAt(): number {
    return this.contents.createdAt();
  }

  /** Arbitrary, non-secret user metadata. */
  metadata(): Record<string, string> {
    return this.contents.metadata();
  }

  /**
   * Signs `message` with this identity. The secret never leaves Rust. Rejects
   * with {@link WalletGoneError} once the identity has been erased or replaced,
   * so a write that was still waiting on the station goes no further.
   */
  async sign(message: Uint8Array): Promise<Signature> {
    if (this.dropped()) {
      throw new WalletGoneError();
    }
    return this.contents.keypair().sign(message);
  }

  /**
   * Opens a sealed box addressed to this identity's key (ADR-0008 transport
   * envelope, T1.3.4), returning the plaintext. Used to open a paired station's
   * sealed reply. Rejects (throws) on a wrong key, wrong context, or tampering —
   * it never yields wrong plaintext. The secret never leaves Rust.
   */
  async open(sealedBox: Uint8Array): Promise<Uint8Array> {
    return this.contents.keypair().open(sealedBox);
  }

  /**
   * Splits this identity's secret into a social-recovery package (T1.2.3):
   * one sealed shard per `holderAddresses` entry, any `threshold` (`K`) of
   * which reconstruct the identity. The split runs entirely in Rust — no shard
   * or secret material crosses into JS. Rejects (recovery error) on an invalid
   * holder address or bad parameters (`2 <= K <= N <= 16`).
   */
  async createRecoveryPackage(
    holderAddresses: string[],
    threshold: number,
  ): Promise<RecoveryPackage> {
    return getRrnCryptoFfi().RecoveryPackage.create(
      this.contents,
      holderAddresses,
      threshold,
    );
  }

  /**
   * Contributes this device's held shard to someone else's recovery ceremony
   * (T1.11.3 slice D). `storedShardPayload` is the sealed shard this device is
   * holding for the identity the request targets (from the held-shard store);
   * `request` is the operator's recovery request (decoded from a
   * `rrnrecover-req:` QR). Returns the opaque response bytes to hand back as a
   * `rrnrecover-resp:` QR — the raw Shamir share inside is re-sealed to the
   * operator's ephemeral recovery key, so it never travels in the clear, and
   * this identity's own secret never crosses into JS. Rejects (recovery error)
   * with `AddressMismatch` if the held shard is for a different identity than
   * the request targets, or on corrupt input. The unlock of *this* wallet is
   * what lets Rust open the shard sealed to this device.
   */
  async respondToRecovery(
    storedShardPayload: Uint8Array,
    request: Uint8Array,
  ): Promise<Uint8Array> {
    return getRrnCryptoFfi().respondToRecovery(
      this.contents,
      storedShardPayload,
      request,
    );
  }
}

/**
 * The shortest passphrase a wallet may be sealed under, in characters
 * (`string.length`). Onboarding and change-passphrase enforce it before the user
 * proceeds; the storage layer enforces it again so no screen can seal a wallet
 * under an empty or short passphrase by mistake.
 */
export const MIN_PASSPHRASE_LENGTH = 12;

/** A wallet write was refused because the passphrase is below {@link MIN_PASSPHRASE_LENGTH}. */
export class WeakPassphraseError extends Error {
  constructor() {
    super(
      `passphrase is shorter than ${MIN_PASSPHRASE_LENGTH} characters; refusing to seal the wallet`,
    );
    this.name = 'WeakPassphraseError';
  }
}

/** A wallet write was refused because this device already stores a wallet. */
export class WalletExistsError extends Error {
  constructor() {
    super('a wallet already exists on this device; refusing to overwrite it');
    this.name = 'WalletExistsError';
  }
}

function assertPassphraseFloor(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new WeakPassphraseError();
  }
}

/**
 * The checks every write of a *new* identity runs before any key is minted or
 * sealed: the passphrase floor, then — unless the caller explicitly asked to
 * replace it — that no wallet is already stored.
 */
async function assertMayStoreNewWallet(
  passphrase: string,
  store: SecureStore,
  options: CreateWalletOptions,
): Promise<void> {
  assertPassphraseFloor(passphrase);
  if (!options.overwrite && (await walletFileExists(store))) {
    throw new WalletExistsError();
  }
}

/** Options for {@link createWallet} and {@link persistWallet}. */
export interface CreateWalletOptions {
  /**
   * Gate reads of the stored wallet behind biometric authentication. Defaults
   * to `false`; set `true` when the user turns biometrics on during onboarding.
   * The passphrase layer protects the bytes either way — biometrics only guard
   * retrieval of the (already encrypted) `.rrnwallet` blob from the keychain.
   */
  requireBiometric?: boolean;
  /**
   * Replace a wallet already stored on this device. Defaults to `false`: the
   * write is refused with {@link WalletExistsError} instead, so the identity on
   * the device can never be silently lost. Nothing passes `true` today; a flow
   * that replaces an identity must say so here, where review can see it.
   */
  overwrite?: boolean;
}

/**
 * Creates a brand-new identity and persists it, sealed under `passphrase`, to
 * the OS secure store. Returns the opened wallet.
 *
 * Refuses — before minting a key — a passphrase below
 * {@link MIN_PASSPHRASE_LENGTH} ({@link WeakPassphraseError}) and, unless
 * `options.overwrite` is set, a device that already stores a wallet
 * ({@link WalletExistsError}).
 *
 * @param store overridable for tests; defaults to the process-wide SecureStore.
 */
export async function createWallet(
  passphrase: string,
  store: SecureStore = getSecureStore(),
  options: CreateWalletOptions = {},
): Promise<Wallet> {
  await assertMayStoreNewWallet(passphrase, store, options);
  const wallet = Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());
  await persistWallet(wallet, passphrase, store, options);
  return wallet;
}

/**
 * Seals `wallet` under `passphrase` and stores it as this device's wallet in the
 * OS secure store — the write shared by first-time creation ({@link createWallet})
 * and adopting a recovered or imported identity onto a device (ADR-0016). This is
 * the only write that can put a *different* identity on the device, so it fails
 * closed: a passphrase below {@link MIN_PASSPHRASE_LENGTH} is refused
 * ({@link WeakPassphraseError}), and an existing wallet is never replaced unless
 * `options.overwrite` is set ({@link WalletExistsError}).
 */
export async function persistWallet(
  wallet: Wallet,
  passphrase: string,
  store: SecureStore = getSecureStore(),
  options: CreateWalletOptions = {},
): Promise<void> {
  await assertMayStoreNewWallet(passphrase, store, options);
  const bytes = await saveWalletToBytes(wallet, passphrase);
  await storeWalletFile(bytes, options.requireBiometric === true, store);
}

/**
 * Opens a wallet from the base64 of an exported `.rrnwallet` (what
 * {@link exportWalletBytes} / the Export wallet screen produce), verifying it
 * with the passphrase it was exported under. This does *not* store anything —
 * the caller re-seals it under a new device passphrase (via {@link persistWallet})
 * so the export's passphrase is not carried onto the new device. Rejects if the
 * text is not valid base64, or the passphrase is wrong / the bytes are tampered.
 */
export async function importWalletFromExport(
  exportText: string,
  passphrase: string,
): Promise<Wallet> {
  const bytes = base64ToBytes(exportText.trim());
  return loadWalletFromBytes(bytes, passphrase);
}

/**
 * Opens a wallet from its `.rrnwallet` bytes. Rejects with the FFI wallet error
 * if the passphrase is wrong or the bytes are corrupt/tampered.
 */
export async function loadWalletFromBytes(
  bytes: Uint8Array,
  passphrase: string,
): Promise<Wallet> {
  const sealed: EncryptedWallet =
    getRrnCryptoFfi().EncryptedWallet.fromBytes(bytes);
  return Wallet.fromContents(sealed.decrypt(passphrase));
}

/**
 * Seals `wallet` under `passphrase` and returns the `.rrnwallet` bytes. A fresh
 * salt and nonce are used each call, so the bytes differ every time (the
 * identity inside does not).
 */
export async function saveWalletToBytes(
  wallet: Wallet,
  passphrase: string,
): Promise<Uint8Array> {
  const sealed = getRrnCryptoFfi().EncryptedWallet.encrypt(
    wallet.contents,
    passphrase,
  );
  return sealed.toBytes();
}

/**
 * Loads and opens the persisted wallet from the OS secure store, or returns
 * `null` if none has been created on this device. Rejects if a wallet exists
 * but the passphrase is wrong, or with {@link WalletUnreadableError} if the
 * secure store will not release it.
 */
export async function loadWallet(
  passphrase: string,
  store: SecureStore = getSecureStore(),
): Promise<Wallet | null> {
  return openWalletFile(store, bytes => loadWalletFromBytes(bytes, passphrase));
}

/** Whether a wallet has been persisted on this device. No biometric prompt. */
export async function hasWallet(
  store: SecureStore = getSecureStore(),
): Promise<boolean> {
  return walletFileExists(store);
}

/**
 * Re-encrypts the stored wallet under `newPassphrase` (change passphrase).
 * The `oldPassphrase` is verified first by opening the wallet — a wrong old
 * passphrase rejects with the FFI wallet error and nothing is written. The new
 * bytes keep the biometric gate the stored file has, where the OS reports it. A `newPassphrase` below
 * {@link MIN_PASSPHRASE_LENGTH} is refused ({@link WeakPassphraseError}). It
 * re-writes the same identity, so it does not take the overwrite guard.
 */
export async function changePassphrase(
  oldPassphrase: string,
  newPassphrase: string,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  assertPassphraseFloor(newPassphrase);
  const found = await resealWalletFile(
    store,
    bytes => loadWalletFromBytes(bytes, oldPassphrase),
    wallet => saveWalletToBytes(wallet, newPassphrase),
  );
  if (!found) {
    throw new Error('No wallet on this device.');
  }
}

/** Whether the stored wallet is behind the biometric gate. No prompt. */
export async function isBiometricUnlockOn(
  store: SecureStore = getSecureStore(),
): Promise<boolean> {
  return isWalletFileLocked(store);
}

/**
 * Turns biometric unlock on or off, keeping the *unchanged* encrypted
 * wallet bytes. A rejection leaves the wallet openable. Reading the current
 * bytes may itself prompt for biometrics if they are gated.
 */
export async function setBiometricUnlock(
  enabled: boolean,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  if (!(await setWalletFileLock(enabled, store))) {
    throw new Error('No wallet on this device.');
  }
}

/**
 * Produces the exportable `.rrnwallet` bytes as base64, for transferring the
 * identity to another device (T1.2.8). The passphrase is required and verified
 * (the export is still passphrase-encrypted — it is the same sealed format).
 */
export async function exportWalletBytes(
  passphrase: string,
  store: SecureStore = getSecureStore(),
): Promise<string> {
  const wallet = await loadWallet(passphrase, store);
  if (wallet === null) {
    throw new Error('No wallet on this device.');
  }
  return bytesToBase64(await saveWalletToBytes(wallet, passphrase));
}

/**
 * Factory reset (T1.2.8): erases every wallet-scoped entry from the secure store
 * — the wallet file, recovery config, held shards, pairing token, and local
 * profile. Irreversible; without a recovery circle the identity is gone. The
 * caller then refreshes the wallet session to return to onboarding.
 *
 * The order is for a reset that stops part-way. The background copy of the key
 * goes first, so that nothing left behind can still sign unattended, and the
 * wallet goes last, so the phone still shows it and the reset can be repeated.
 */
export async function factoryReset(
  store: SecureStore = getSecureStore(),
): Promise<void> {
  const signingCopy: string[] = [
    SecureStoreKeys.BG_SYNC_BLOB,
    SecureStoreKeys.BG_SYNC_SECRET,
  ];
  for (const key of signingCopy) {
    await store.delete(key);
  }
  // In turn with the pairing writers, so that one still running can't write the
  // list back.
  await forgetPairedStations(store);
  await Promise.all(
    Object.values(SecureStoreKeys)
      .filter(key => !signingCopy.includes(key) && !WALLET_FILE_KEYS.includes(key))
      .map(key => store.delete(key)),
  );
  for (const key of WALLET_FILE_KEYS) {
    await store.delete(key);
  }
}
