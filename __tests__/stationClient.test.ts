/**
 * @format
 *
 * Authenticated request-channel client tests (T1.3.4, ADR-0008).
 */
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import {bytesToUtf8, utf8ToBytes} from '../src/crypto/utf8';
import type {SecureStore} from '../src/crypto/SecureStore';
import {addPairedStation} from '../src/network/pairedStation';
import {
  getReachability,
  resetReachability,
} from '../src/network/connectivityStore';
import {StationClient, StationClientError} from '../src/network/StationClient';
import {runSubscription} from '../src/network/stationSubscription';
import {getCursor} from '../src/network/stationCursor';
import {dayAndTime} from '../src/ledger/format';
import type {Wallet} from '../src/wallet/Wallet';

// --- in-memory secure store -------------------------------------------------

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

// --- a tiny consistent crypto model -----------------------------------------
//
// A key is identified by a 32-byte pubkey (here filled from a one-byte tag).
// seal(pt) = recipientPubkey(32) ‖ pt; open strips it iff addressed to us.
// A signature is 64 deterministic bytes over (pubkey, message).

const MOBILE_TAG = 0x11;
const STATION_TAG = 0x22;

const pubkeyFor = (tag: number): Uint8Array => new Uint8Array(32).fill(tag);
const addressFor = (tag: number): string => `rrn1${bytesToHex(pubkeyFor(tag))}`;

function sigFor(pubkey: Uint8Array, message: Uint8Array): Uint8Array {
  let acc = 0;
  for (const b of pubkey) acc = (acc + b) & 0xff;
  for (const b of message) acc = (acc * 31 + b) & 0xff;
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) out[i] = (acc + i) & 0xff;
  return out;
}

function fold(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < data.length; i++) {
    out[i % 32] = (out[i % 32] * 31 + data[i] + i + 1) % 256;
  }
  return out;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

interface FakeSignature {
  toBytes(): Uint8Array;
}
function makeSignature(bytes: Uint8Array): FakeSignature {
  return {toBytes: () => bytes};
}

function makePublicKey(tag: number) {
  const pk = pubkeyFor(tag);
  return {
    toBytes: () => pk,
    toAddress: () => addressFor(tag),
    verify: (message: Uint8Array, signature: FakeSignature) =>
      bytesToHex(signature.toBytes()) === bytesToHex(sigFor(pk, message)),
    seal: (plaintext: Uint8Array) => {
      const out = new Uint8Array(pk.length + plaintext.length);
      out.set(pk, 0);
      out.set(plaintext, pk.length);
      return out;
    },
  };
}

function makeKeypair(tag: number) {
  const pk = pubkeyFor(tag);
  return {
    publicKey: () => makePublicKey(tag),
    sign: (message: Uint8Array) => makeSignature(sigFor(pk, message)),
    open: (sealed: Uint8Array) => {
      if (bytesToHex(sealed.subarray(0, 32)) !== bytesToHex(pk)) {
        throw new Error('sealed to a different key');
      }
      return sealed.subarray(32);
    },
  };
}

/** A duck-typed Wallet for the mobile side. */
function makeWallet(tag: number): Wallet {
  const kp = makeKeypair(tag);
  return {
    address: addressFor(tag),
    publicKey: () => kp.publicKey(),
    sign: async (m: Uint8Array) => kp.sign(m),
    open: async (s: Uint8Array) => kp.open(s),
  } as unknown as Wallet;
}

const tagForAddress = new Map<string, number>([
  [addressFor(MOBILE_TAG), MOBILE_TAG],
  [addressFor(STATION_TAG), STATION_TAG],
]);

const fakeFfi = {
  Keypair: {generate: () => makeKeypair(0)},
  PublicKey: {
    fromBytes: () => {
      throw new Error('not used');
    },
    fromAddress: (address: string) => {
      const tag = tagForAddress.get(address);
      if (tag === undefined) throw new Error(`invalid address: ${address}`);
      return makePublicKey(tag);
    },
  },
  Signature: {fromBytes: (data: Uint8Array) => makeSignature(data)},
  Hash: {of: (data: Uint8Array) => ({toBytes: () => fold(data), toHex: () => bytesToHex(fold(data))})},
  isValidAddress: (a: string) => tagForAddress.has(a),
  // canonicalBytes: the request envelope is a tagged CBOR model; for the test we
  // encode it as its deterministic JSON so the loopback station can read fields.
  canonicalBytes: (json: string) => utf8ToBytes(json),
  WalletContents: {createNew: () => makeKeypair(0)},
  EncryptedWallet: {
    encrypt: () => {
      throw new Error('not used');
    },
    fromBytes: () => {
      throw new Error('not used');
    },
  },
  RecoveryPackage: {create: () => {
    throw new Error('not used');
  }},
  parseShardPayload: () => {
    throw new Error('not used');
  },
} as unknown as RrnCryptoFfi;

// --- the loopback station (inside the fake fetch) ---------------------------

const LEN = 4;
const readLen = (b: Uint8Array): number =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, false);
function frameReply(payload: Uint8Array, sig: Uint8Array): Uint8Array {
  const out = new Uint8Array(LEN + payload.length + sig.length);
  new DataView(out.buffer).setUint32(0, payload.length, false);
  out.set(payload, LEN);
  out.set(sig, LEN + payload.length);
  return out;
}

