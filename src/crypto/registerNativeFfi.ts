/**
 * Wires the real uniffi-generated native bindings into the crypto seam
 * ({@link registerRrnCryptoFfi}) at app startup.
 *
 * The generated bindings speak `ArrayBuffer` for bytes, `Map` for records, and
 * `bigint` for 64-bit integers; the app-facing seam ({@link ./ffi}) speaks
 * `Uint8Array`, `Record`, and `number`. This adapter is the single place those
 * representations are marshalled — every returned handle is wrapped so its
 * methods convert at the boundary. There is still exactly one implementation of
 * the crypto (the Rust one); this only reshapes it.
 *
 * Called from the native entry point (`index.js`), never from tests — tests
 * register their own in-memory fake. Importing this module pulls in the
 * generated barrel, which installs the Rust crate into Hermes.
 */
import * as gen from '../index';

import {
  AmendmentOpenError,
  RecordOpenError,
  RecoveryRefusal,
  registerRrnCryptoFfi,
  type CharterEffect,
  type CharterValue,
  type EncryptedWallet,
  type Hash,
  type Keypair,
  type PublicKey,
  type RecoveryPackage,
  type RecoverySession,
  type RrnCryptoFfi,
  type Signature,
  type VerifiedRecord,
  type WalletContents,
} from './ffi';

// --- byte marshalling -------------------------------------------------------

const toU8 = (bytes: ArrayBuffer): Uint8Array => new Uint8Array(bytes);
// `slice()` always allocates a fresh, exactly-sized ArrayBuffer, so this is
// correct even for a Uint8Array that is a subarray view of a larger buffer.
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.slice().buffer as ArrayBuffer;

// Handles that must be handed back to the native side later (verify against a
// signature, seal/split a wallet) need their underlying native object. Keyed
// weakly so wrappers stay garbage-collectable.
const nativeSignature = new WeakMap<Signature, gen.SignatureLike>();
const nativeWallet = new WeakMap<WalletContents, gen.WalletContentsLike>();

// --- handle wrappers --------------------------------------------------------

function wrapSignature(signature: gen.SignatureLike): Signature {
  const wrapped: Signature = {toBytes: () => toU8(signature.toBytes())};
  nativeSignature.set(wrapped, signature);
  return wrapped;
}

function wrapPublicKey(publicKey: gen.PublicKeyLike): PublicKey {
  return {
    toBytes: () => toU8(publicKey.toBytes()),
    toAddress: () => publicKey.toAddress(),
    verify: (message, signature) => {
      const native = nativeSignature.get(signature);
      if (native === undefined) {
        throw new Error('verify: signature is not a native FFI handle');
      }
      return publicKey.verify(toArrayBuffer(message), native);
    },
    seal: plaintext => toU8(publicKey.seal(toArrayBuffer(plaintext))),
  };
}

function wrapKeypair(keypair: gen.KeypairLike): Keypair {
  return {
    publicKey: () => wrapPublicKey(keypair.publicKey()),
    sign: message => wrapSignature(keypair.sign(toArrayBuffer(message))),
    open: sealedBox => toU8(keypair.open(toArrayBuffer(sealedBox))),
  };
}

function wrapHash(hash: gen.HashLike): Hash {
  return {toBytes: () => toU8(hash.toBytes()), toHex: () => hash.toHex()};
}

function wrapWalletContents(contents: gen.WalletContentsLike): WalletContents {
  const wrapped: WalletContents = {
    publicKey: () => wrapPublicKey(contents.publicKey()),
    address: () => contents.address(),
    createdAt: () => Number(contents.createdAt()),
    metadata: () => Object.fromEntries(contents.metadata()),
    keypair: () => wrapKeypair(contents.keypair()),
  };
  nativeWallet.set(wrapped, contents);
  return wrapped;
}

function wrapEncryptedWallet(wallet: gen.EncryptedWalletLike): EncryptedWallet {
  return {
    decrypt: passphrase => wrapWalletContents(wallet.decrypt(passphrase)),
    toBytes: () => toU8(wallet.toBytes()),
  };
}

function wrapRecoveryPackage(pkg: gen.RecoveryPackageLike): RecoveryPackage {
  return {
    threshold: () => pkg.threshold(),
    total: () => pkg.total(),
    shardCount: () => pkg.shardCount(),
    shardPayload: index => toU8(pkg.shardPayload(index)),
  };
}

