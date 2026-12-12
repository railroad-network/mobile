/**
 * @format
 */
import {SecureStoreKeys} from '../src/crypto/constants';
import type {SecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {clearNonce, nextNonce} from '../src/network/stationNonce';

const ZERO = () => 0;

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

describe('stationNonce', () => {
  test('the nonce never restarts below the clock floor', async () => {
    const clock = () => 1_800_000_000_000;

    expect(await nextNonce('rrn1a', new MemStore(), clock)).toBe(1_800_000_000_000);

    const restored = new MemStore();
    await restored.save(SecureStoreKeys.STATION_NONCES, utf8ToBytes(JSON.stringify({rrn1a: 5})));
    expect(await nextNonce('rrn1a', restored, clock)).toBe(1_800_000_000_000);

    const ahead = new MemStore();
    await ahead.save(
      SecureStoreKeys.STATION_NONCES,
      utf8ToBytes(JSON.stringify({rrn1a: 1_900_000_000_000})),
    );
    expect(await nextNonce('rrn1a', ahead, clock)).toBe(1_900_000_000_001);
  });

  test('a clock that steps backwards never lowers the nonce', async () => {
    const store = new MemStore();
    const first = await nextNonce('rrn1a', store, () => 1_800_000_000_000);
    expect(await nextNonce('rrn1a', store, () => 1_700_000_000_000)).toBe(first + 1);
  });

  test('starts at 1 and strictly increases per station', async () => {
    const store = new MemStore();
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(1);
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(2);
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(3);
  });

  test('counters are independent per station', async () => {
    const store = new MemStore();
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(1);
    expect(await nextNonce('rrn1b', store, ZERO)).toBe(1);
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(2);
    expect(await nextNonce('rrn1b', store, ZERO)).toBe(2);
  });

  test('survives a restart (persisted): a fresh reader continues the count', async () => {
    const store = new MemStore();
    await nextNonce('rrn1a', store, ZERO);
    await nextNonce('rrn1a', store, ZERO);
    // A brand-new call sharing the same backing store must not reuse 1 or 2.
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(3);
  });

  test('clearing resets the window for a re-pair', async () => {
    const store = new MemStore();
    await nextNonce('rrn1a', store, ZERO);
    await nextNonce('rrn1a', store, ZERO);
    await clearNonce('rrn1a', store);
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(1);
  });

  test('overlapping reservations never hand out the same value', async () => {
    // A store whose reads and writes genuinely yield, so two unserialized
    // read-modify-writes would interleave and both burn the same nonce — the
    // real "stale or replayed nonce" race. The lock must keep them distinct.
    const yielding = new (class extends MemStore {
      async load(key: string): Promise<Uint8Array | null> {
        await new Promise(r => setTimeout(r, 0));
        return super.load(key);
      }
      async save(key: string, value: Uint8Array): Promise<void> {
        await new Promise(r => setTimeout(r, 0));
        return super.save(key, value);
      }
    })();
    const results = await Promise.all(
      Array.from({length: 25}, () => nextNonce('rrn1a', yielding, ZERO)),
    );
    expect([...results].sort((a, b) => a - b)).toEqual(
      Array.from({length: 25}, (_, i) => i + 1),
    );
  });

  test('a corrupt stored blob does not wedge sending', async () => {
    const store = new MemStore();
    await store.save('rrn.station.nonces', Uint8Array.from([0x7b, 0x00, 0x7d])); // not valid JSON
    // Falls back to an empty map and starts fresh rather than throwing.
    expect(await nextNonce('rrn1a', store, ZERO)).toBe(1);
  });
});