/** Reads the request envelope's fields from a sealed request. */
function readRequest(sealed: Uint8Array): {
  v: number;
  nonce: number;
  method: string;
  params: string;
  signerHex: string;
  signerTag: number;
  requestHash: string;
} {
  const frame = makeKeypair(STATION_TAG).open(sealed); // throws if not for us
  const payload = frame.subarray(LEN, LEN + readLen(frame));
  const model = JSON.parse(bytesToUtf8(payload)) as {map: Array<[string, Record<string, string>]>};
  const fields = Object.fromEntries(model.map);
  const signerHex = fields.signer.bytes;
  return {
    v: Number(fields.v.int),
    nonce: Number(fields.nonce.int),
    method: fields.method.text,
    params: fields.params.text,
    signerHex,
    signerTag: hexToBytes(signerHex)[0],
    requestHash: bytesToHex(fold(concat(utf8ToBytes('rrn-channel-request-v2'), payload))),
  };
}

interface ReplyOverrides {
  nonce?: number;
  version?: number;
  recipient?: string | null;
  requestHash?: string | null;
  signWrong?: boolean;
  signUntagged?: boolean;
}

function stationReply(
  sealed: Uint8Array,
  build: (
    method: string,
    params: string,
  ) => {
    result?: string;
    error?: {code: number; message: string; reason?: unknown; params?: unknown};
    station_time?: number;
  },
  overrides: ReplyOverrides = {},
): Uint8Array {
  const {nonce, method, params, signerHex, signerTag, requestHash} = readRequest(sealed);
  const reply: Record<string, unknown> = {
    v: overrides.version ?? 2,
    nonce: overrides.nonce ?? nonce,
    recipient: overrides.recipient === undefined ? signerHex : overrides.recipient,
    request_hash: overrides.requestHash === undefined ? requestHash : overrides.requestHash,
    ...build(method, params),
  };
  for (const key of ['recipient', 'request_hash']) {
    if (reply[key] === null) delete reply[key];
  }
  const payload = utf8ToBytes(JSON.stringify(reply));
  const stationPk = pubkeyFor(STATION_TAG);
  const signed = overrides.signUntagged
    ? payload
    : concat(utf8ToBytes('rrn-channel-resp-v2'), payload);
  const sig = overrides.signWrong
    ? new Uint8Array(64) // a signature that will not verify
    : sigFor(stationPk, signed);
  const frame = frameReply(payload, sig);
  return makePublicKey(signerTag).seal(frame);
}

function okResponse(body: Uint8Array): Response {
  return new Response(body.slice());
}
function errResponse(status: number, reason: string): Response {
  return new Response(reason, {status});
}

// --- tests ------------------------------------------------------------------

const STATION_ADDR = addressFor(STATION_TAG);

beforeAll(() => registerRrnCryptoFfi(fakeFfi));

async function pairedStore(): Promise<MemStore> {
  const store = new MemStore();
  await addPairedStation(
    {address: STATION_ADDR, host: '192.168.1.5', port: 7500, pairedAt: 1000},
    store,
  );
  return store;
}

function clientWith(
  store: MemStore,
  fetchImpl: typeof fetch,
): StationClient {
  return new StationClient(makeWallet(MOBILE_TAG), STATION_ADDR, {
    store,
    fetchImpl,
    now: () => 1_700_000_000,
  });
}

