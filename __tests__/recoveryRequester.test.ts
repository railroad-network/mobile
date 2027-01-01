/**
 * @format
 *
 * The requester-side reconstruction wrapper ({@link RecoverySession}), driven
 * over a fake FFI (the native crypto can't load under Jest). Exercises the real
 * wrapper logic — QR encode/decode, dedupe-by-count, and the fail-safe error
 * mapping the D4 invariant hinges on: a response for a different ceremony is
 * refused (never mixed in), and a reconstruction that doesn't rebuild the target
 * is reported as "need more", never a wrong key.
 */
import {
  RecoveryRefusal,
  registerRrnCryptoFfi,
  type RrnCryptoFfi,
} from '../src/crypto/ffi';
import {
  RESPONSE_QR_PREFIX,
  encodeRequestQr,
  encodeResponseQr,
} from '../src/wallet/recoveryCeremony';
import {maxResponses, RecoverySession} from '../src/wallet/recoveryRequester';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';

// The generated bindings, reduced to a session that refuses every response.
let mockCoreError = '';
jest.mock('../src/index', () => {
  const variant = (name: string) => ({
    instanceOf: (e: unknown) => e === name,
  });
  return {
    RecoveryError: {
      Corrupt: variant('Corrupt'),
      TooManyResponses: variant('TooManyResponses'),
    },
    RecoverySession: class {
      addResponse(): never {
        throw mockCoreError;
      }
    },
  };
});

// A scanned response whose first byte is this marker makes the fake FFI throw,
// standing in for a response minted under a *different* ceremony's key.
const WRONG_MARKER = 0xff;
const FULL_MARKER = 0xfe;
const FAULT_MARKER = 0xfd;

interface FakeState {
  count: number;
  rebuild: boolean; // whether reconstruct() should succeed
  unused?: number[];
  fault?: boolean;
}

function registerFakeFfi(state: FakeState): void {
  const fakeContents = {address: () => 'rrn1recovered'};
  const fakeSession = {
    requestPayload: () => Uint8Array.from([1, 2, 3]),
    fingerprint: () => '3dffd-e60ea',
    addResponse: (bytes: Uint8Array) => {
      if (bytes[0] === WRONG_MARKER) {
        // not openable with this ceremony's key
        throw new RecoveryRefusal('wrong-ceremony');
      }
      if (bytes[0] === FAULT_MARKER) {
        throw new Error('internal recovery error');
      }
      if (bytes[0] === FULL_MARKER) {
        throw new RecoveryRefusal('full');
      }
      state.count += 1;
      return state.count;
    },
    responses: () => state.count,
    reconstructWithUnused: async () => {
      if (state.fault) {
        throw new Error('internal recovery error');
      }
      if (!state.rebuild) {
        throw new RecoveryRefusal('need-more');
      }
      return {wallet: fakeContents, unusedResponses: state.unused ?? []};
    },
  };
  registerRrnCryptoFfi({
    maxRecoveryResponses: () => 7,
    RecoverySession: {create: (_addr: string) => fakeSession},
  } as unknown as RrnCryptoFfi);
}

describe('RecoverySession (requester wrapper)', () => {
  test('requestQr encodes the request bytes and fingerprint passes through', () => {
    registerFakeFfi({count: 0, rebuild: false});
    const session = RecoverySession.begin('rrn1lost');
    expect(session.requestQr()).toBe(encodeRequestQr(Uint8Array.from([1, 2, 3])));
    expect(session.fingerprint()).toBe('3dffd-e60ea');
  });

  test('a well-formed response is accepted and the count advances', () => {
    const state = {count: 0, rebuild: false};
    registerFakeFfi(state);
    const session = RecoverySession.begin('rrn1lost');

    const r = session.addResponseQr(encodeResponseQr(Uint8Array.from([10, 11])));
    expect(r).toEqual({kind: 'added', responses: 1});
  });

  test('a non-response QR is rejected without touching the FFI', () => {
    registerFakeFfi({count: 0, rebuild: false});
    const session = RecoverySession.begin('rrn1lost');

    expect(session.addResponseQr('rrn1plainaddress')).toEqual({kind: 'not-a-response'});
    // A corrupt-base64 response prefix is not a usable response either.
    expect(session.addResponseQr(RESPONSE_QR_PREFIX + '%%%')).toEqual({
      kind: 'not-a-response',
    });
  });

  test('a response from another ceremony is refused, not mixed in', () => {
    const state = {count: 0, rebuild: false};
    registerFakeFfi(state);
    const session = RecoverySession.begin('rrn1lost');

    const r = session.addResponseQr(encodeResponseQr(Uint8Array.from([WRONG_MARKER, 1])));
    expect(r).toEqual({kind: 'wrong-ceremony'});
    expect(state.count).toBe(0);
  });

  test('a full request is reported as full, not as another ceremony', () => {
    registerFakeFfi({count: 0, rebuild: false});
    const session = RecoverySession.begin('rrn1lost');

    const r = session.addResponseQr(encodeResponseQr(Uint8Array.from([FULL_MARKER])));
    expect(r).toEqual({kind: 'full'});
  });

  test('any other failure to take a response is a fault, not another ceremony', () => {
    registerFakeFfi({count: 0, rebuild: false});
    const session = RecoverySession.begin('rrn1lost');

    const r = session.addResponseQr(encodeResponseQr(Uint8Array.from([FAULT_MARKER])));
    expect(r).toEqual({kind: 'fault'});
  });

  test.each([
    ['Corrupt', 'wrong-ceremony'],
    ['TooManyResponses', 'full'],
    ['Internal', 'fault'],
  ])('the core\'s %s reads as %s', (thrown, kind) => {
    mockCoreError = thrown;
    registerNativeRrnCryptoFfi();

    const r = RecoverySession.begin('rrn1lost').addResponseQr(
      encodeResponseQr(Uint8Array.from([1])),
    );

    expect(r).toEqual({kind});
  });

  test('the limit on responses is the core\'s', () => {
    registerFakeFfi({count: 0, rebuild: false});
    expect(maxResponses()).toBe(7);
  });

  test('reconstruct reports need-more until the shares rebuild the target', async () => {
    registerFakeFfi({count: 2, rebuild: false});
    const session = RecoverySession.begin('rrn1lost');
    expect(await session.reconstruct()).toEqual({kind: 'need-more'});
  });

  test('any other failure is a fault, not a shortage of pieces', async () => {
    registerFakeFfi({count: 2, rebuild: false, fault: true});
    const session = RecoverySession.begin('rrn1lost');
    expect(await session.reconstruct()).toEqual({kind: 'fault'});
  });

  test.each([
    [[], false],
    [[1], true],
  ])('a rebuilt wallet says whether pieces %j were left out', async (unused, leftOut) => {
    registerFakeFfi({count: 3, rebuild: true, unused});
    const session = RecoverySession.begin('rrn1lost');

    const result = await session.reconstruct();
    expect(result).toMatchObject({kind: 'recovered', leftOut});
    if (result.kind === 'recovered') {
      expect(result.wallet.address).toBe('rrn1recovered');
    }
  });
});
