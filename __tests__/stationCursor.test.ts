/**
 * @format
 *
 * Per-station subscribe cursor persistence (T1.3.5). The station is
 * delivery-stateless; the phone holds the bookmark. These check read, advance and
 * clear, when a reply may move the bookmark back, and that a stale reply may not.
 */
import {SecureStoreKeys} from '../src/crypto/constants';
import type {SecureStore} from '../src/crypto/SecureStore';
import {utf8ToBytes} from '../src/crypto/utf8';
import {clearCursor, getCursor, setCursor} from '../src/network/stationCursor';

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

const A = 'rrn1alice';
const B = 'rrn1bob';

const fromZero = (to: number) => ({sent: 0, answered: to});

describe('stationCursor', () => {
  test('an unknown station reads 0', async () => {
    const store = new MemStore();
    expect(await getCursor(A, store)).toBe(0);
  });

  test('set then get round-trips', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(12), store);
    expect(await getCursor(A, store)).toBe(12);
  });

  test('a late reply does not rewind', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(12), store);
    await setCursor(A, {sent: 3, answered: 5}, store);
    expect(await getCursor(A, store)).toBe(12);
    await setCursor(A, {sent: 12, answered: 20}, store);
    expect(await getCursor(A, store)).toBe(20);
  });

  test('a reply below the cursor it was sent rewinds to it', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(500), store);
    await setCursor(A, {sent: 500, answered: 4}, store);
    expect(await getCursor(A, store)).toBe(4);
  });

  test('a reply below its request is dropped once the cursor has moved', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(510), store);
    await setCursor(A, {sent: 500, answered: 4}, store);
    expect(await getCursor(A, store)).toBe(510);
  });

  test.each([
    [4, 5],
    [5, 4],
  ])('two replies to the same request, %i then %i, rewind once', async (first, second) => {
    const store = new MemStore();
    await setCursor(A, fromZero(500), store);
    await Promise.all([
      setCursor(A, {sent: 500, answered: first}, store),
      setCursor(A, {sent: 500, answered: second}, store),
    ]);
    expect(await getCursor(A, store)).toBe(first);
  });

  test('writes that overlap do not drop one another', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(7), store);
    await Promise.all([
      setCursor(B, fromZero(9), store),
      clearCursor(A, store),
      setCursor('rrn1carol', fromZero(2), store),
    ]);
    expect(await getCursor(A, store)).toBe(0);
    expect(await getCursor(B, store)).toBe(9);
    expect(await getCursor('rrn1carol', store)).toBe(2);
  });

  test('stations keep independent cursors', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(3), store);
    await setCursor(B, fromZero(9), store);
    expect(await getCursor(A, store)).toBe(3);
    expect(await getCursor(B, store)).toBe(9);
  });

  test('clear forgets a station', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(4), store);
    await clearCursor(A, store);
    expect(await getCursor(A, store)).toBe(0);
  });

  test('a corrupt record reads 0 rather than throwing', async () => {
    const store = new MemStore();
    await store.save(SecureStoreKeys.STATION_CURSORS, utf8ToBytes('not json'));
    expect(await getCursor(A, store)).toBe(0);
  });

  test('a negative or non-integer value is ignored', async () => {
    const store = new MemStore();
    await setCursor(A, fromZero(-1), store);
    await setCursor(A, fromZero(1.5), store);
    expect(await getCursor(A, store)).toBe(0);
  });
});
