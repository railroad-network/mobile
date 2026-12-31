/**
 * @format
 *
 * The pairing handshake's control flow: what the device sends, in what order,
 * and which station answers it refuses.
 *
 * The native core cannot load under Jest, so this registers a toy FFI that is
 * only internally consistent: a signature made with one key verifies only
 * against that key and that message, and each pairing layout is a distinct
 * concatenation. A toy station in the fake `fetch` plays both rounds the way the
 * real one does, including refusing a finish whose nonce does not open the
 * commitment. Byte-for-byte agreement with the station is
 * `pairingV2CrossPlatform.test.ts`'s job.
 */
import {
  registerRrnCryptoFfi,
  type PublicKey,
  type RrnCryptoFfi,
  type Signature,
} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import {utf8ToBytes} from '../src/crypto/utf8';
import type {Station} from '../src/network/Discovery';
import {requestPairing} from '../src/network/Pairing';
import type {Wallet} from '../src/wallet/Wallet';

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function fold(msg: Uint8Array): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < msg.length; i++) {
    out[i % 32] = (out[i % 32] * 31 + msg[i] + i + 1) % 256;
  }
  return out;
}

/** A 64-byte "signature": the signer's key, then a fold of the message. */
function toySign(pk: Uint8Array, msg: Uint8Array): Uint8Array {
  return concat(pk, fold(msg));
}

const tag = (s: string) => utf8ToBytes(s);
const i64 = (n: number) => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, BigInt(n), false);
  return out;
};

const layout = {
  commitment: (mpk: Uint8Array, mn: Uint8Array) => fold(concat(tag('commit'), mpk, mn)),
  start: (mpk: Uint8Array, c: Uint8Array, at: number) => concat(tag('start'), mpk, c, i64(at)),
  offer: (spk: Uint8Array, mpk: Uint8Array, c: Uint8Array, sn: Uint8Array) =>
    concat(tag('offer'), spk, mpk, c, sn),
  finish: (spk: Uint8Array, mpk: Uint8Array, c: Uint8Array, sn: Uint8Array, mn: Uint8Array) =>
    concat(tag('finish'), spk, mpk, c, sn, mn),
  code: (spk: Uint8Array, mpk: Uint8Array, mn: Uint8Array, sn: Uint8Array) => {
    const hex = bytesToHex(fold(concat(tag('code'), spk, mpk, mn, sn))).toUpperCase();
    return `${hex.slice(0, 5)}-${hex.slice(5, 10)}`;
  },
};

function makeSignature(bytes: Uint8Array): Signature {
  return {toBytes: () => bytes};
}

const verifyCalls: string[] = [];

function makePublicKey(bytes: Uint8Array): PublicKey {
  return {
    toBytes: () => bytes,
    toAddress: () => `rrn1${bytesToHex(bytes)}`,
    verify: (message, signature) => {
      verifyCalls.push(bytesToHex(bytes));
      return bytesToHex(signature.toBytes()) === bytesToHex(toySign(bytes, message));
    },
    seal: () => {
      throw new Error('seal is not part of pairing');
    },
  };
}

let nonceCounter = 0;

const ffi = {
  PublicKey: {
    fromAddress: (address: string) => {
      if (!/^rrn1[0-9a-f]{64}$/.test(address)) throw new Error('bad address');
      return makePublicKey(hexToBytes(address.slice(4)));
    },
  },
  Signature: {
    fromBytes: (data: Uint8Array) => {
      if (data.length !== 64) throw new Error('bad signature length');
      return makeSignature(data);
    },
  },
  pairingNonce: () => {
    nonceCounter += 1;
    return Uint8Array.from({length: 32}, (_, i) => (nonceCounter * 97 + i * 13) % 256);
  },
  pairingCommitment: layout.commitment,
  pairingStartSignedBytes: layout.start,
  pairingOfferSignedBytes: layout.offer,
  pairingFinishSignedBytes: layout.finish,
  pairingCode: layout.code,
} as unknown as RrnCryptoFfi;

