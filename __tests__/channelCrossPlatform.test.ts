/**
 * @format
 */
import {registerRrnCryptoFfi, type RrnCryptoFfi, type Signature} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import type {SecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {addPairedStation} from '../src/network/pairedStation';
import {StationClient} from '../src/network/StationClient';
import type {Wallet} from '../src/wallet/Wallet';
import fixture from './fixtures/cross_platform_channel.json';

const req = fixture.request;
const SEALED_REQUEST = utf8ToBytes('sealed request');
const SEALED_REPLY = hexToBytes(fixture.sealed_ok_reply);
let SEALED_REPLY_NOW = SEALED_REPLY;

class MemStore implements SecureStore {
  readonly map = new Map<string, Uint8Array>();
  async save(key: string, value: Uint8Array): Promise<void> {
    this.map.set(key, value);
  }
  async load(key: string): Promise<Uint8Array | null> {
    return this.map.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async has(key: string): Promise<boolean> {
    return this.map.has(key);
  }
}

const stationSignatures = new Set(
  [fixture.ok_reply, fixture.err_reply, fixture.negative.reply, fixture.stale_request.reply].map(
    r => `${r.signed_message}|${r.signature}`,
  ),
);

function makeSignature(bytes: Uint8Array): Signature {
  if (bytes.length !== 64) throw new Error('bad signature length');
  return {toBytes: () => bytes};
}

const stationKey = {
  toBytes: () => hexToBytes(fixture.station_pk),
  toAddress: () => fixture.station_address,
  verify: (message: Uint8Array, signature: Signature) =>
    stationSignatures.has(`${bytesToHex(message)}|${bytesToHex(signature.toBytes())}`),
  seal: (plaintext: Uint8Array) => {
    expect(bytesToHex(plaintext)).toBe(req.frame);
    return SEALED_REQUEST;
  },
};

const memberKey = {
  toBytes: () => hexToBytes(fixture.member_pk),
  toAddress: () => fixture.member_address,
};

function fieldsOf(modelJson: string): Record<string, unknown> {
  const model = JSON.parse(modelJson) as {map: Array<[string, Record<string, string>]>};
  return Object.fromEntries(
    model.map.map(([key, node]) => {
      if ('int' in node) return [key, Number(node.int)];
      if ('text' in node) return [key, node.text];
      return [key, node.bytes];
    }),
  );
}

const ffi = {
  PublicKey: {
    fromAddress: (address: string) => {
      if (address !== fixture.station_address) throw new Error(`not the fixture station: ${address}`);
      return stationKey;
    },
  },
  Signature: {fromBytes: makeSignature},
  canonicalBytes: (modelJson: string) => {
    expect(fieldsOf(modelJson)).toEqual(req.fields);
    return hexToBytes(req.payload);
  },
  Hash: {
    of: (data: Uint8Array) => {
      expect(bytesToHex(data)).toBe(
        bytesToHex(utf8ToBytes(fixture.request_hash_tag)) + req.payload,
      );
      return {toBytes: () => hexToBytes(req.request_hash), toHex: () => req.request_hash};
    },
  },
} as unknown as RrnCryptoFfi;

function memberWallet(replyFrame: string): Wallet {
  return {
    address: fixture.member_address,
    publicKey: () => memberKey,
    sign: async (message: Uint8Array) => {
      expect(bytesToHex(message)).toBe(req.payload);
      return makeSignature(hexToBytes(req.signature));
    },
    open: async (sealed: Uint8Array) => {
      expect(sealed).toEqual(SEALED_REPLY_NOW);
      return hexToBytes(replyFrame);
    },
  } as unknown as Wallet;
}

async function balanceWith(
  replyFrame: string,
  answer: () => Response = () => new Response(SEALED_REPLY.slice()),
): Promise<{balance_centi: number}> {
  const store = new MemStore();
  await addPairedStation(
    {address: fixture.station_address, host: '192.168.1.5', port: 7500, pairedAt: 1},
    store,
  );
  const fetchImpl = (async (url: string, init: {body: Uint8Array}) => {
    expect(url).toBe('http://192.168.1.5:7500/rpc');
    expect(init.body).toEqual(SEALED_REQUEST);
    return answer();
  }) as unknown as typeof fetch;
  const client = new StationClient(memberWallet(replyFrame), fixture.station_address, {
    store,
    fetchImpl,
    now: () => req.fields.timestamp,
  });
  return client.balance(fixture.member_address);
}

beforeAll(() => registerRrnCryptoFfi(ffi));
beforeEach(() => {
  SEALED_REPLY_NOW = SEALED_REPLY;
  jest.spyOn(Date, 'now').mockReturnValue(req.fields.nonce);
});
afterEach(() => jest.restoreAllMocks());

describe('channel replies against the station fixture', () => {
  it("accepts the station's reply bound to this request", async () => {
    expect(await balanceWith(fixture.ok_reply.frame)).toEqual({balance_centi: 2400});
  });

  it("reads the station's time from its sealed reply to a stale request", async () => {
    const stale = fixture.stale_request;
    const sealed = hexToBytes(stale.sealed_reply);
    // The stand-in opens one sealed reply; this is the one it is given.
    SEALED_REPLY_NOW = sealed;
    const err = await balanceWith(
      stale.reply.frame,
      () =>
        new Response(stale.body, {
          status: stale.status,
          headers: {[stale.header]: stale.sealed_reply},
        }),
    ).catch(e => e);

    expect(err).toMatchObject({kind: 'unauthenticated', refusal: 'clock-skew'});
    expect(err.clock).toEqual({phoneTime: req.fields.timestamp, stationTime: 1760403600});
  });

  it('a reply bound to another request is refused', async () => {
    const err = await balanceWith(fixture.negative.reply.frame).catch(e => e);
    expect(err.kind).toBe('request-mismatch');
  });
});