function wrapRecoverySession(session: gen.RecoverySessionLike): RecoverySession {
  return {
    requestPayload: () => toU8(session.requestPayload()),
    fingerprint: () => session.fingerprint(),
    addResponse: response => {
      try {
        return session.addResponse(toArrayBuffer(response));
      } catch (error) {
        if (gen.RecoveryError.TooManyResponses.instanceOf(error)) {
          throw new RecoveryRefusal('full');
        }
        if (gen.RecoveryError.Corrupt.instanceOf(error)) {
          throw new RecoveryRefusal('wrong-ceremony');
        }
        throw error;
      }
    },
    responses: () => session.responses(),
    reconstructWithUnused: async () => {
      try {
        const {wallet, unusedResponses} = await session.reconstructWithUnused();
        return {wallet: wrapWalletContents(wallet), unusedResponses};
      } catch (error) {
        if (gen.RecoveryError.NeedMoreResponses.instanceOf(error)) {
          throw new RecoveryRefusal('need-more');
        }
        throw error;
      }
    },
  };
}

function toVerifiedRecord(record: gen.VerifiedRecord): VerifiedRecord {
  switch (record.tag) {
    case gen.VerifiedRecord_Tags.TransactionProposal: {
      const p = record.inner;
      return {
        tag: 'TransactionProposal',
        inner: {
          ...p,
          amountCenti: Number(p.amountCenti),
          nonce: Number(p.nonce),
          proposedAt: Number(p.proposedAt),
          expiresAt: Number(p.expiresAt),
        },
      };
    }
    case gen.VerifiedRecord_Tags.GovernanceProposal: {
      const p = record.inner;
      return {
        tag: 'GovernanceProposal',
        inner: {
          ...p,
          emergencyExpiresAt:
            p.emergencyExpiresAt === undefined ? undefined : Number(p.emergencyExpiresAt),
          createdAt: Number(p.createdAt),
          newCharterBody:
            p.newCharterBody === undefined ? undefined : toU8(p.newCharterBody),
        },
      };
    }
    case gen.VerifiedRecord_Tags.EmergencyDeclaration: {
      const d = record.inner;
      return {
        tag: 'EmergencyDeclaration',
        inner: {...d, durationSecs: Number(d.durationSecs), createdAt: Number(d.createdAt)},
      };
    }
    case gen.VerifiedRecord_Tags.EmergencyLapse:
      return {tag: 'EmergencyLapse', inner: {...record.inner}};
    case gen.VerifiedRecord_Tags.EquivocationRecord: {
      const p = record.inner;
      return {
        tag: 'EquivocationRecord',
        inner: {
          ...p,
          recordedAt: Number(p.recordedAt),
          evidence: p.evidence.map(e => ({
            ...e,
            amountCenti: e.amountCenti === undefined ? undefined : Number(e.amountCenti),
          })),
        },
      };
    }
  }
}

function toCharterValue(value: gen.CharterValue): CharterValue {
  switch (value.tag) {
    case gen.CharterValue_Tags.Count:
      return {tag: 'Count', value: Number(value.inner.value)};
    case gen.CharterValue_Tags.Words:
      return {tag: 'Words', value: value.inner.value};
    case gen.CharterValue_Tags.Entries:
      return {tag: 'Entries', value: value.inner.values};
  }
}

function toCharterEffect(effect: gen.CharterEffect): CharterEffect {
  switch (effect.tag) {
    case gen.CharterEffect_Tags.AsWritten:
      return {tag: 'AsWritten'};
    case gen.CharterEffect_Tags.InForce:
      return {tag: 'InForce', from: Number(effect.inner.from), to: Number(effect.inner.to)};
    case gen.CharterEffect_Tags.NoEffect:
      return {tag: 'NoEffect', inForce: Number(effect.inner.inForce)};
    case gen.CharterEffect_Tags.FixedAtFounding:
      return {tag: 'FixedAtFounding'};
    case gen.CharterEffect_Tags.Reordered:
      return {tag: 'Reordered'};
  }
}

// --- the seam implementation ------------------------------------------------