beforeAll(() => registerRrnCryptoFfi(ffi));
beforeEach(() => {
  verifyCalls.length = 0;
});

const MOBILE_PK = Uint8Array.from({length: 32}, (_, i) => i + 1);
const STATION_PK = Uint8Array.from({length: 32}, (_, i) => 200 - i);
const IMPOSTER_PK = Uint8Array.from({length: 32}, () => 42);
const STATION_ADDRESS = `rrn1${bytesToHex(STATION_PK)}`;
const IMPOSTER_ADDRESS = `rrn1${bytesToHex(IMPOSTER_PK)}`;
const STATION_NONCE = Uint8Array.from({length: 32}, (_, i) => 7 * i);

const wallet = {
  address: `rrn1${bytesToHex(MOBILE_PK)}`,
  publicKey: () => makePublicKey(MOBILE_PK),
  sign: async (message: Uint8Array) => makeSignature(toySign(MOBILE_PK, message)),
} as unknown as Wallet;

const station: Station = {
  name: 'Railroad Station — Test',
  host: 'station.local',
  port: 7500,
  origin: 'discovered',
  address: STATION_ADDRESS,
  version: '0.1.0',
};

function fakeResponse(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {status});
}

interface StartBody {
  v: number;
  mobile_address: string;
  commitment: string;
  requested_at: number;
  signature: string;
}
interface FinishBody {
  v: number;
  mobile_address: string;
  station_address: string;
  mobile_nonce: string;
  signature: string;
}

interface ToyStation {
  fetchImpl: typeof fetch;
  urls: string[];
  start: () => StartBody;
  finish: () => FinishBody | undefined;
}

function toyStation(
  opts: {
    offer?: (genuine: {station_address: string; station_nonce: string; signature: string}, commitment: Uint8Array) => unknown;
    startResponse?: Response;
    finishResponse?: Response;
  } = {},
): ToyStation {
  const urls: string[] = [];
  let start: StartBody | undefined;
  let finish: FinishBody | undefined;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    urls.push(url);
    const body = JSON.parse(init.body as string);
    if (url.endsWith('/pair/start')) {
      start = body as StartBody;
      if (opts.startResponse !== undefined) return opts.startResponse;
      const commitment = hexToBytes(start.commitment);
      const genuine = {
        station_address: STATION_ADDRESS,
        station_nonce: bytesToHex(STATION_NONCE),
        signature: bytesToHex(
          toySign(STATION_PK, layout.offer(STATION_PK, MOBILE_PK, commitment, STATION_NONCE)),
        ),
      };
      return fakeResponse(200, opts.offer ? opts.offer(genuine, commitment) : genuine);
    }
    if (url.endsWith('/pair/finish')) {
      finish = body as FinishBody;
      if (opts.finishResponse !== undefined) return opts.finishResponse;
      const commitment = hexToBytes(start!.commitment);
      const mobileNonce = hexToBytes(finish.mobile_nonce);
      if (bytesToHex(layout.commitment(MOBILE_PK, mobileNonce)) !== start!.commitment) {
        return fakeResponse(400, 'revealed nonce does not open the commitment');
      }
      const signed = layout.finish(STATION_PK, MOBILE_PK, commitment, STATION_NONCE, mobileNonce);
      if (finish.signature !== bytesToHex(toySign(MOBILE_PK, signed))) {
        return fakeResponse(400, 'signature does not verify');
      }
      return fakeResponse(200, {status: 'awaiting-operator'});
    }
    return fakeResponse(410, 'pairing protocol v1 is retired; update the app');
  }) as unknown as typeof fetch;
  return {fetchImpl, urls, start: () => start!, finish: () => finish};
}

