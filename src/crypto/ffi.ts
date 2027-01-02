/**
 * The seam between the app's TypeScript and the Rust crypto core.
 *
 * The Rust `rrn-crypto` / `rrn-identity` code runs on-device through
 * `uniffi-bindgen-react-native` (ADR-0007). That generator produces the real
 * `Keypair` / `PublicKey` / `Signature` / `Hash` classes and the
 * `isValidAddress` function; this module declares the *contract* those bindings
 * satisfy and provides a registration point for them.
 *
 * Why a seam rather than importing the generated module directly:
 *   1. App code (`address.ts`, `sign.ts`, …) depends on this stable interface,
 *      not on the generated file's exact path or import mechanics.
 *   2. The generated bindings are a native module — they cannot load under Jest
 *      (Node). Tests register an in-memory implementation via
 *      {@link registerRrnCryptoFfi}; production registers the generated module.
 *
 * These are type *declarations*, not a second implementation: there remains
 * exactly one implementation of the crypto — the Rust one. The declarations
 * exist so the mobile code type-checks before the native bindings are wired,
 * and the generated classes structurally satisfy them.
 */
import type {
  RecordError_Tags,
  VerifiedRecord as GeneratedVerifiedRecord,
} from '../generated/rrn_mobile_ffi';

/** Opaque handle to an Ed25519 public key (a native object). */
export interface PublicKey {
  toBytes(): Uint8Array;
  /** The bech32m `rrn1…` address for this key. */
  toAddress(): string;
  verify(message: Uint8Array, signature: Signature): boolean;
  /**
   * Seals `plaintext` so only the holder of this key's secret can open it
   * (ADR-0008 transport envelope). Returns opaque `eph ‖ nonce ‖ ct` bytes the
   * app treats as a black box and never parses; the matching secret opens it via
   * {@link Keypair.open}. Throws (crypto error) only on a malformed key.
   */
  seal(plaintext: Uint8Array): Uint8Array;
}

/** Opaque handle to an Ed25519 signature. */
export interface Signature {
  toBytes(): Uint8Array;
}

/** Opaque handle to an Ed25519 keypair; the secret seed stays in Rust. */
export interface Keypair {
  publicKey(): PublicKey;
  sign(message: Uint8Array): Signature;
  /**
   * Opens a sealed box addressed to this keypair's public key (ADR-0008
   * transport envelope), returning the plaintext. `sealedBox` is the opaque
   * framing {@link PublicKey.seal} produced. Throws (crypto error) on a wrong
   * key, wrong context, truncated framing, or tampering — never yields wrong
   * plaintext. The secret seed never leaves Rust.
   */
  open(sealedBox: Uint8Array): Uint8Array;
}

/** Opaque handle to a Blake3 hash. */
export interface Hash {
  toBytes(): Uint8Array;
  toHex(): string;
}

/**
 * Opaque handle to a decrypted wallet's contents: one identity plus metadata.
 * The secret seed never crosses this boundary — signing is reached through
 * {@link WalletContents.keypair}, which keeps the secret inside Rust.
 */
export interface WalletContents {
  publicKey(): PublicKey;
  /** The bech32m `rrn1…` address of this identity. */
  address(): string;
  /** Unix seconds when the identity was created. */
  createdAt(): number;
  /** Arbitrary, non-secret user metadata. */
  metadata(): Record<string, string>;
  /** The keypair for this identity, for signing. Secret stays in Rust. */
  keypair(): Keypair;
}

/**
 * Opaque handle to a sealed wallet. {@link EncryptedWallet.toBytes} is the
 * canonical-CBOR `.rrnwallet` file content.
 */
export interface EncryptedWallet {
  /** Opens the wallet; throws (wallet error) on wrong passphrase or tampering. */
  decrypt(passphrase: string): WalletContents;
  toBytes(): Uint8Array;
}

/**
 * Non-secret metadata read off a distributable recovery shard payload (T1.2.3),
 * for a holder's receive flow.
 */
export interface ShardInfo {
  /** The `rrn1…` address of the identity this shard helps recover — the key the
   * holder app files the payload under. */
  originalAddress: string;
  /** The address this shard claims to be sealed to. Unauthenticated metadata:
   * the holder app refuses a payload naming another identity, but a forger can
   * name this one, so the check stops mistakes, not forgeries. */
  holderAddress: string;
  /** `K` — how many holders must cooperate to reconstruct. */
  threshold: number;
  /** `N` — how many holders the secret was split across. */
  total: number;
}

/**
 * Non-secret description of a key-recovery *request*, for a holder's confirm
 * screen. During a recovery ceremony the recovering device mints an ephemeral
 * key and publishes a request naming the identity to be recovered; a holder
 * reads this off the scanned request to see whom they are being asked to help,
 * and confirms the {@link fingerprint} against the requester's screen — in
 * person, or read back by voice — before contributing their piece (ADR-0016).
 */
