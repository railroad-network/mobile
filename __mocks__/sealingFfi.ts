/**
 * The crypto seam reduced to what the wallet's storage needs: an identity has an
 * address, and sealed bytes open only under the passphrase that sealed them.
 */
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToUtf8, utf8ToBytes} from '../src/crypto/utf8';

export function installSealingFfi(): void {
  let identities = 0;
  const passphrases: string[] = [];
  const contents = (address: string) => ({
    address: () => address,
    createdAt: () => 0,
    metadata: () => ({}),
  });
  registerRrnCryptoFfi({
    WalletContents: {createNew: () => contents(`rrn1identity${++identities}`)},
    EncryptedWallet: {
      encrypt: (wallet: {address(): string}, passphrase: string) => {
        const seal = passphrases.push(passphrase) - 1;
        const bytes = utf8ToBytes(JSON.stringify({seal, address: wallet.address()}));
        return {toBytes: () => bytes};
      },
      fromBytes: (bytes: Uint8Array) => {
        const {seal, address} = JSON.parse(bytesToUtf8(bytes));
        return {
          decrypt: (passphrase: string) => {
            if (passphrases[seal] !== passphrase) throw new Error('wrong passphrase');
            return contents(address);
          },
        };
      },
    },
  } as unknown as RrnCryptoFfi);
}
