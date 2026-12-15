/**
 * @format
 */
import {registerRrnCryptoFfi, type RrnCryptoFfi, type Signature} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import type {Station} from '../src/network/Discovery';
import {requestPairing} from '../src/network/Pairing';
import type {Wallet} from '../src/wallet/Wallet';
import fixture from './fixtures/cross_platform_pairing_v2.json';

const h = fixture.handshake;

function expectHex(actual: Uint8Array, expected: string) {
  expect(bytesToHex(actual)).toBe(expected);
}

function makeSignature(bytes: Uint8Array): Signature {
  if (bytes.length !== 64) throw new Error('bad signature length');
  return {toBytes: () => bytes};
}

function makePublicKey(pkHex: string, address: string) {
  return {
    toBytes: () => hexToBytes(pkHex),
    toAddress: () => address,
    verify: (message: Uint8Array, signature: Signature) =>
      pkHex === h.station_pk &&
      bytesToHex(message) === h.offer_signed_bytes &&
      bytesToHex(signature.toBytes()) === h.offer_signature,
    seal: () => {
      throw new Error('seal is not part of pairing');
    },
  };
}

const ffi = {
  PublicKey: {
    fromAddress: (address: string) => {
      if (address === h.station_address) return makePublicKey(h.station_pk, address);
      if (address === h.mobile_address) return makePublicKey(h.mobile_pk, address);
      throw new Error(`not a fixture address: ${address}`);
    },
  },
  Signature: {fromBytes: makeSignature},
  pairingNonce: () => hexToBytes(h.mobile_nonce),
  pairingCommitment: (mobilePk: Uint8Array, mobileNonce: Uint8Array) => {
    expectHex(mobilePk, h.mobile_pk);
    expectHex(mobileNonce, h.mobile_nonce);
    return hexToBytes(h.commitment);
  },
  pairingStartSignedBytes: (mobilePk: Uint8Array, commitment: Uint8Array, requestedAt: number) => {
    expectHex(mobilePk, h.mobile_pk);
    expectHex(commitment, h.commitment);
    expect(requestedAt).toBe(h.requested_at);
    return hexToBytes(h.start_signed_bytes);
  },
  pairingOfferSignedBytes: (
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    commitment: Uint8Array,
    stationNonce: Uint8Array,
  ) => {
    expectHex(stationPk, h.station_pk);
    expectHex(mobilePk, h.mobile_pk);
    expectHex(commitment, h.commitment);
    expectHex(stationNonce, h.station_nonce);
    return hexToBytes(h.offer_signed_bytes);
  },
  pairingFinishSignedBytes: (
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    commitment: Uint8Array,
    stationNonce: Uint8Array,
    mobileNonce: Uint8Array,
  ) => {
    expectHex(stationPk, h.station_pk);
    expectHex(mobilePk, h.mobile_pk);
    expectHex(commitment, h.commitment);
    expectHex(stationNonce, h.station_nonce);
    expectHex(mobileNonce, h.mobile_nonce);
    return hexToBytes(h.finish_signed_bytes);
  },
  pairingCode: (
    stationPk: Uint8Array,
    mobilePk: Uint8Array,
    mobileNonce: Uint8Array,
    stationNonce: Uint8Array,
  ) => {
    expectHex(stationPk, h.station_pk);
    expectHex(mobilePk, h.mobile_pk);
    expectHex(mobileNonce, h.mobile_nonce);
    expectHex(stationNonce, h.station_nonce);
    return h.code;
  },
} as unknown as RrnCryptoFfi;

beforeAll(() => registerRrnCryptoFfi(ffi));

const signatures = new Map<string, string>([
  [h.start_signed_bytes, h.start_signature],
  [h.finish_signed_bytes, h.finish_signature],
]);

const wallet = {
  address: h.mobile_address,
  publicKey: () => makePublicKey(h.mobile_pk, h.mobile_address),
  sign: async (message: Uint8Array) => {
    const signature = signatures.get(bytesToHex(message));
    if (signature === undefined) {
      throw new Error(`the device signed bytes the station never recorded: ${bytesToHex(message)}`);
    }
    return makeSignature(hexToBytes(signature));
  },
} as unknown as Wallet;

const station: Station = {
  name: 'Fixture Station',
  host: 'fixture.local',
  port: 7500,
  origin: 'discovered',
  address: h.station_address,
  version: '0.1.0',
};

function json(body: unknown): Response {
  return {ok: true, status: 200, json: async () => body, text: async () => ''} as unknown as Response;
}

describe('pairing v2 against the station fixture', () => {
  it("emits the fixture's start and finish and derives its code", async () => {
    const bodies = new Map<string, unknown>();
    const fetchImpl = (async (url: string, init: RequestInit) => {
      bodies.set(url, JSON.parse(init.body as string));
      if (url === 'http://fixture.local:7500/pair/start') {
        return json({
          station_address: h.station_address,
          station_nonce: h.station_nonce,
          signature: h.offer_signature,
        });
      }
      if (url === 'http://fixture.local:7500/pair/finish') {
        return json({status: 'awaiting-operator'});
      }
      throw new Error(`unexpected route ${url}`);
    }) as unknown as typeof fetch;

    const result = await requestPairing(station, wallet, {now: h.requested_at, fetchImpl});

    expect([...bodies.keys()]).toEqual([
      'http://fixture.local:7500/pair/start',
      'http://fixture.local:7500/pair/finish',
    ]);
    expect(bodies.get('http://fixture.local:7500/pair/start')).toEqual({
      v: 2,
      mobile_address: h.mobile_address,
      commitment: h.commitment,
      requested_at: h.requested_at,
      signature: h.start_signature,
    });
    expect(bodies.get('http://fixture.local:7500/pair/finish')).toEqual({
      v: 2,
      mobile_address: h.mobile_address,
      station_address: h.station_address,
      mobile_nonce: h.mobile_nonce,
      signature: h.finish_signature,
    });
    expect(result).toEqual({
      ok: true,
      stationAddress: h.station_address,
      code: h.code,
      host: 'fixture.local',
      port: 7500,
    });
  });
});
