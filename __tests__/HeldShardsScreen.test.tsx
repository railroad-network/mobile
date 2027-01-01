/**
 * @format
 *
 * The holder-receive screen (T1.2.3). Drives the real `HeldShards` screen over
 * mocked seams — the camera scanner, the shard-payload parser, the held-shard
 * store, the wallet session, and the holder-key check — and asserts: a valid
 * shard QR addressed to this wallet is stored once the holder agrees; a
 * non-shard QR (a plain address), a corrupt shard, and a shard addressed to
 * another identity are rejected without storing; a different piece for an owner
 * already held changes nothing until the holder says; held shards are listed on
 * focus, with rows sealed elsewhere flagged; and
 * "Forget" removes one. `decodeShardQr`/`encodeShardQr` stay real (pure, no
 * native deps).
 *
 * Uses `react-test-renderer` directly (as the other screen tests do); the RN
 * testing libraries don't render cleanly against React 19 here.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {HeldShards as HeldShardsScreen} from '../src/screens/main/HeldShards';
import {encodeShardQr} from '../src/wallet/recoveryShard';
import type {HeldShard} from '../src/wallet/heldShards';

// --- Mocked seams -----------------------------------------------------------

// Capture the scanner's onScan so tests can drive a scan. `mock`-prefixed so the
// jest.mock factory may reference it.
let mockOnScan: ((value: string) => void) | undefined;
jest.mock('../src/components/QRScanner', () => {
  const ReactActual = require('react');
  const {View} = require('react-native');
  return {
    QRScanner: ({onScan}: {onScan: (value: string) => void}) => {
      mockOnScan = onScan;
      return ReactActual.createElement(View, {testID: 'qr-scanner'});
    },
  };
});

// Keep decode/encode real; override only the FFI-backed parse.
const mockParseShardPayload = jest.fn();
jest.mock('../src/wallet/recoveryShard', () => ({
  ...jest.requireActual('../src/wallet/recoveryShard'),
  parseShardPayload: (...args: unknown[]) => mockParseShardPayload(...args),
}));

const mockLoadHeldShards = jest.fn();
const mockSaveHeldShard = jest.fn();
const mockDeleteHeldShard = jest.fn();
const mockShardIsForKey = jest.fn();
jest.mock('../src/wallet/heldShards', () => ({
  ...jest.requireActual('../src/wallet/heldShards'),
  loadHeldShards: () => mockLoadHeldShards(),
  saveHeldShard: (...args: unknown[]) => mockSaveHeldShard(...args),
  deleteHeldShard: (...args: unknown[]) => mockDeleteHeldShard(...args),
  shardIsForKey: (...args: unknown[]) => mockShardIsForKey(...args),
}));

const mockLoadVouchNicknames = jest.fn();
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: () => mockLoadVouchNicknames(),
}));

// The unlocked wallet whose key every scanned shard is checked against.
const OWN_KEY = Uint8Array.from([7, 7, 7]);
const mockSession: {wallet: unknown} = {wallet: null};
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => mockSession,
}));

// Run focus effects immediately, like a screen coming into focus.
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactActual = require('react');
    ReactActual.useEffect(cb, [cb]);
  },
}));

// --- Harness ----------------------------------------------------------------

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn(), goBack: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderScreen(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <HeldShardsScreen navigation={navigation} route={{} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await flush();
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}

const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text),
  ).length > 0;

const button = (r: Renderer, name: string): Instance =>
  r.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );

async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}

async function scan(value: string): Promise<void> {
  await act(async () => {
    mockOnScan?.(value);
  });
  await flush();
}

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const SEALED = Uint8Array.from([1, 2, 3, 4]);
const info = {
  originalAddress: 'rrn1friend',
  holderAddress: 'rrn1me',
  threshold: 3,
  total: 5,
};

function heldShard(originalAddress: string): HeldShard {
  return {
    originalAddress,
    holderAddress: 'rrn1me',
    threshold: 3,
    total: 5,
    payload: 'AQIDBA==',
    receivedAt: 1_700_000_000,
  };
}

const textNodes = (r: Renderer, text: string): Instance[] =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n) === text,
  );

/** One copy of the address can be selected, and none of it is cut off. */
function expectWholeAddress(r: Renderer, address: string): void {
  const whole = textNodes(r, address).filter(n => n.props.selectable === true);
  expect(whole).toHaveLength(1);
  expect(whole[0].props.numberOfLines).toBeUndefined();
  expect(whole[0].props.ellipsizeMode).toBeUndefined();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOnScan = undefined;
  mockLoadHeldShards.mockResolvedValue({});
  mockSaveHeldShard.mockResolvedValue('saved');
  mockDeleteHeldShard.mockResolvedValue(undefined);
  mockParseShardPayload.mockReturnValue(info);
  mockLoadVouchNicknames.mockResolvedValue({});
  mockShardIsForKey.mockImplementation(
    (holderAddress: string, key: Uint8Array) =>
      holderAddress === 'rrn1me' && key === OWN_KEY,
  );
  mockSession.wallet = {publicKey: () => ({toBytes: () => OWN_KEY})};
});