export interface RecoveryRequestInfo {
  /** The `rrn1…` address of the identity this request seeks to recover. */
  targetAddress: string;
  /**
   * The ceremony fingerprint, as the core renders it: four groups of four
   * characters joined by hyphens, committing to the whole request (the
   * ephemeral key and the target). Every holder must see the *same* code the
   * requester is showing, all four groups; two holders shown different codes are
   * being played against each other (ADR-0016). Displayed as given — the app
   * never computes it.
   */
  fingerprint: string;
}

/**
 * The requester side of the reconstruction ceremony, run on the device
 * rebuilding its OWN identity — a new phone or laptop recovering a lost key
 * (ADR-0016). It mints the ephemeral recovery keypair, publishes the request,
 * gathers holder responses, and reconstructs the wallet, all inside Rust: the
 * ephemeral secret and the rebuilt key never cross this boundary, only the
 * finished {@link WalletContents} handle does, exactly like a fresh identity.
 * The station is never involved (ADR-0006).
 */
export interface RecoverySession {
  /** The request bytes to render as a `rrnrecover-req:<base64>` QR. */
  requestPayload(): Uint8Array;
  /** The ceremony fingerprint (four hyphen-joined groups, from the core) to show
   * in large type; every holder must see this exact code. */
  fingerprint(): string;
  /**
   * Opens a scanned holder response and adds it, returning the count gathered so
   * far. A duplicate scan (same share) is ignored — the count does not advance.
   * Throws {@link RecoveryRefusal} `full` when no more are taken and
   * `wrong-ceremony` when this ceremony cannot open the response. Anything else
   * thrown is a fault.
   */
  addResponse(responsePayload: Uint8Array): number;
  /** How many distinct responses have been gathered. */
  responses(): number;
  /**
   * Reconstructs the recovered identity from the responses held when called, off
   * the JS thread. Rejects with {@link RecoveryRefusal} `need-more` when they
   * don't rebuild the target address — never a wrong key. `unusedResponses`
   * holds the positions, from 0 in the order counted, of the ones left out.
   */
  reconstructWithUnused(): Promise<{
    wallet: WalletContents;
    unusedResponses: number[];
  }>;
}

/**
 * Opaque handle to a social-recovery package: `N` shards of the wallet secret,
 * each sealed to a holder, any `K` of which reconstruct the identity. The
 * package's secret material never crosses this boundary — only the per-holder
 * sealed shard payloads, read out one at a time via {@link shardPayload}.
 */
export interface RecoveryPackage {
  /** `K` — decrypted shards required to reconstruct. */
  threshold(): number;
  /** `N` — total shards / holders. */
  total(): number;
  /** The number of sealed shards (equals {@link total}); valid indices for
   * {@link shardPayload} are `0..shardCount`. */
  shardCount(): number;
  /**
   * The self-contained, distributable payload for the shard at `index`
   * (canonical CBOR of the sealed shard plus routing metadata). The holder
   * scans this (e.g. as a QR) and stores it. Throws (recovery error) if `index`
   * is outside `0..shardCount`.
   */
  shardPayload(index: number): Uint8Array;
}

type WithNumbers<T> = {
  readonly [K in keyof T]: T[K] extends bigint
    ? number
    : T[K] extends bigint | undefined
      ? number | undefined
      : T[K];
};

export type VerifiedTransactionFields = WithNumbers<
  InstanceType<(typeof GeneratedVerifiedRecord)['TransactionProposal']>['inner']
>;

export type VerifiedGovernanceFields = Omit<
  WithNumbers<InstanceType<(typeof GeneratedVerifiedRecord)['GovernanceProposal']>['inner']>,
  'newCharterBody'
> & {readonly newCharterBody?: Uint8Array};

/** A Charter field's value: a number, one text, or a list. */
export type CharterValue =
  | {tag: 'Count'; value: number}
  | {tag: 'Words'; value: string}
  | {tag: 'Entries'; value: string[]};

/**
 * What a written change does for members. `InForce` and `NoEffect` give the
 * values in force where the software limits the written number.
 */
export type CharterEffect =
  | {tag: 'AsWritten'}
  | {tag: 'InForce'; from: number; to: number}
  | {tag: 'NoEffect'; inForce: number}
  | {tag: 'FixedAtFounding'}
  | {tag: 'Reordered'};

export interface CharterChange {
  field: string;
  from: CharterValue;
  to: CharterValue;
  effect: CharterEffect;
}

export interface CharterAmendment {
  /**
   * False for a replacement no vote can put in force. True does not say the
   * replaced Charter is still the one in force.
   */
  canTakeEffect: boolean;
  changes: CharterChange[];
}

export type AmendmentErrorName =
  | 'Malformed'
  | 'NotAnAmendment'
  | 'WrongCharter'
  | 'UnreadableCharter'
  | 'NothingToShow';

