/**
 * The requester side of a key-recovery ceremony, run on the device rebuilding
 * its OWN identity — a new phone or a laptop recovering a lost key (ADR-0016).
 *
 * The counterpart to {@link Wallet.respondToRecovery} (the holder side): this
 * device mints an ephemeral recovery keypair, shows a {@link requestQr} for
 * holders to scan, gathers the {@link addResponseQr} responses they hand back,
 * and — once enough distinct shares are in — {@link reconstruct}s the wallet.
 * All of the crypto lives in Rust: the ephemeral secret and the rebuilt key
 * never cross the FFI, only the finished {@link Wallet} handle does, exactly
 * like a brand-new identity. The station is never involved and learns nothing
 * (ADR-0006) — a station cannot hold a member's key.
 *
 * Both failure surfaces fail safe. A scanned response that decodes but is not
 * for this ceremony is rejected ({@link addResponseQr} → `wrong-ceremony`)
 * rather than mixed in, and {@link reconstruct} never returns a wrong key.
 */
import {
  getRrnCryptoFfi,
  RecoveryRefusal,
  type RecoverySession as FfiRecoverySession,
} from '../crypto/ffi';
import {decodeResponseQr, encodeRequestQr} from './recoveryCeremony';
import {Wallet} from './Wallet';

/** The most responses one ceremony holds. Past it the core takes no more, and
 * only a fresh ceremony can go on. */
export function maxResponses(): number {
  return getRrnCryptoFfi().maxRecoveryResponses();
}

/** The outcome of feeding a scanned QR to {@link RecoverySession.addResponseQr}. */
export type AddResponseResult =
  /** Accepted; `responses` is the distinct count gathered so far. A re-scan of a
   * share already held leaves the count unchanged. */
  | {kind: 'added'; responses: number}
  /** The scanned string was not a `rrnrecover-resp:` QR at all (wrong prefix or
   * corrupt base64) — e.g. someone scanned a shard or an address. */
  | {kind: 'not-a-response'}
  /** It decoded as a response, but for a *different* ceremony — it cannot be
   * opened with this session's ephemeral key. */
  | {kind: 'wrong-ceremony'}
  /** The ceremony holds {@link maxResponses} already. */
  | {kind: 'full'};

/** The outcome of {@link RecoverySession.reconstruct}. */
export type ReconstructResult =
  /** `leftOut` says that some responses took no part. It does not say whose
   * fault that is: a piece from an earlier split looks like a false one. */
  | {kind: 'recovered'; wallet: Wallet; leftOut: boolean}
  /** Not enough of the responses rebuild the target. */
  | {kind: 'need-more'}
  /** The check itself failed, which says nothing about the pieces. */
  | {kind: 'fault'};

/**
 * A live reconstruction ceremony. Wraps the Rust {@link FfiRecoverySession}
 * handle, which owns the ephemeral secret and zeroizes it on drop.
 */
export class RecoverySession {
  private constructor(private readonly inner: FfiRecoverySession) {}

  /**
   * Begins a ceremony to recover `targetAddress`. Throws (recovery error) if the
   * address is malformed.
   */
  static begin(targetAddress: string): RecoverySession {
    return new RecoverySession(
      getRrnCryptoFfi().RecoverySession.create(targetAddress),
    );
  }

  /** The `rrnrecover-req:<base64>` string to render as the request QR. */
  requestQr(): string {
    return encodeRequestQr(this.inner.requestPayload());
  }

  /** The ceremony fingerprint as the core renders it (four hyphen-joined
   * groups); every holder must see this exact code on their screen. */
  fingerprint(): string {
    return this.inner.fingerprint();
  }

  /** How many distinct holder responses have been gathered. */
  get responses(): number {
    return this.inner.responses();
  }

  /**
   * Adds a scanned holder-response QR string, deduplicating a re-scan of the same
   * share. Never throws — a QR that is not a valid response for this ceremony, or
   * one a full ceremony cannot take, is reported, not raised.
   */
  addResponseQr(value: string): AddResponseResult {
    const bytes = decodeResponseQr(value);
    if (bytes === null) {
      return {kind: 'not-a-response'};
    }
    try {
      return {kind: 'added', responses: this.inner.addResponse(bytes)};
    } catch (error) {
      if (error instanceof RecoveryRefusal && error.reason === 'full') {
        return {kind: 'full'};
      }
      // A response for another ceremony (or corrupt bytes) cannot be opened with
      // this session's ephemeral key.
      return {kind: 'wrong-ceremony'};
    }
  }

  /**
   * Rebuilds the wallet from the responses held when called, or reports
   * `need-more` when not enough of them fit the target address — never a wrong
   * key. The search runs off the JS thread and cannot be stopped, so a caller
   * that has moved on ignores the result.
   */
  async reconstruct(): Promise<ReconstructResult> {
    try {
      const {wallet, unusedResponses} = await this.inner.reconstructWithUnused();
      return {
        kind: 'recovered',
        wallet: Wallet.fromContents(wallet),
        leftOut: unusedResponses.length > 0,
      };
    } catch (error) {
      return error instanceof RecoveryRefusal && error.reason === 'need-more'
        ? {kind: 'need-more'}
        : {kind: 'fault'};
    }
  }
}