describe('StationClient', () => {
  test('balance round-trips through seal/sign/open/verify', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({balance_centi: 2400})})),
      )) as unknown as typeof fetch;

    const client = clientWith(store, fetchImpl);
    const result = await client.balance();
    expect(result.balance_centi).toBe(2400);
  });

  test('a successful read marks the connection reachable (resolves "connecting")', async () => {
    resetReachability(); // start from unknown (the "connecting" state)
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({balance_centi: 0})})),
      )) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).balance();
    expect(getReachability()).toBe('reachable');
  });

  test('a method-error reply still marks reachable — the station answered', async () => {
    resetReachability();
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({
          error: {code: -32601, message: 'no such method'},
        })),
      )) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).whoami().catch(() => {});
    expect(getReachability()).toBe('reachable');
  });

  test('posts to /rpc on the resolved endpoint', async () => {
    const store = await pairedStore();
    let seenUrl = '';
    const fetchImpl = (async (url: string, init: {body: Uint8Array}) => {
      seenUrl = url;
      return okResponse(stationReply(init.body, () => ({result: JSON.stringify({address: STATION_ADDR})})));
    }) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).whoami();
    expect(seenUrl).toBe('http://192.168.1.5:7500/rpc');
  });

  test('the request carries the method and JSON params', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(stationReply(init.body, () => ({result: JSON.stringify({transactions: []})})));
    }) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).transactions('rrn1me', 25);
    expect(seen).toEqual({method: 'transactions', params: JSON.stringify({address: 'rrn1me', limit: 25})});
  });

  test('my_cases names skip only when some cards are to be left out', async () => {
    const store = await pairedStore();
    const seen: string[] = [];
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      seen.push(readRequest(init.body).params);
      return okResponse(stationReply(init.body, () => ({result: JSON.stringify({cards: [], more: 0})})));
    }) as unknown as typeof fetch;

    const client = clientWith(store, fetchImpl);
    await client.myCases();
    await client.myCases({skip: 50});
    expect(seen).toEqual(['{}', '{"skip":50}']);
  });

  test.each([
    ['listing', 'listing_id', (c: StationClient, id: string) => c.marketplaceListing(id)],
    ['inquiry', 'inquiry_id', (c: StationClient, id: string) => c.inquiryThread(id)],
    ['contract', 'contract_id', (c: StationClient, id: string) => c.marketplaceContractShow(id)],
  ])('a %s reply for another id is refused', async (_, field, read) => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({[field]: 'bb'.repeat(32)})})),
      )) as unknown as typeof fetch;

    const client = clientWith(store, fetchImpl);
    await expect(read(client, 'aa'.repeat(32))).rejects.toMatchObject({kind: 'malformed'});
    await expect(read(client, 'bb'.repeat(32))).resolves.toMatchObject({[field]: 'bb'.repeat(32)});
  });

  test('a dispute reply about another transaction is refused', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({tx_id: 'bb'.repeat(32)})})),
      )) as unknown as typeof fetch;

    const client = clientWith(store, fetchImpl);
    await expect(client.dispute('aa'.repeat(32))).rejects.toMatchObject({kind: 'malformed'});
    await expect(client.dispute('bb'.repeat(32))).resolves.toMatchObject({tx_id: 'bb'.repeat(32)});
  });

  test('a vouch reply carries the effect the station gives', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, method => ({
          result: JSON.stringify(
            method === 'submit_vouch'
              ? {vouch_id: 'v1', effect: 'waiting', fake_cost_centi: 50}
              : {nonce: 1},
          ),
        })),
      )) as unknown as typeof fetch;

    const reply = await clientWith(store, fetchImpl).submitVouch(
      new Uint8Array([1]),
      new Uint8Array(64),
    );
    expect(reply).toEqual({vouchId: 'v1', effect: 'waiting', fakeCostCenti: 50});
  });

  test('an effect this app does not know reads as none', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            given: [{vouch_id: 'v1', effect: 'something_new'}, {vouch_id: 'v2', effect: 'never'}],
            received: [],
          }),
        })),
      )) as unknown as typeof fetch;

    const {given} = await clientWith(store, fetchImpl).listVouches();
    expect(given.map(row => row.effect)).toEqual([undefined, 'never']);
  });

  test('nonces strictly increase across calls', async () => {
    const store = await pairedStore();
    const nonces: number[] = [];
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      nonces.push(readRequest(init.body).nonce);
      return okResponse(stationReply(init.body, () => ({result: '{}'})));
    }) as unknown as typeof fetch;

    const client = clientWith(store, fetchImpl);
    await client.whoami();
    await client.whoami();
    await client.whoami();
    expect(nonces[1]).toBeGreaterThan(nonces[0]);
    expect(nonces[2]).toBeGreaterThan(nonces[1]);
  });

  test('a method error becomes a method-error', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({error: {code: -32601, message: 'method not available'}})),
      )) as unknown as typeof fetch;

    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err).toBeInstanceOf(StationClientError);
    expect(err.kind).toBe('method-error');
    expect(err.code).toBe(-32601);
  });

  const answering = (error: {code: number; message: string; reason?: unknown; params?: unknown}) =>
    (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(stationReply(init.body, () => ({error})))) as unknown as typeof fetch;

  const write = (client: StationClient) =>
    client.submitSignedRecord('submit_dispute', 'signed_dispute', new Uint8Array(1), new Uint8Array(64));

  test('a method error keeps the reason and the numbers it names', async () => {
    const fetchImpl = answering({
      code: -32602,
      message: 'below the floor',
      reason: 'ledger.debt_floor_exceeded',
      params: {floor_centi: -2000},
    });
    const err = await write(clientWith(await pairedStore(), fetchImpl)).catch(e => e);
    expect(err).toMatchObject({
      reason: 'ledger.debt_floor_exceeded',
      params: {floor_centi: -2000},
      writeAttempted: true,
    });
  });

  test('a reason that is not a code is dropped', async () => {
    const fetchImpl = answering({code: -32602, message: 'no', reason: 'Call 555 0100 now'});
    const err = await write(clientWith(await pairedStore(), fetchImpl)).catch(e => e);
    expect(err.reason).toBeUndefined();
  });

  test.each([
    ['signed record', write],
    ['charter signature', (c: StationClient) => c.submitCharterSignature(new Uint8Array(64))],
  ])('a %s whose reply is lost is marked as having left the phone', async (_name, send) => {
    const fetchImpl = (async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
    const client = clientWith(await pairedStore(), fetchImpl);

    await expect(send(client)).rejects.toMatchObject({kind: 'unreachable', writeAttempted: true});
    await expect(client.whoami()).rejects.toMatchObject({kind: 'unreachable', writeAttempted: false});
  });

  test('a station out of reach is found by a read, before anything is written', async () => {
    const methods: string[] = [];
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      methods.push(readRequest(init.body).method);
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const err = await clientWith(await pairedStore(), fetchImpl)
      .submitVote(new Uint8Array(1), new Uint8Array(64))
      .catch(e => e);
    expect(err).toMatchObject({kind: 'unreachable', writeAttempted: false});
    expect(methods).toEqual(['whoami']);
  });

  test('a write with nowhere to go never left the phone', async () => {
    const err = await write(clientWith(new MemStore(), answering({code: 0, message: ''}))).catch(
      e => e,
    );
    expect(err).toMatchObject({kind: 'unreachable', writeAttempted: false});
  });

  test('a 401 is unauthenticated', async () => {
    const store = await pairedStore();
    const fetchImpl = (async () => errResponse(401, 'stale or replayed nonce')) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err.kind).toBe('unauthenticated');
  });

  test('a 503 and a network failure are both unreachable', async () => {
    const store = await pairedStore();
    const err503 = await clientWith(store, (async () => errResponse(503, 'down')) as unknown as typeof fetch)
      .whoami()
      .catch(e => e);
    expect(err503.kind).toBe('unreachable');

    const errNet = await clientWith(store, (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch)
      .whoami()
      .catch(e => e);
    expect(errNet.kind).toBe('unreachable');
  });

  test('an unpaired station is unreachable (not-paired)', async () => {
    const store = new MemStore(); // no pairing recorded
    const err = await clientWith(store, (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch)
      .whoami()
      .catch(e => e);
    expect(err.kind).toBe('unreachable');
  });

  test('a reply signed by the wrong key is unverified', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}'}), {signWrong: true}),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err.kind).toBe('unverified');
  });

  test('requests carry v: 2', async () => {
    const store = await pairedStore();
    let version = 0;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      version = readRequest(init.body).v;
      return okResponse(stationReply(init.body, () => ({result: '{}'})));
    }) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).whoami();
    expect(version).toBe(2);
  });

  test('a v1 reply is a request-mismatch', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}'}), {
          version: 1,
          recipient: null,
          requestHash: null,
        }),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err).toBeInstanceOf(StationClientError);
    expect(err.kind).toBe('request-mismatch');
    expect(err.message).toBe('station reply does not answer this request');
  });

  test('a reply naming another recipient is a request-mismatch', async () => {
    const store = await pairedStore();
    const other = bytesToHex(pubkeyFor(0x33));
    for (const recipient of [other, null]) {
      const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
        okResponse(
          stationReply(init.body, () => ({result: '{}'}), {recipient}),
        )) as unknown as typeof fetch;
      const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
      expect(err.kind).toBe('request-mismatch');
    }
  });

  test('a reply without the request hash is a request-mismatch', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}'}), {requestHash: null}),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err.kind).toBe('request-mismatch');
  });

  test('a reply signed without the tag is unverified', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}'}), {signUntagged: true}),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err.kind).toBe('unverified');
  });

  test('subscribe heartbeats are checked the same way', async () => {
    const store = await pairedStore();
    const heartbeat = () => ({result: JSON.stringify({last_seen_event_id: 7, events: []})});
    const replayed = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, heartbeat, {requestHash: 'ab'.repeat(32)}),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, replayed).subscribe(7).catch(e => e);
    expect(err.kind).toBe('request-mismatch');

    const genuine = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(stationReply(init.body, heartbeat))) as unknown as typeof fetch;
    expect(await clientWith(store, genuine).subscribe(7)).toEqual({
      lastSeenEventId: 7,
      events: [],
    });
  });

  test('a reply echoing the wrong nonce is rejected as malformed', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}'}), {nonce: 999}),
      )) as unknown as typeof fetch;
    const err = await clientWith(store, fetchImpl).whoami().catch(e => e);
    expect(err.kind).toBe('malformed');
  });

  test('subscribe posts to /subscribe with the cursor and returns events', async () => {
    const store = await pairedStore();
    let seenUrl = '';
    let seenMethod = '';
    let seenParams = '';
    const events = [
      {
        id: 5,
        kind: 'proposal_received',
        transaction: {
          id: 'tx1',
          counterparty_address: 'rrn1x',
          direction: 'in',
          amount_centi: 500,
          state: 'pending',
          timestamp: 1,
          nonce: 0,
        },
      },
    ];
    const fetchImpl = (async (url: string, init: {body: Uint8Array}) => {
      seenUrl = url;
      const req = readRequest(init.body);
      seenMethod = req.method;
      seenParams = req.params;
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({last_seen_event_id: 5, events}),
        })),
      );
    }) as unknown as typeof fetch;

    const result = await clientWith(store, fetchImpl).subscribe(3);
    expect(seenUrl).toBe('http://192.168.1.5:7500/subscribe');
    expect(seenMethod).toBe('subscribe');
    expect(JSON.parse(seenParams)).toEqual({last_seen_event_id: 3});
    expect(result.lastSeenEventId).toBe(5);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].kind).toBe('proposal_received');
  });

  test('an empty subscribe heartbeat carries no events but advances the cursor', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({last_seen_event_id: 7, events: []}),
        })),
      )) as unknown as typeof fetch;

    const result = await clientWith(store, fetchImpl).subscribe(7);
    expect(result.events).toEqual([]);
    expect(result.lastSeenEventId).toBe(7);
  });

  test('reputation asks for no address — the station scopes it to the signer (T1.5.9)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            address: 'rrn1me',
            composite: 2.1,
            band: 'Member',
            dimensions: [{name: 'trade_reliability', value: 4.5, weight: 0.3, live: true}],
            domain_competence: [],
            scale_max: 5.0,
            max_composite_now: 2.75,
            anchored: true,
            anchoring_voucher_address: 'rrn1anchor',
            anchor_dimension_cap: 1.0,
            computed_at: 1_700_000_000,
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const standing = await clientWith(store, fetchImpl).reputation();
    expect(seen).toEqual({method: 'reputation', params: '{}'});
    expect(standing.band).toBe('Member');
    expect(standing.anchored).toBe(true);
    // The ceiling arrives from the station rather than being assumed here.
    expect(standing.max_composite_now).toBe(2.75);
  });

  test('reputation_band carries the address it is asking about (T1.5.9)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            address: 'rrn1them',
            composite: 0,
            band: 'New',
            computed_at: 1_700_000_000,
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const band = await clientWith(store, fetchImpl).reputationBand('rrn1them');
    expect(seen).toEqual({
      method: 'reputation_band',
      params: JSON.stringify({address: 'rrn1them'}),
    });
    expect(band.band).toBe('New');
  });

  test('governance_charter asks for no address and returns the charter (T1.9.8)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            published: true,
            version: 1,
            charter_hash: 'ab'.repeat(32),
            community_id: 'rrn-phase0',
            founding_principles: ['Be kind'],
            rights_floor: ['A voice'],
            founders: ['rrn1a', 'rrn1b'],
            statute_quorum_pct: 30,
            statute_approval_pct: 50,
            deliberation_window_days: 7,
            implementation_delay_days: 7,
            emergency_threshold_pct: 67,
            charter_quorum_pct: 50,
            charter_approval_pct: 75,
            charter_deliberation_window_days: 30,
            cosign_threshold: 3,
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const charter = await clientWith(store, fetchImpl).governanceCharter();
    expect(seen).toEqual({method: 'governance_charter', params: '{}'});
    expect(charter.published).toBe(true);
    expect(charter.cosign_threshold).toBe(3);
  });

  test('governance_proposals unwraps the proposals array (T1.9.8)', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            proposals: [
              {
                proposal_id: 'aa'.repeat(32),
                author: 'rrn1a',
                title: 'A statute',
                kind: 'statute',
                created_at: 1,
                voting_ends_at: 2,
                implementation_at: 3,
                phase: 'voting',
                published: true,
                cosigner_count: 3,
                tally: {
                  yes: 2,
                  no: 1,
                  abstain: 0,
                  eligible_voters: 5,
                  quorum_met: false,
                  approval_met: true,
                },
                enacted: false,
              },
            ],
          }),
        })),
      )) as unknown as typeof fetch;

    const {proposals} = await clientWith(store, fetchImpl).governanceProposals();
    expect(proposals).toHaveLength(1);
    expect(proposals[0].kind).toBe('statute');
    expect(proposals[0].tally.yes).toBe(2);
  });

  test('governance_proposal carries the proposal id it asks about (T1.9.8)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const id = 'cc'.repeat(32);
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            proposal_id: id,
            author: 'rrn1a',
            title: 'A statute',
            kind: 'statute',
            created_at: 1,
            voting_ends_at: 2,
            implementation_at: 3,
            phase: 'deliberation',
            published: false,
            cosigner_count: 1,
            tally: {
              yes: 0,
              no: 0,
              abstain: 0,
              eligible_voters: 5,
              quorum_met: false,
              approval_met: false,
            },
            enacted: false,
            body: 'The full text.',
            cosigners: ['rrn1a'],
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const detail = await clientWith(store, fetchImpl).governanceProposal(id);
    expect(seen).toEqual({
      method: 'governance_proposal',
      params: JSON.stringify({proposal_id: id}),
    });
    expect(detail.body).toBe('The full text.');
    expect(detail.cosigners).toEqual(['rrn1a']);
  });

  test('signedRecord asks for the id and returns the envelope', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const id = 'dd'.repeat(32);
    const envelope = {
      kind: 'rrn.tx.proposal',
      body_hex: 'a1',
      signer_hex: 'b2'.repeat(32),
      signature_hex: 'c3'.repeat(64),
      seq: 42,
    };
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(stationReply(init.body, () => ({result: JSON.stringify(envelope)})));
    }) as unknown as typeof fetch;

    const record = await clientWith(store, fetchImpl).signedRecord(id);
    expect(seen).toEqual({method: 'signed_record', params: JSON.stringify({id})});
    expect(record).toEqual(envelope);
  });

  test('signedRecord refuses a reply missing a field', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({kind: 'rrn.tx.proposal', body_hex: 'a1', seq: 1}),
        })),
      )) as unknown as typeof fetch;

    await expect(clientWith(store, fetchImpl).signedRecord('dd'.repeat(32))).rejects.toMatchObject({
      kind: 'malformed',
    });
  });

  test("equivocation reads and writes use the station's method and field names", async () => {
    const store = await pairedStore();
    const id = 'ee'.repeat(32);
    const view = {case_id: id, round: 1, next_reseat_round: null};
    const seen: {method: string; params: Record<string, unknown>}[] = [];
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen.push({method, params: JSON.parse(params)});
      const result = method === 'equivocation_cases' ? {cases: [view]} : view;
      return okResponse(stationReply(init.body, () => ({result: JSON.stringify(result)})));
    }) as unknown as typeof fetch;
    const client = clientWith(store, fetchImpl);

    expect(await client.equivocationCases()).toEqual({cases: [view]});
    expect(await client.equivocationCase(id)).toEqual(view);
    await client.submitEquivocationBallot(new Uint8Array([1]), new Uint8Array(64));
    await client.submitEquivocationReseat(new Uint8Array([2]), new Uint8Array(64));

    expect(seen.map(c => [c.method, Object.keys(c.params)])).toEqual([
      ['equivocation_cases', []],
      ['equivocation_case', ['case_id']],
      // Each write follows a read that shows the station is there.
      ['whoami', []],
      ['submit_equivocation_ballot', ['signed_ballot']],
      ['whoami', []],
      ['submit_equivocation_reseat', ['signed_reseat']],
    ]);
    expect(seen[1].params.case_id).toBe(id);
  });

  test('submitCosign posts governance_submit_cosign and returns the count (T1.9.8)', async () => {
    const store = await pairedStore();
    let seenMethod = '';
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      seenMethod = readRequest(init.body).method;
      return okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({cosigner_count: 2})})),
      );
    }) as unknown as typeof fetch;

    const result = await clientWith(store, fetchImpl).submitCosign(
      new Uint8Array([1, 2, 3]),
      new Uint8Array(64),
    );
    expect(seenMethod).toBe('governance_submit_cosign');
    expect(result.cosignerCount).toBe(2);
  });

  test('submitVote posts governance_submit_vote (T1.9.8)', async () => {
    const store = await pairedStore();
    let seenMethod = '';
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      seenMethod = readRequest(init.body).method;
      return okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({ok: true})})),
      );
    }) as unknown as typeof fetch;

    await clientWith(store, fetchImpl).submitVote(
      new Uint8Array([1, 2, 3]),
      new Uint8Array(64),
    );
    expect(seenMethod).toBe('governance_submit_vote');
  });

  test('pendingCharter reads a ceremony in progress (founding-charter)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            exists: true,
            published: false,
            charter_hash: 'ab'.repeat(32),
            community_id: 'northern-forest',
            founding_principles: ['Mutual aid'],
            rights_floor: ['Right to leave'],
            founders: ['rrn1a', 'rrn1b', 'rrn1c'],
            signed_founders: ['rrn1a'],
            threshold: 3,
            created_at: 1_754_000_000,
            version: 1,
            body_hex: 'cd'.repeat(8),
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const pending = await clientWith(store, fetchImpl).pendingCharter();
    expect(seen).toEqual({method: 'governance_pending_charter', params: '{}'});
    expect(pending.exists).toBe(true);
    expect(pending.published).toBe(false);
    expect(pending.founders).toEqual(['rrn1a', 'rrn1b', 'rrn1c']);
    expect(pending.signed_founders).toEqual(['rrn1a']);
    expect(pending.threshold).toBe(3);
    expect(pending.body_hex).toBe('cd'.repeat(8));
  });

  test('pendingCharter normalizes a no-ceremony {exists:false} reply', async () => {
    const store = await pairedStore();
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: JSON.stringify({exists: false})})),
      )) as unknown as typeof fetch;

    const pending = await clientWith(store, fetchImpl).pendingCharter();
    expect(pending.exists).toBe(false);
    // Every field is safely defaulted, so callers can branch on `exists` alone.
    expect(pending.founders).toEqual([]);
    expect(pending.signed_founders).toEqual([]);
    expect(pending.threshold).toBe(0);
    expect(pending.body_hex).toBe('');
  });

  test('submitCharterSignature posts the raw signature hex (founding-charter)', async () => {
    const store = await pairedStore();
    let seen: {method: string; params: string} | null = null;
    const fetchImpl = (async (_url: string, init: {body: Uint8Array}) => {
      const {method, params} = readRequest(init.body);
      seen = {method, params};
      return okResponse(
        stationReply(init.body, () => ({
          result: JSON.stringify({
            exists: true,
            published: true,
            charter_hash: 'ab'.repeat(32),
            community_id: 'northern-forest',
            founding_principles: [],
            rights_floor: [],
            founders: ['rrn1a', 'rrn1b'],
            signed_founders: ['rrn1a', 'rrn1b'],
            threshold: 2,
            created_at: 1_754_000_000,
            version: 1,
            body_hex: 'cd'.repeat(8),
          }),
        })),
      );
    }) as unknown as typeof fetch;

    const sig = Uint8Array.from({length: 64}, (_v, i) => i);
    const updated = await clientWith(store, fetchImpl).submitCharterSignature(sig);
    expect(seen!.method).toBe('governance_submit_charter_signature');
    // The param is the raw 64-byte signature hex under `charter_signature` — not
    // a framed signed-record (the signer is the authenticated envelope).
    const expectedHex = Array.from(sig)
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
    expect(JSON.parse(seen!.params)).toEqual({charter_signature: expectedHex});
    expect(updated.published).toBe(true);
  });
});