export class AmendmentOpenError extends Error {
  constructor(readonly reason: AmendmentErrorName) {
    super(`the core could not compare the charters: ${reason}`);
    this.name = 'AmendmentOpenError';
  }
}

type GeneratedEquivocationFields = InstanceType<
  (typeof GeneratedVerifiedRecord)['EquivocationRecord']
>['inner'];

export type VerifiedEvidenceFields = WithNumbers<GeneratedEquivocationFields['evidence'][number]>;

export type VerifiedEquivocationFields = Omit<
  WithNumbers<GeneratedEquivocationFields>,
  'evidence'
> & {readonly evidence: readonly VerifiedEvidenceFields[]};

export type VerifiedDeclarationFields = WithNumbers<
  InstanceType<(typeof GeneratedVerifiedRecord)['EmergencyDeclaration']>['inner']
>;

export type VerifiedEndingFields = WithNumbers<
  InstanceType<(typeof GeneratedVerifiedRecord)['EmergencyLapse']>['inner']
>;

export type VerifiedRecord =
  | {tag: 'TransactionProposal'; inner: VerifiedTransactionFields}
  | {tag: 'GovernanceProposal'; inner: VerifiedGovernanceFields}
  | {tag: 'EmergencyDeclaration'; inner: VerifiedDeclarationFields}
  | {tag: 'EmergencyLapse'; inner: VerifiedEndingFields}
  | {tag: 'EquivocationRecord'; inner: VerifiedEquivocationFields};

export type RecordErrorName = `${RecordError_Tags}`;

export class RecordOpenError extends Error {
  constructor(readonly reason: RecordErrorName) {
    super(`the core refused the record: ${reason}`);
    this.name = 'RecordOpenError';
  }
}

/** One side's words in a dispute, as the core opened them. */
export interface VerifiedDisputeStatement {
  author: string;
  text: string;
  /** Their own clock when they signed (ADR-0022). */
  signedAt: number;
}

export class RecoveryRefusal extends Error {
  constructor(readonly reason: 'need-more' | 'full' | 'wrong-ceremony') {
    super(`the core refused to recover: ${reason}`);
    this.name = 'RecoveryRefusal';
  }
}

/**
 * The native module surface. Mirrors the shape uniffi generates: static
 * constructors grouped under each type, plus free functions. Fallible
 * constructors (`fromBytes`, `fromAddress`) throw on invalid input.
 */