// --- Receiving --------------------------------------------------------------

async function scanAndKeep(r: Renderer): Promise<void> {
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));
  await press(button(r, 'Keep this piece'));
  await flush();
}

test.each([
  ['a nickname', {rrn1friend: 'Sam'}, 'Keep a piece for \u2068Sam\u2069?'],
  ['no nickname', {}, 'Keep a piece for this person?'],
  ['a name that draws nothing', {rrn1friend: '\u3164'}, 'Keep a piece for this person?'],
])(
  'a first piece asks whose it is before saving (%s)',
  async (_case, nicknames, question) => {
    mockLoadVouchNicknames.mockResolvedValue(nicknames);
    const r = await renderScreen();
    await press(button(r, 'Scan a shard'));
    await scan(encodeShardQr(SEALED));

    expect(hasText(r, question)).toBe(true);
    expectWholeAddress(r, 'rrn1friend');
    expect(hasText(r, '3-of-5 recovery')).toBe(true);
    expect(hasText(r, 'Anyone can make a code that claims to be theirs')).toBe(true);
    expect(mockSaveHeldShard).not.toHaveBeenCalled();
  },
);

test('declining a first piece saves nothing', async () => {
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));
  await press(button(r, 'Don’t keep it'));

  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, 'Nothing was saved.')).toBe(true);
  expect(hasText(r, 'Keep a piece for')).toBe(false);
});

test('a valid shard QR is stored once the holder agrees', async () => {
  const r = await renderScreen();
  await scanAndKeep(r);

  expect(mockSaveHeldShard).toHaveBeenCalledTimes(1);
  expect(mockSaveHeldShard).toHaveBeenCalledWith(
    expect.objectContaining({
      originalAddress: 'rrn1friend',
      holderAddress: 'rrn1me',
      threshold: 3,
      total: 5,
      payload: 'AQIDBA==', // base64 of SEALED
      receivedAt: expect.any(Number),
    }),
    undefined,
    {replace: false},
  );
  expect(mockShardIsForKey).toHaveBeenCalledWith('rrn1me', OWN_KEY);
});

test('the saved notice names the owner', async () => {
  mockLoadVouchNicknames.mockResolvedValue({rrn1friend: 'Sam'});
  const r = await renderScreen();
  await scanAndKeep(r);

  expect(hasText(r, 'Piece saved for \u2068Sam\u2069')).toBe(true);
  expect(hasText(r, 'recovery piece for rrn1friend.')).toBe(true);
  expect(hasText(r, 'any 3 of their 5 holders')).toBe(true);
});