describe('an unsigned reply', () => {
  const HOSTILE = 'Station moved. Your wallet must be re-paired with rrn1evil.';
  const UNREACHABLE = 'Couldn’t reach your station. Connect to it and try again.';
  const CAP = 8 * 1024 * 1024;

  afterEach(() => jest.useRealTimers());

  async function failureFrom(reply: () => Response): Promise<StationClientError> {
    const fetchImpl = (async () => reply()) as unknown as typeof fetch;
    return clientWith(await pairedStore(), fetchImpl)
      .whoami()
      .then(
        () => {
          throw new Error('expected a failure');
        },
        e => e as StationClientError,
      );
  }

  test.each([
    [400, 'rejected'],
    [401, 'unauthenticated'],
    [422, 'rejected'],
    [503, 'unreachable'],
  ])('never becomes the message of a %i', async (status, kind) => {
    const err = await failureFrom(() => errResponse(status, HOSTILE));
    expect(err.kind).toBe(kind);
    expect(err.status).toBe(status);
    expect(err.message).not.toContain('re-paired');
    expect(err.message).not.toContain('rrn1evil');
  });

  test.each([
    [401, 'timestamp outside allowed clock skew', 'clock-skew', 'One of the two clocks is wrong'],
    [401, 'signer is not a paired mobile', 'not-paired', 'didn’t recognise this phone'],
    [400, 'unsupported envelope version', 'app-outdated', 'too old for this station'],
    [401, 'stale or replayed nonce', 'replayed', 'didn’t accept this request'],
    [503, 'station unavailable', 'busy', 'busy or restarting'],
    [429, HOSTILE, 'busy', 'busy or restarting'],
  ])('a %i "%s" gets the phone’s own sentence', async (status, body, refusal, words) => {
    const err = await failureFrom(() => errResponse(status, body));
    expect(err.refusal).toBe(refusal);
    expect(err.message).toContain(words);
  });

  test('a body that only contains a station string is not matched', async () => {
    const err = await failureFrom(() =>
      errResponse(400, 'unsupported envelope version. Visit evil.example'),
    );
    expect(err.refusal).toBeNull();
    expect(err.message).toBe('The station refused the request (code 400).');
  });

  test.each([301, 302, 303, 307, 308])('a %i is refused', async status => {
    const err = await failureFrom(
      () => new Response(null, {status, headers: {Location: 'http://203.0.113.9/'}}),
    );
    expect(err).toMatchObject({kind: 'unreachable', message: UNREACHABLE});
  });

  test.each([
    ['with no declared length', {}],
    ['that declares its length', {'Content-Length': String(CAP + 1)}],
  ])('over 8 MiB %s is refused before the wallet sees it', async (_name, headers) => {
    const wallet = makeWallet(MOBILE_TAG);
    const open = jest.spyOn(wallet, 'open');
    const fetchImpl = (async () =>
      new Response(new Uint8Array(CAP + 1), {headers})) as unknown as typeof fetch;
    const client = new StationClient(wallet, STATION_ADDR, {
      store: await pairedStore(),
      fetchImpl,
    });

    await expect(client.whoami()).rejects.toMatchObject({
      kind: 'too-large',
      message: 'The station’s reply was too large for this phone to accept.',
    });
    expect(open).not.toHaveBeenCalled();
  });

  test('a request carries a fixed language, not the phone’s', async () => {
    let headers: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: {headers: Record<string, string>}) => {
      headers = init.headers;
      return errResponse(503, '');
    }) as unknown as typeof fetch;

    await clientWith(await pairedStore(), fetchImpl).whoami().catch(() => {});
    expect(headers['Accept-Language']).toBe('en');
  });

  test('a request that never settles times out as unreachable', async () => {
    const store = await pairedStore();
    jest.useFakeTimers();
    // React Native's fetch can throw inside its own timer and leave the promise
    // pending for good, so the deadline cannot rely on fetch rejecting.
    const fetchImpl = (() => new Promise(() => {})) as unknown as typeof fetch;
    let failure: unknown;
    clientWith(store, fetchImpl)
      .whoami()
      .catch(e => (failure = e));

    await jest.advanceTimersByTimeAsync(10_000);
    expect(failure).toMatchObject({kind: 'unreachable', message: UNREACHABLE});
  });

  test('a backlog too large for one reply backs off and keeps the cursor', async () => {
    const store = await pairedStore();
    const fetchImpl = (async () =>
      new Response(new Uint8Array(CAP + 1))) as unknown as typeof fetch;
    const controller = new AbortController();
    const passes: unknown[] = [];
    const waits: number[] = [];

    await runSubscription(clientWith(store, fetchImpl), STATION_ADDR, {
      signal: controller.signal,
      store,
      onEvent: () => {},
      onStatus: (...pass) => passes.push(pass),
      sleep: async ms => {
        waits.push(ms);
        if (waits.length === 3) {
          controller.abort();
        }
      },
    });

    expect(waits).toEqual([1000, 2000, 4000]);
    expect(passes).toEqual([
      [false, true],
      [false, true],
      [false, true],
    ]);
    expect(await getCursor(STATION_ADDR, store)).toBe(0);
  });

  test('a station that goes silent is reported offline and retried', async () => {
    const store = await pairedStore();
    jest.useFakeTimers();
    // What React Native's fetch does when its signal aborts.
    const fetchImpl = ((_url: string, init: {signal: AbortSignal}) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const aborted = new Error('Aborted');
          aborted.name = 'AbortError';
          reject(aborted);
        });
      })) as unknown as typeof fetch;
    const controller = new AbortController();
    const status: boolean[] = [];

    const loop = runSubscription(clientWith(store, fetchImpl), STATION_ADDR, {
      signal: controller.signal,
      store,
      onEvent: () => {},
      onStatus: reachable => status.push(reachable),
      sleep: async () => {},
    });
    await jest.advanceTimersByTimeAsync(70_000);
    controller.abort();
    await loop;

    expect(status).toEqual([false, false]);
  });
});

