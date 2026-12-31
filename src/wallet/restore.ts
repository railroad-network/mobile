/**
 * Putting a restored identity in place of a stored wallet the phone will no
 * longer release.
 *
 * Only the wallet file is replaced. Held pieces, paired stations, nicknames,
 * preferences and the event bookmark stay. Two records describe the identity
 * that made them, and go when that is not the restored one: the recovery setup
 * and the background-sync copy of the key.
 */
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {
  clearBackgroundCredential,
  loadBackgroundCredential,
} from '../network/backgroundCredential';
import {setBackgroundSyncEnabled} from '../notifications/notificationPrefs';
import {loadHeldShards, shardIsForKey, type HeldShards} from './heldShards';
import {clearRecoveryConfig, loadRecoveryConfig} from './recoveryConfig';
import {persistWallet, type Wallet} from './Wallet';

/** What is stored beside the wallet was made for a different identity. */
export class OtherIdentityError extends Error {
  constructor() {
    super('this phone was set up for a different identity');
    this.name = 'OtherIdentityError';
  }
}

/**
 * Stores `wallet` as this phone's wallet, sealed under `passphrase`.
 *
 * Unless `replaceOtherIdentity` is set, rejects with {@link OtherIdentityError}
 * and changes nothing when the phone can tell it belongs to someone else: the
 * recovery setup or the background copy names another identity, or pieces are
 * held and none is sealed to this one. With none of those stored it cannot tell,
 * and the restore goes ahead. A record it cannot read counts as not stored.
 */
export async function restoreWallet(
  wallet: Wallet,
  passphrase: string,
  options: {requireBiometric: boolean; replaceOtherIdentity: boolean},
  store: SecureStore = getSecureStore(),
): Promise<void> {
  const setup = await loadRecoveryConfig(store).catch(() => null);
  const held = Object.values(await loadHeldShards(store).catch((): HeldShards => ({})));
  const copy = await loadBackgroundCredential(store);

  const setupIsAnothers = setup !== null && setup.originalAddress !== wallet.address;
  const copyIsThisIdentity = copy?.address === wallet.address;
  const copyIsAnothers = copy !== null && !copyIsThisIdentity;
  const key = wallet.publicKey().toBytes();
  const piecesAreAnothers =
    held.length > 0 && !held.some(piece => shardIsForKey(piece.holderAddress, key));
  if (!options.replaceOtherIdentity && (setupIsAnothers || copyIsAnothers || piecesAreAnothers)) {
    throw new OtherIdentityError();
  }

  await persistWallet(wallet, passphrase, store, {
    requireBiometric: options.requireBiometric,
    overwrite: true,
  });

  if (setupIsAnothers) {
    await clearRecoveryConfig(store);
  }
  if (!copyIsThisIdentity) {
    await clearBackgroundCredential(store);
    await setBackgroundSyncEnabled(false, store);
  }
}