test('a saved name that draws as nothing leaves the owner named by address', async () => {
  mockLoadVouchNicknames.mockResolvedValue({rrn1friend: '\u3164'});
  const r = await renderScreen();
  await scanAndKeep(r);

  expect(hasText(r, 'Piece saved for rrn1friend')).toBe(true);
});

test('a shard addressed to another identity is refused', async () => {
  mockParseShardPayload.mockReturnValue({...info, holderAddress: 'rrn1someoneelse'});
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));

  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, "This piece isn't addressed to you")).toBe(true);
  expect(hasText(r, 'Nothing was saved.')).toBe(true);
});

test('with no unlocked wallet the scan is refused', async () => {
  mockSession.wallet = null;
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));

  expect(mockShardIsForKey).not.toHaveBeenCalled();
  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, 'Nothing was saved.')).toBe(true);
});

test('re-scanning the piece already held says so', async () => {
  mockLoadHeldShards.mockResolvedValue({rrn1friend: heldShard('rrn1friend')});
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));

  expect(hasText(r, 'You already hold this piece')).toBe(true);
  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, 'Piece saved')).toBe(false);
});

describe('a different piece for someone already held', () => {
  // A long, realistic-length address: the confirm step must show it whole.
  const OWNER = 'rrn1w7kqyvxunn5hptvgjfl825f2etac90hmt4vgg2aplfa2pftdp5yss3h85r';
  const held: HeldShard = {
    ...heldShard(OWNER),
    payload: 'BQYHCA==',
    receivedAt: 1_700_000_000,
  };

  async function scanConflicting(mine: HeldShard = held): Promise<Renderer> {
    mockParseShardPayload.mockReturnValue({
      ...info,
      originalAddress: OWNER,
      threshold: 2,
      total: 4,
    });
    mockLoadHeldShards.mockResolvedValue({[OWNER]: mine});
    mockLoadVouchNicknames.mockResolvedValue({[OWNER]: 'Sam'});
    const r = await renderScreen();
    await press(button(r, 'Scan a shard'));
    await scan(encodeShardQr(SEALED));
    return r;
  }

  test('shows the full owner address and both pieces, and saves nothing', async () => {
    const r = await scanConflicting();

    expectWholeAddress(r, OWNER);
    expect(hasText(r, 'Two different pieces for \u2068Sam\u2069')).toBe(true);
    expect(hasText(r, '3-of-5 recovery')).toBe(true);
    expect(hasText(r, 'Just scanned: 2-of-4')).toBe(true);
    expect(mockSaveHeldShard).not.toHaveBeenCalled();
  });

  test('says how to find out which is theirs, without calling the new one suspect', async () => {
    const r = await scanConflicting();

    expect(hasText(r, 'this phone can’t tell which one to trust')).toBe(true);
    expect(hasText(r, 'Ask them')).toBe(true);
    expect(hasText(r, 'whether they gave you the piece you just scanned')).toBe(true);
    expect(hasText(r, 'if this one is fake')).toBe(false);
  });

  test.each([
    ['says so when', 'rrn1oldme', true],
    ['says nothing of it when', 'rrn1me', false],
  ])(
    '%s the held piece is sealed to %s',
    async (_says, holderAddress, shown) => {
      const r = await scanConflicting({...held, holderAddress});

      expect(
        hasText(r, 'The one you hold is sealed to a different identity'),
      ).toBe(shown);
    },
  );

  test('“Keep my current piece” writes nothing', async () => {
    const r = await scanConflicting();
    await press(button(r, 'Keep my current piece'));

    expect(mockSaveHeldShard).not.toHaveBeenCalled();
    expect(hasText(r, 'Two different pieces')).toBe(false);
    expect(hasText(r, 'Kept your current piece')).toBe(true);
  });

  test('“Use the new piece” saves with replace:true and names the owner', async () => {
    const r = await scanConflicting();
    await press(button(r, 'Use the new piece'));
    await flush();

    expect(mockSaveHeldShard).toHaveBeenCalledTimes(1);
    const [shard, , opts] = mockSaveHeldShard.mock.calls[0];
    expect(shard).toEqual(expect.objectContaining({originalAddress: OWNER, total: 4}));
    expect(opts).toEqual({replace: true});
    expect(hasText(r, 'Piece saved for \u2068Sam\u2069')).toBe(true);
  });
});