export interface RrnCryptoFfi {
  Keypair: {generate(): Keypair};
  PublicKey: {
    fromBytes(data: Uint8Array): PublicKey;
    fromAddress(address: string): PublicKey;
  };
  Signature: {fromBytes(data: Uint8Array): Signature};
  Hash: {of(data: Uint8Array): Hash};
  isValidAddress(address: string): boolean;
  /**
   * Serializes a signed-payload value to canonical dCBOR bytes (T1.1.7). The
   * argument is the tagged-value model as a JSON string (see `cbor.ts`); throws
   * (payload error) on a float or a malformed node. The bytes are byte-identical
   * to what the station produces, so a signature over them verifies there.
   */
  canonicalBytes(payloadJson: string): Uint8Array;
  /**
   * Compares the Charter an amendment would put in force with the one it
   * replaces, which must hash to what its author signed. Throws
   * {@link AmendmentOpenError}.
   */
  charterAmendmentOpen(proposalBody: Uint8Array, replacedCharterBody: Uint8Array): CharterAmendment;
  WalletContents: {createNew(): WalletContents};
  EncryptedWallet: {
    /** Seals `contents` under `passphrase`; throws (wallet error) on failure. */
    encrypt(contents: WalletContents, passphrase: string): EncryptedWallet;
    /** Parses `.rrnwallet` bytes; throws if they are not a valid wallet file. */
    fromBytes(data: Uint8Array): EncryptedWallet;
  };
  RecoveryPackage: {
    /**
     * Splits `wallet`'s secret into one sealed shard per entry in
     * `holderAddresses`, requiring `threshold` (`K`) of the holders (`N`) to
     * reconstruct. Each holder address is a bech32m `rrn1…` string. Throws
     * (recovery error) on an invalid holder address or bad split parameters
     * (`K` must satisfy `2 <= K <= N <= 16`).
     */
    create(
      wallet: WalletContents,
      holderAddresses: string[],
      threshold: number,
    ): RecoveryPackage;
  };
  /**
   * Reads the non-secret routing metadata off a distributable shard payload
   * (the bytes from {@link RecoveryPackage.shardPayload}), for a holder's
   * receive flow. Does not decrypt the shard. Throws (recovery error) if the
   * bytes are not a valid payload.
   */
  parseShardPayload(payload: Uint8Array): ShardInfo;
  /**
   * Reads which identity a station key-recovery request targets (T1.11.3 slice
   * D), so a holder's app can show whom it is being asked to help recover
   * before contributing a shard. `request` is the request bytes decoded from a
   * `rrnrecover-req:` QR. Throws (recovery error) if the bytes are malformed.
   */
  parseRecoveryRequest(request: Uint8Array): RecoveryRequestInfo;
  /**
   * Begins a reconstruction ceremony to recover `targetAddress` on this device
   * (ADR-0016): mints the ephemeral recovery keypair and returns a stateful
   * {@link RecoverySession} that gathers responses and rebuilds the key. Throws
   * (recovery error) if the address is malformed. The recovering device — never
   * the station — runs this over its own identity (ADR-0006).
   */
  RecoverySession: {
    create(targetAddress: string): RecoverySession;
  };
  /** The most responses one {@link RecoverySession} holds. */
  maxRecoveryResponses(): number;
  /**
   * A holder's contribution to a recovery ceremony (T1.11.3 slice D): turns the
   * sealed shard the holder stored (`storedShardPayload`) into a raw Shamir
   * share re-sealed to the operator's ephemeral recovery key (carried in
   * `request`), returning the opaque response bytes to hand back (as a
   * `rrnrecover-resp:` QR). The raw share never leaves in the clear — only the
   * recovery secret opens the response — and `wallet`'s secret never crosses the
   * boundary. Throws (recovery error): `AddressMismatch` if the held shard is
   * for a different identity than the request targets, or a corrupt-input error.
   */
  respondToRecovery(
    wallet: WalletContents,
    storedShardPayload: Uint8Array,
    request: Uint8Array,
  ): Uint8Array;
  /**
   * Opens a record the station's `signed_record` read served, before the phone
   * signs over its id. Returns the record's fields only if `body` hashes to
   * `expectedId`, decodes as `kind`, carries a valid `signature`, and `signer`
   * is the record's sender (a transaction proposal), author (a governance
   * proposal), or `stationKey` (an equivocation record, whose evidence must
   * also prove the conflict). `stationKey` is the paired community station's
   * public key. Throws {@link RecordOpenError} otherwise.
   */
  signedRecordOpen(
    kind: string,
    body: Uint8Array,
    signer: Uint8Array,
    signature: Uint8Array,
    expectedId: Uint8Array,
    stationKey: Uint8Array,
  ): VerifiedRecord;
  /**
   * Opens one of the signed `statements` the station's `dispute` read serves.
   * Returns it only if `body` is a dispute or a response to one, `signature`
   * verifies over it, it is about the payment `txId`, and `signer` is its
   * author. Whether that author is a party to the payment is the caller's to
   * check (ADR-0044 §3). Throws otherwise.
   */
  disputeStatementOpen(
    body: Uint8Array,
    signer: Uint8Array,
    signature: Uint8Array,
    txId: Uint8Array,
  ): VerifiedDisputeStatement;
  /**
   * A fresh 32-byte pairing nonce from the OS CSPRNG. This and the five
   * `pairing*` functions below are the commit-then-reveal handshake (ADR-0008
   * Clarification, 2026-10-14). Keys, nonces, and the commitment are 32 bytes;
   * any other length throws (crypto error).
   */
  pairingNonce(): Uint8Array;
  pairingCommitment(mobilePk: Uint8Array, mobileNonce: Uint8Array): Uint8Array;
  /** The bytes the device signs for `POST /pair/start`; `requestedAt` is Unix seconds. */
  pairingStartSignedBytes(
    mobilePk: Uint8Array,
    commitment: Uint8Array,
    requestedAt: number,
  ): Uint8Array;
  pairingOfferSignedBytes(
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    commitment: Uint8Array,
    stationNonce: Uint8Array,
  ): Uint8Array;
  pairingFinishSignedBytes(
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    commitment: Uint8Array,
    stationNonce: Uint8Array,
    mobileNonce: Uint8Array,
  ): Uint8Array;
  /** The confirmation code, rendered `XXXXX-XXXXX`. */
  pairingCode(
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    mobileNonce: Uint8Array,
    stationNonce: Uint8Array,
  ): string;
}

let registered: RrnCryptoFfi | null = null;

/**
 * Registers the FFI implementation. Called once at app startup with the
 * generated native bindings, and in tests with an in-memory fake.
 */
export function registerRrnCryptoFfi(ffi: RrnCryptoFfi): void {
  registered = ffi;
}

/** Returns the registered FFI implementation, or throws if none is wired. */
export function getRrnCryptoFfi(): RrnCryptoFfi {
  if (registered === null) {
    throw new Error(
      'rrn crypto FFI not registered — call registerRrnCryptoFfi() with the ' +
        'uniffi-generated bindings at startup (or an in-memory fake in tests)',
    );
  }
  return registered;
}
