import {WalletRefusedError, WalletUnreadableError} from './walletFile';

/** Shown wherever the member can turn the biometric lock on, before they do. */
export const SCREEN_LOCK_WARNING =
  'If this phone’s screen lock is later removed, this wallet can no longer be opened on this phone. Make a backup or a recovery circle.';

/** What to say where the phone, not the passphrase, refused; else `undefined`. */
export function phoneRefusalMessage(error: unknown): string | undefined {
  if (error instanceof WalletUnreadableError) {
    return 'Your phone did not release the wallet, so your passphrase was not checked. Try again, and pass the fingerprint or face check if asked.';
  }
  if (error instanceof WalletRefusedError) {
    return 'Your phone did not save the change. Try again, and pass the fingerprint or face check if asked.';
  }
  return undefined;
}