test('a plain address QR is rejected without storing', async () => {
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan('rrn1someplainaddress');

  expect(mockParseShardPayload).not.toHaveBeenCalled();
  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, "isn't a recovery shard")).toBe(true);
});

test('a shard whose payload will not parse is rejected without storing', async () => {
  mockParseShardPayload.mockImplementation(() => {
    throw new Error('corrupt');
  });
  const r = await renderScreen();
  await press(button(r, 'Scan a shard'));
  await scan(encodeShardQr(SEALED));

  expect(mockSaveHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, "Couldn't read that shard")).toBe(true);
});

// --- Listing / forgetting ---------------------------------------------------

test('lists the shards held on this device', async () => {
  mockLoadHeldShards.mockResolvedValue({
    rrn1friend: heldShard('rrn1friend'),
  });
  const r = await renderScreen();

  expect(hasText(r, 'Holding 1 shard')).toBe(true);
  expect(hasText(r, 'rrn1friend')).toBe(true);
  expect(hasText(r, '3-of-5 recovery')).toBe(true);
});

test('a row sealed to another identity is flagged', async () => {
  mockLoadHeldShards.mockResolvedValue({
    rrn1friend: heldShard('rrn1friend'),
    rrn1other: {...heldShard('rrn1other'), holderAddress: 'rrn1oldme'},
  });
  const r = await renderScreen();

  const flags = r.root.findAll(
    n =>
      (n.type as unknown as string) === 'Text' &&
      textOf(n) === 'Sealed to a different identity — this device can’t use it.',
  );
  expect(flags).toHaveLength(1);
  // Never auto-deleted.
  expect(mockDeleteHeldShard).not.toHaveBeenCalled();
});

test('shows the empty state when holding nothing', async () => {
  const r = await renderScreen();
  expect(hasText(r, 'not holding anything yet')).toBe(true);
});

test('“Forget” asks first, and says what it means for the friend', async () => {
  mockLoadHeldShards.mockResolvedValue({
    rrn1friend: heldShard('rrn1friend'),
  });
  const r = await renderScreen();
  await press(button(r, 'Forget shard for rrn1friend'));

  expect(mockDeleteHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, 'Forget the piece for rrn1friend')).toBe(true);
  expect(hasText(r, 'need 3 of their 5 pieces')).toBe(true);

  await press(button(r, 'Forget this piece'));
  expect(mockDeleteHeldShard).toHaveBeenCalledWith('rrn1friend');
});

test('a piece that could not be forgotten says so', async () => {
  mockLoadHeldShards.mockResolvedValue({
    rrn1friend: heldShard('rrn1friend'),
  });
  mockDeleteHeldShard.mockRejectedValue(new Error('secure store'));
  const r = await renderScreen();
  await press(button(r, 'Forget shard for rrn1friend'));
  await press(button(r, 'Forget this piece'));

  expect(hasText(r, 'Couldn’t forget that piece')).toBe(true);

  mockDeleteHeldShard.mockResolvedValue(undefined);
  await press(button(r, 'Forget shard for rrn1friend'));
  await press(button(r, 'Forget this piece'));

  expect(hasText(r, 'Couldn’t forget that piece')).toBe(false);
});

test('“Keep it” leaves the held shard', async () => {
  mockLoadHeldShards.mockResolvedValue({
    rrn1friend: heldShard('rrn1friend'),
  });
  const r = await renderScreen();
  await press(button(r, 'Forget shard for rrn1friend'));
  await press(button(r, 'Keep it'));

  expect(mockDeleteHeldShard).not.toHaveBeenCalled();
  expect(hasText(r, 'Forget the piece for')).toBe(false);
});