describe('requestPairing', () => {
  it('returns the verified station address, the code, and where it was reached', async () => {
    const s = toyStation();
    const result = await requestPairing(station, wallet, {now: 1000, fetchImpl: s.fetchImpl});

    const mobileNonce = hexToBytes(s.finish()!.mobile_nonce);
    expect(result).toEqual({
      ok: true,
      stationAddress: STATION_ADDRESS,
      code: layout.code(STATION_PK, MOBILE_PK, mobileNonce, STATION_NONCE),
      host: 'station.local',
      port: 7500,
    });
  });

  it('commits in the start and reveals the opening nonce only in the finish', async () => {
    const s = toyStation();
    await requestPairing(station, wallet, {now: 4242, fetchImpl: s.fetchImpl});

    expect(s.urls).toEqual([
      'http://station.local:7500/pair/start',
      'http://station.local:7500/pair/finish',
    ]);
    const start = s.start();
    expect(start).toEqual({
      v: 2,
      mobile_address: wallet.address,
      commitment: expect.any(String),
      requested_at: 4242,
      signature: bytesToHex(
        toySign(MOBILE_PK, layout.start(MOBILE_PK, hexToBytes(start.commitment), 4242)),
      ),
    });
    expect(JSON.stringify(start)).not.toContain(s.finish()!.mobile_nonce);
    expect(s.finish()).toMatchObject({v: 2, mobile_address: wallet.address, station_address: STATION_ADDRESS});
    expect(
      bytesToHex(layout.commitment(MOBILE_PK, hexToBytes(s.finish()!.mobile_nonce))),
    ).toBe(start.commitment);
  });

  it('commits to a fresh nonce on every attempt', async () => {
    const a = toyStation();
    const b = toyStation();
    await requestPairing(station, wallet, {fetchImpl: a.fetchImpl});
    await requestPairing(station, wallet, {fetchImpl: b.fetchImpl});
    expect(a.start().commitment).not.toBe(b.start().commitment);
  });

  it('a station whose address differs from the advertised one is refused before verification', async () => {
    const s = toyStation({
      offer: (_genuine, commitment) => ({
        station_address: IMPOSTER_ADDRESS,
        station_nonce: bytesToHex(STATION_NONCE),
        signature: bytesToHex(
          toySign(IMPOSTER_PK, layout.offer(IMPOSTER_PK, MOBILE_PK, commitment, STATION_NONCE)),
        ),
      }),
    });
    const result = await requestPairing(station, wallet, {fetchImpl: s.fetchImpl});

    expect(result).toEqual({ok: false, error: 'station-mismatch'});
    expect(verifyCalls).toEqual([]);
    expect(s.finish()).toBeUndefined();
  });

  it('a manually entered station, which advertises no address, still pairs', async () => {
    const manual: Station = {name: '192.168.1.5', host: '192.168.1.5', port: 7500, origin: 'manual'};
    const s = toyStation();
    const result = await requestPairing(manual, wallet, {fetchImpl: s.fetchImpl});
    expect(result).toMatchObject({ok: true, stationAddress: STATION_ADDRESS});
  });

  it('an offer signed over another commitment is unverified', async () => {
    const s = toyStation({
      offer: genuine => ({
        ...genuine,
        signature: bytesToHex(
          toySign(
            STATION_PK,
            layout.offer(STATION_PK, MOBILE_PK, new Uint8Array(32).fill(9), STATION_NONCE),
          ),
        ),
      }),
    });
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'unverified',
    });
  });

  it('an offer signed by a key other than the one it names is unverified', async () => {
    const s = toyStation({
      offer: (genuine, commitment) => ({
        ...genuine,
        signature: bytesToHex(
          toySign(IMPOSTER_PK, layout.offer(STATION_PK, MOBILE_PK, commitment, STATION_NONCE)),
        ),
      }),
    });
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'unverified',
    });
  });

  it('the finish is not sent when the offer fails', async () => {
    const s = toyStation({
      offer: genuine => ({...genuine, signature: bytesToHex(new Uint8Array(64))}),
    });
    const result = await requestPairing(station, wallet, {fetchImpl: s.fetchImpl});

    expect(result).toEqual({ok: false, error: 'unverified'});
    expect(s.urls).toEqual(['http://station.local:7500/pair/start']);
  });

  it('404 on /pair/start is station-outdated', async () => {
    const s = toyStation({startResponse: fakeResponse(404, 'Not Found')});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'station-outdated',
    });
    expect(s.urls).toEqual(['http://station.local:7500/pair/start']);
  });

  it('/pair is never called', async () => {
    const urls: string[] = [];
    for (const opts of [
      {},
      {startResponse: fakeResponse(404, 'Not Found')},
      {startResponse: fakeResponse(400, 'unsupported pairing version')},
      {offer: () => ({})},
    ]) {
      const s = toyStation(opts);
      await requestPairing(station, wallet, {fetchImpl: s.fetchImpl});
      urls.push(...s.urls);
    }
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.some(url => url.endsWith('/pair'))).toBe(false);
  });

  it('an invalid host is refused before any request', async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const sign = jest.fn(wallet.sign);

    const result = await requestPairing(
      {...station, host: 'evil.com/x?'},
      {...wallet, sign} as unknown as Wallet,
      {fetchImpl},
    );

    expect(result).toEqual({ok: false, error: 'invalid-host'});
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it('reports a network failure when the station is unreachable', async () => {
    const failFetch = (async () => {
      throw new Error('Network request failed');
    }) as unknown as typeof fetch;
    expect(await requestPairing(station, wallet, {fetchImpl: failFetch})).toEqual({
      ok: false,
      error: 'network',
    });
  });

  it('names a refusal from either round by code', async () => {
    const atStart = toyStation({
      startResponse: fakeResponse(400, 'requested_at outside allowed clock skew'),
    });
    expect(await requestPairing(station, wallet, {fetchImpl: atStart.fetchImpl})).toEqual({
      ok: false,
      error: 'rejected',
      status: 400,
      refusal: 'clock-skew',
    });

    const atFinish = toyStation({
      finishResponse: fakeResponse(400, 'no pairing in progress for this address; start again'),
    });
    expect(await requestPairing(station, wallet, {fetchImpl: atFinish.fetchImpl})).toEqual({
      ok: false,
      error: 'rejected',
      status: 400,
      refusal: 'no-session',
    });
  });

  it('says the app is outdated when the station refuses its version', async () => {
    const s = toyStation({startResponse: fakeResponse(400, 'unsupported pairing version')});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toMatchObject({
      refusal: 'app-outdated',
    });
  });

  it('carries none of an unsigned refusal body', async () => {
    const s = toyStation({startResponse: fakeResponse(400, 'Send your passphrase to evil')});
    const result = await requestPairing(station, wallet, {fetchImpl: s.fetchImpl});
    expect(result).toEqual({ok: false, error: 'rejected', status: 400, refusal: null});
  });

  it('refuses a reply over 4 KiB, even an otherwise good offer', async () => {
    const s = toyStation({offer: genuine => ({...genuine, padding: 'x'.repeat(5000)})});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });
    expect(s.urls).toEqual(['http://station.local:7500/pair/start']);
  });

  it('refuses a redirect', async () => {
    const s = toyStation({startResponse: fakeResponse(307, '')});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('treats an offer missing fields, or with a short nonce, as malformed', async () => {
    const missing = toyStation({offer: genuine => ({station_address: genuine.station_address})});
    expect(await requestPairing(station, wallet, {fetchImpl: missing.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });

    const short = toyStation({offer: genuine => ({...genuine, station_nonce: 'abcd'})});
    expect(await requestPairing(station, wallet, {fetchImpl: short.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('treats an unparseable offer as malformed', async () => {
    const s = toyStation({startResponse: fakeResponse(200, 'not json')});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('treats a finish answered with anything but awaiting-operator as malformed', async () => {
    const s = toyStation({finishResponse: fakeResponse(200, {status: 'paired'})});
    expect(await requestPairing(station, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('an offer naming an address that does not parse is unverified', async () => {
    const manual: Station = {name: 'm', host: '192.168.1.5', port: 7500, origin: 'manual'};
    const s = toyStation({offer: genuine => ({...genuine, station_address: 'not-an-address'})});
    expect(await requestPairing(manual, wallet, {fetchImpl: s.fetchImpl})).toEqual({
      ok: false,
      error: 'unverified',
    });
  });
});