const nativeFfi: RrnCryptoFfi = {
  Keypair: {generate: () => wrapKeypair(gen.Keypair.generate())},
  PublicKey: {
    fromBytes: data => wrapPublicKey(gen.PublicKey.fromBytes(toArrayBuffer(data))),
    fromAddress: address => wrapPublicKey(gen.PublicKey.fromAddress(address)),
  },
  Signature: {
    fromBytes: data => wrapSignature(gen.Signature.fromBytes(toArrayBuffer(data))),
  },
  Hash: {of: data => wrapHash(gen.Hash.of(toArrayBuffer(data)))},
  isValidAddress: address => gen.isValidAddress(address),
  canonicalBytes: payloadJson => toU8(gen.canonicalBytes(payloadJson)),
  charterAmendmentOpen: (proposalBody, replacedCharterBody) => {
    let opened: gen.CharterAmendment;
    try {
      opened = gen.charterAmendmentOpen(
        toArrayBuffer(proposalBody),
        toArrayBuffer(replacedCharterBody),
      );
    } catch (e) {
      if (gen.AmendmentError.instanceOf(e)) {
        throw new AmendmentOpenError(e.tag);
      }
      throw e;
    }
    return {
      canTakeEffect: opened.canTakeEffect,
      changes: opened.changes.map(c => ({
        field: c.field,
        from: toCharterValue(c.from),
        to: toCharterValue(c.to),
        effect: toCharterEffect(c.effect),
      })),
    };
  },
  WalletContents: {createNew: () => wrapWalletContents(gen.WalletContents.createNew())},
  EncryptedWallet: {
    encrypt: (contents, passphrase) => {
      const native = nativeWallet.get(contents);
      if (native === undefined) {
        throw new Error('encrypt: contents is not a native FFI handle');
      }
      return wrapEncryptedWallet(gen.EncryptedWallet.encrypt(native, passphrase));
    },
    fromBytes: data =>
      wrapEncryptedWallet(gen.EncryptedWallet.fromBytes(toArrayBuffer(data))),
  },
  RecoveryPackage: {
    create: (wallet, holderAddresses, threshold) => {
      const native = nativeWallet.get(wallet);
      if (native === undefined) {
        throw new Error('RecoveryPackage.create: wallet is not a native FFI handle');
      }
      return wrapRecoveryPackage(
        gen.RecoveryPackage.create(native, holderAddresses, threshold),
      );
    },
  },
  parseShardPayload: payload => {
    const info = gen.parseShardPayload(toArrayBuffer(payload));
    return {
      originalAddress: info.originalAddress,
      holderAddress: info.holderAddress,
      threshold: info.threshold,
      total: info.total,
    };
  },
  parseRecoveryRequest: request => {
    const info = gen.parseRecoveryRequest(toArrayBuffer(request));
    return {targetAddress: info.targetAddress, fingerprint: info.fingerprint};
  },
  RecoverySession: {
    create: targetAddress =>
      wrapRecoverySession(new gen.RecoverySession(targetAddress)),
  },
  maxRecoveryResponses: () => gen.maxRecoveryResponses(),
  respondToRecovery: (wallet, storedShardPayload, request) => {
    const native = nativeWallet.get(wallet);
    if (native === undefined) {
      throw new Error('respondToRecovery: wallet is not a native FFI handle');
    }
    return toU8(
      gen.respondToRecovery(
        native,
        toArrayBuffer(storedShardPayload),
        toArrayBuffer(request),
      ),
    );
  },
  signedRecordOpen: (kind, body, signer, signature, expectedId, stationKey) => {
    let record: gen.VerifiedRecord;
    try {
      record = gen.signedRecordOpen(
        kind,
        toArrayBuffer(body),
        toArrayBuffer(signer),
        toArrayBuffer(signature),
        toArrayBuffer(expectedId),
        toArrayBuffer(stationKey),
      );
    } catch (e) {
      if (gen.RecordError.instanceOf(e)) {
        throw new RecordOpenError(e.tag);
      }
      throw e;
    }
    return toVerifiedRecord(record);
  },
  disputeStatementOpen: (body, signer, signature, txId) => {
    const {author, text, signedAt} = gen.disputeStatementOpen(
      toArrayBuffer(body),
      toArrayBuffer(signer),
      toArrayBuffer(signature),
      toArrayBuffer(txId),
    );
    return {author, text, signedAt: Number(signedAt)};
  },
  pairingNonce: () => toU8(gen.pairingNonce()),
  pairingCommitment: (mobilePk, mobileNonce) =>
    toU8(gen.pairingCommitment(toArrayBuffer(mobilePk), toArrayBuffer(mobileNonce))),
  pairingStartSignedBytes: (mobilePk, commitment, requestedAt) =>
    toU8(
      gen.pairingStartSignedBytes(
        toArrayBuffer(mobilePk),
        toArrayBuffer(commitment),
        BigInt(requestedAt),
      ),
    ),
  pairingOfferSignedBytes: (stationPk, mobilePk, commitment, stationNonce) =>
    toU8(
      gen.pairingOfferSignedBytes(
        toArrayBuffer(stationPk),
        toArrayBuffer(mobilePk),
        toArrayBuffer(commitment),
        toArrayBuffer(stationNonce),
      ),
    ),
  pairingFinishSignedBytes: (stationPk, mobilePk, commitment, stationNonce, mobileNonce) =>
    toU8(
      gen.pairingFinishSignedBytes(
        toArrayBuffer(stationPk),
        toArrayBuffer(mobilePk),
        toArrayBuffer(commitment),
        toArrayBuffer(stationNonce),
        toArrayBuffer(mobileNonce),
      ),
    ),
  pairingCode: (stationPk, mobilePk, mobileNonce, stationNonce) =>
    gen.pairingCode(
      toArrayBuffer(stationPk),
      toArrayBuffer(mobilePk),
      toArrayBuffer(mobileNonce),
      toArrayBuffer(stationNonce),
    ),
};

/** Registers the native bindings as the app's crypto FFI. Call once at startup. */
export function registerNativeRrnCryptoFfi(): void {
  registerRrnCryptoFfi(nativeFfi);
}
