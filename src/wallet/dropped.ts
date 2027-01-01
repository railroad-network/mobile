/**
 * Which identities have left this phone while the app was running. A write that
 * was waiting on an earlier step when its wallet was erased or replaced asks here
 * before it goes on.
 */

/** Who stayed each time a wallet left the phone, in order. */
const drops: (string | undefined)[] = [];

/** Records that every identity but `staying` has left the phone. */
export function dropIdentities(staying?: string): void {
  drops.push(staying);
}

/** From now on, tells whether `signer` has left the phone. */
export function watchForDrop(signer: string): () => boolean {
  const from = drops.length;
  return () => drops.slice(from).some(staying => staying !== signer);
}

export class WalletGoneError extends Error {
  constructor() {
    super('the wallet is no longer on this phone');
    this.name = 'WalletGoneError';
  }
}