describe('a request refused for its time (ADR-0008 Clarification 2027-01-01)', () => {
  const NOW = 1_700_000_000;
  const CLOCK = {code: -32013, message: 'timestamp outside allowed clock skew', reason: 'station.clock_skew'};

  function client(store: MemStore, phone: number, fetchImpl: typeof fetch) {
    return new StationClient(makeWallet(MOBILE_TAG), STATION_ADDR, {
      store,
      fetchImpl,
      now: () => phone,
    });
  }
  const accepted = (at: number) =>
    (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({result: '{}', station_time: at})),
      )) as unknown as typeof fetch;
  const refused = (at: number, overrides: ReplyOverrides = {}) =>
    (async (_url: string, init: {body: Uint8Array}) =>
      new Response('timestamp outside allowed clock skew', {
        status: 401,
        headers: {
          'x-rrn-sealed-reply': bytesToHex(
            stationReply(init.body, () => ({error: CLOCK, station_time: at}), overrides),
          ),
        },
      })) as unknown as typeof fetch;
  const refusal = (store: MemStore, phone: number, fetchImpl: typeof fetch) =>
    client(store, phone, fetchImpl)
      .whoami()
      .then(
        () => {
          throw new Error('was accepted');
        },
        (e: StationClientError) => e,
      );

  test('says what both clocks say', async () => {
    const store = await pairedStore();
    const err = await refusal(store, NOW, refused(NOW + 7200));

    expect(err).toMatchObject({kind: 'unauthenticated', refusal: 'clock-skew'});
    expect(err.clock).toEqual({phoneTime: NOW, stationTime: NOW + 7200});
    expect(err.message).toContain(dayAndTime(NOW, (NOW + 7200) * 1000));
    expect(err.message).toContain(dayAndTime(NOW + 7200, (NOW + 7200) * 1000));
    expect(err.message).toContain('Check the date and time on this phone.');
  });

  test('a phone behind what the station said before is the slow one', async () => {
    const store = await pairedStore();
    await client(store, NOW, accepted(NOW)).whoami();
    const err = await refusal(store, NOW - 7200, refused(NOW + 60));

    expect(err.clock?.wrong).toBe('phone');
    expect(err.message).toContain('This phone’s clock is slow.');
  });

  test('a station behind what it said before is the one that looks wrong', async () => {
    const store = await pairedStore();
    await client(store, NOW, accepted(NOW)).whoami();
    const err = await refusal(store, NOW + 60, refused(NOW - 7200));

    expect(err.clock?.wrong).toBe('station');
    expect(err.message).toContain('Your station’s clock looks wrong.');
  });

  test('the time in a refusal is not kept', async () => {
    const store = await pairedStore();
    await refusal(store, NOW, refused(NOW + 86400));
    const err = await refusal(store, NOW, refused(NOW + 900));

    // Had the first been kept, this phone would be called slow.
    expect(err.clock?.wrong).toBeUndefined();
  });

  test('a station put right is believed again', async () => {
    const store = await pairedStore();
    await client(store, NOW + 86400, accepted(NOW + 86400)).whoami();
    await client(store, NOW, accepted(NOW)).whoami();
    const err = await refusal(store, NOW, refused(NOW + 900));

    expect(err.clock?.wrong).toBeUndefined();
  });

  test('is the same refusal when it arrives as an ordinary reply', async () => {
    const store = await pairedStore();
    const carried = (async (_url: string, init: {body: Uint8Array}) =>
      okResponse(
        stationReply(init.body, () => ({error: CLOCK, station_time: NOW + 7200})),
      )) as unknown as typeof fetch;
    const err = await refusal(store, NOW, carried);

    expect(err).toMatchObject({kind: 'unauthenticated', refusal: 'clock-skew', status: 401});
    expect(err.clock?.stationTime).toBe(NOW + 7200);
    expect((await refusal(store, NOW, refused(NOW + 900))).clock?.wrong).toBeUndefined();
  });

  test('another genuine reply in the refusal’s place leaves a write in doubt', async () => {
    const store = await pairedStore();
    const moved = (async (_url: string, init: {body: Uint8Array}) =>
      new Response('timestamp outside allowed clock skew', {
        status: 401,
        headers: {
          'x-rrn-sealed-reply': bytesToHex(
            stationReply(init.body, () => ({result: '{}', station_time: NOW})),
          ),
        },
      })) as unknown as typeof fetch;
    const err = await refusal(store, NOW, moved);

    // Not a refusal the station made, so a write is not called unsent.
    expect(err.kind).toBe('request-mismatch');
    expect(err.refusal).toBeUndefined();
    expect(err.clock).toBeUndefined();
  });

  test('both years are said when the clocks are in different ones', async () => {
    const store = await pairedStore();
    const err = await refusal(store, NOW, refused(NOW - 365 * 86400));

    expect(err.message).toContain(String(new Date(NOW * 1000).getFullYear()));
    expect(err.message).toContain(String(new Date((NOW - 365 * 86400) * 1000).getFullYear()));
  });

  test('a time no calendar holds is not shown', async () => {
    const store = await pairedStore();
    const err = await refusal(store, NOW, refused(9e15));

    expect(err.clock).toBeUndefined();
    expect(err.message).toContain('One of the two clocks is wrong');
  });

  test('a time that does not verify is not shown', async () => {
    const store = await pairedStore();
    const err = await refusal(store, NOW, refused(NOW + 7200, {signWrong: true}));

    expect(err).toMatchObject({refusal: 'clock-skew'});
    expect(err.clock).toBeUndefined();
    expect(err.message).toContain('One of the two clocks is wrong');
  });
});
