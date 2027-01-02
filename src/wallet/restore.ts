/**
 * Putting a restored identity in place of a stored wallet the phone will no
 * longer release.
 *
 * Only the wallet file is replaced. Held pieces, paired stations, nicknames and
 * preferences stay. Two records describe the identity that made them, and go
 * when that is not the restored one: the recovery setup and the background-sync
 * copy of the key.
 *
 * The event bookmarks stay only when one of those two names the restored
 * identity and neither names another. Kept for a different identity they would
 * hide its earlier events, and held pieces cannot tell: they stay behind when
 * another identity takes over.
 */
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {
  clearBackgroundCredential,
  loadBackgroundCredential,
} from '../network/backgroundCredential';
import {clearCursors} from '../network/stationCursor';
import {retractAllCases} from '../notifications/caseNotification';
import {forgetInquiries} from '../notifications/inquiryNotification';
import {getNotifier} from '../notifications/Notifications';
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

/** Nothing stored beside the wallet says whose it is. */
export class UnnamedIdentityError extends Error {
  constructor() {
    super('nothing on this phone says whose wallet this is');
    this.name = 'UnnamedIdentityError';
  }
}

/**
 * Stores `wallet` as this phone's wallet, sealed under `passphrase`.
 *
 * Unless `replaceOtherIdentity` is set, rejects with {@link OtherIdentityError}
 * and changes nothing when the phone can tell it belongs to someone else: the
 * recovery setup or the background copy names another identity, or pieces are
 * held and none is sealed to this one. Where neither of those two records names
 * this identity it cannot tell, and rejects with {@link UnnamedIdentityError};
 * a piece sealed to this one may be left from before another took over. A
 * record it cannot read counts as not stored. Held pieces are asked only where
 * no other record names this identity.
 *
 * A rejection leaves the stored wallet in place. Once it is replaced this
 * resolves, whether or not the other identity's records could be removed.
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
  const namedThisIdentity =
    setup?.originalAddress === wallet.address || copyIsThisIdentity;
  const key = wallet.publicKey().toBytes();
  const piecesAreAnothers =
    !namedThisIdentity &&
    held.length > 0 &&
    !held.some(piece => shardIsForKey(piece.holderAddress, key));
  if (!options.replaceOtherIdentity) {
    if (setupIsAnothers || copyIsAnothers || piecesAreAnothers) {
      throw new OtherIdentityError();
    }
    if (!namedThisIdentity) {
      throw new UnnamedIdentityError();
    }
  }

  await persistWallet(wallet, passphrase, store, {
    requireBiometric: options.requireBiometric,
    overwrite: true,
  });

  const nothing = () => {};
  if (setupIsAnothers) {
    await clearRecoveryConfig(store).catch(nothing);
  }
  if (!namedThisIdentity || setupIsAnothers || copyIsAnothers) {
    await clearCursors(store).catch(nothing);
    await retractAllCases(getNotifier(), store).catch(nothing);
    await forgetInquiries(getNotifier(), store).catch(nothing);
  }
  if (!copyIsThisIdentity) {
    await clearBackgroundCredential(store).catch(nothing);
    await setBackgroundSyncEnabled(false, store).catch(nothing);
  }
}
