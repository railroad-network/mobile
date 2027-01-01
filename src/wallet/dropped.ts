// Held in memory: a write can only outlive its wallet within one run of the app.

/** Who stayed each time a wallet left the phone, in order. */
const drops: (string | undefined)[] = [];

/** Records that every identity but `staying` has left the phone. */
export function dropIdentitiesExcept(staying?: string): void {
  drops.push(staying);
}

/** From now on, tells whether `signer` has left the phone. */
export function watchForDrop(signer: string): () => boolean {
  const from = drops.length;
  return () => drops.slice(from).some(staying => staying !== signer);
}

let locks = 0;

export function noteLock(): void {
  locks += 1;
}

export function watchForLock(): () => boolean {
  const from = locks;
  return () => locks !== from;
}

export class WalletGoneError extends Error {
  constructor() {
    super('the wallet is no longer on this phone');
    this.name = 'WalletGoneError';
  }
}
