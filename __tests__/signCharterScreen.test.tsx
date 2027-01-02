/**
 * @format
 *
 * Sign the founding charter (founding-charter). The tests pin the states a
 * founder's phone must tell apart: the charter body on offer, the one action
 * (sign) when this phone is an unsigned founder, the waiting state once it has
 * signed, the ratified state once the threshold is met, and the read-only state
 * for a non-founder or a station with no ceremony under way.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {SignCharter} from '../src/screens/main/SignCharter';
import type {StationPendingCharter} from '../src/network/StationClient';
import {asWriteError} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';
import {appFailure} from '../src/errors/failure';
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import {deadlineLabel} from '../src/ledger';

const unreachable = () => asWriteError(new StationClientError('unreachable', 'ECONNREFUSED'));

const charterChanged = () => ({ok: false as const, failure: appFailure('not-sent', 'charter-changed')});

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

registerRrnCryptoFfi({
  Hash: {of: (data: Uint8Array) => ({toHex: () => `hash-of-${bytesToHex(data)}`})},
} as unknown as RrnCryptoFfi);

type Query<T> = {data?: T; isLoading: boolean; isError: boolean; refetch: () => void};
let mockIdentity: {data?: {address?: string}} = {data: {address: 'rrn1self'}};
let mockPending: Query<StationPendingCharter> = {
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
};
const mockSign = jest.fn();

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => mockIdentity,
  usePendingCharter: () => mockPending,
  useSignFoundingCharter: () => mockSign,
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;
let current: Renderer | undefined;

function pending(overrides: Partial<StationPendingCharter> = {}): StationPendingCharter {
  return {
    exists: true,
    published: false,
    charter_hash: 'ab'.repeat(32),
    community_id: 'northern-forest',
    founding_principles: ['Mutual aid'],
    rights_floor: ['Right to leave'],
    founders: ['rrn1self', 'rrn1b', 'rrn1c'],
    signed_founders: ['rrn1b'],
    threshold: 3,
    created_at: Math.floor(Date.now() / 1000) - 600,
    version: 1,
    body_hex: 'cd'.repeat(8),
    ...overrides,
  };
}

const screen = () => (
  <SafeAreaProvider initialMetrics={metrics}>
    <ThemeProvider>
      <SignCharter
        navigation={{goBack: jest.fn(), navigate: jest.fn()} as any}
        route={{} as any}
      />
    </ThemeProvider>
  </SafeAreaProvider>
);

async function renderScreen(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(screen());
  });
  current = r;
  return r;
}

async function pollReturns(r: Renderer, data: StationPendingCharter): Promise<void> {
  mockPending = {...mockPending, data};
  await act(async () => {
    r.update(screen());
  });
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;
const findButton = (r: Renderer, label: string): Instance | undefined =>
  r.root.findAll(n => {
    const role = (n.props as {accessibilityRole?: string}).accessibilityRole;
    return role === 'button' && textOf(n).includes(label);
  })[0];
const isDisabled = (button: Instance): boolean =>
  (button.props as {accessibilityState?: {disabled?: boolean}}).accessibilityState?.disabled ===
  true;

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  mockIdentity = {data: {address: 'rrn1self'}};
  mockPending = {isLoading: false, isError: false, refetch: jest.fn(), data: pending()};
  mockSign.mockReset();
});

test('shows the charter body being ratified and the signing progress', async () => {
  const r = await renderScreen();
  expect(hasText(r, 'northern-forest')).toBe(true);
  expect(hasText(r, 'Mutual aid')).toBe(true);
  expect(hasText(r, 'Right to leave')).toBe(true);
  expect(hasText(r, '1 of 3 needed')).toBe(true);
});

test('offers the sign action to an unsigned founder', async () => {
  const r = await renderScreen();
  expect(hasText(r, 'Your signature is needed')).toBe(true);
  expect(findButton(r, 'Sign the founding charter')).toBeDefined();
});

test('signing calls through and then shows the waiting state', async () => {
  mockSign.mockResolvedValue({ok: true, pending: pending({signed_founders: ['rrn1self', 'rrn1b']})});
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(hasText(r, 'Your signature is in')).toBe(true);
});

test('surfaces a signing failure', async () => {
  mockSign.mockResolvedValue(unreachable());
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  expect(hasText(r, 'That didn’t go through')).toBe(true);
});

test('a founder who already signed sees the waiting state, no button', async () => {
  mockPending.data = pending({signed_founders: ['rrn1self', 'rrn1b']});
  const r = await renderScreen();
  expect(hasText(r, 'Your signature is in')).toBe(true);
  expect(findButton(r, 'Sign the founding charter')).toBeUndefined();
});

test('a published charter shows the ratified state', async () => {
  mockPending.data = pending({published: true, signed_founders: ['rrn1self', 'rrn1b', 'rrn1c']});
  const r = await renderScreen();
  expect(hasText(r, 'Charter ratified')).toBe(true);
  expect(findButton(r, 'Sign the founding charter')).toBeUndefined();
});

test('a non-founder sees a read-only explanation', async () => {
  mockPending.data = pending({founders: ['rrn1b', 'rrn1c', 'rrn1d'], signed_founders: []});
  const r = await renderScreen();
  expect(hasText(r, 'You’re not a founder of this charter')).toBe(true);
  expect(findButton(r, 'Sign the founding charter')).toBeUndefined();
});

test('no ceremony under way explains where it starts', async () => {
  mockPending.data = pending({exists: false});
  const r = await renderScreen();
  expect(hasText(r, 'No founding ceremony yet')).toBe(true);
});

test('a body that changes while reading is not signed', async () => {
  mockSign.mockResolvedValue({ok: true, pending: pending()});
  const r = await renderScreen();
  await pollReturns(
    r,
    pending({founding_principles: ['Obey the coordinator'], body_hex: 'ef'.repeat(8)}),
  );

  expect(hasText(r, 'The charter changed while you were reading it')).toBe(true);
  expect(hasText(r, 'Mutual aid')).toBe(true);
  expect(hasText(r, 'Obey the coordinator')).toBe(false);
  const sign = findButton(r, 'Sign the founding charter')!;
  expect(isDisabled(sign)).toBe(true);
  await act(async () => {
    sign.props.onPress?.();
  });
  expect(mockSign).not.toHaveBeenCalled();
});

test('reading the new version shows it and signs that one', async () => {
  mockSign.mockResolvedValue({ok: true, pending: pending()});
  const r = await renderScreen();
  const changed = pending({founding_principles: ['Obey the coordinator'], body_hex: 'ef'.repeat(8)});
  await pollReturns(r, changed);

  await act(async () => {
    findButton(r, 'Read the new version')!.props.onPress();
  });
  expect(hasText(r, 'The charter changed while you were reading it')).toBe(false);
  expect(hasText(r, 'Obey the coordinator')).toBe(true);
  const sign = findButton(r, 'Sign the founding charter')!;
  expect(isDisabled(sign)).toBe(false);
  await act(async () => {
    sign.props.onPress();
  });
  expect(mockSign).toHaveBeenCalledWith(changed);
});

test('a no-ceremony read between two bodies still shows the change', async () => {
  const r = await renderScreen();
  await pollReturns(r, pending({exists: false}));
  expect(hasText(r, 'No founding ceremony yet')).toBe(true);
  await pollReturns(
    r,
    pending({founding_principles: ['Obey the coordinator'], body_hex: 'ef'.repeat(8)}),
  );

  expect(hasText(r, 'The charter changed while you were reading it')).toBe(true);
  expect(hasText(r, 'Mutual aid')).toBe(true);
  expect(hasText(r, 'Obey the coordinator')).toBe(false);
  expect(isDisabled(findButton(r, 'Sign the founding charter')!)).toBe(true);
});

test('the new version cannot be read while a signature is in flight', async () => {
  let finishSign!: (result: unknown) => void;
  mockSign.mockReturnValue(new Promise(resolve => (finishSign = resolve)));
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  await pollReturns(
    r,
    pending({founding_principles: ['Obey the coordinator'], body_hex: 'ef'.repeat(8)}),
  );

  const reread = findButton(r, 'Read the new version')!;
  expect(isDisabled(reread)).toBe(true);
  await act(async () => {
    reread.props.onPress?.();
  });
  await act(async () => {
    finishSign({ok: true, pending: pending()});
  });
  expect(hasText(r, 'Your signature is in')).toBe(true);
  expect(hasText(r, 'Mutual aid')).toBe(true);
  expect(hasText(r, 'Obey the coordinator')).toBe(false);
});

test('signing passes the displayed snapshot to the signer', async () => {
  mockSign.mockResolvedValue({ok: true, pending: pending()});
  const shown = pending();
  mockPending.data = shown;
  const r = await renderScreen();
  await pollReturns(r, pending({signed_founders: ['rrn1b', 'rrn1c']}));
  expect(hasText(r, '2 of 3 needed')).toBe(true);

  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  expect(mockSign).toHaveBeenCalledWith(shown);
});

test('a station-side body change refuses the signature and says why', async () => {
  mockSign.mockResolvedValue(charterChanged());
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  expect(hasText(r, 'read the new version before signing')).toBe(true);
  expect(hasText(r, 'Your signature is in')).toBe(false);
});

test('founders are shown in full', async () => {
  const self = `rrn1${'q'.repeat(54)}self`;
  const other = `rrn1${'p'.repeat(54)}othr`;
  mockIdentity = {data: {address: self}};
  mockPending.data = pending({founders: [self, other], signed_founders: [other], threshold: 2});
  const r = await renderScreen();

  const founderText = (address: string) =>
    r.root.findAll(
      n => (n.type as unknown as string) === 'Text' && textOf(n).startsWith(address),
    )[0];
  expect(textOf(founderText(self))).toBe(`${self} (you)`);
  expect(textOf(founderText(other))).toBe(other);
  expect((founderText(other).props as {selectable?: boolean}).selectable).toBe(true);
});

test('shows when the charter was written and the hash of what is signed', async () => {
  const shown = pending();
  mockPending.data = shown;
  const r = await renderScreen();
  expect(hasText(r, `Written ${deadlineLabel(shown.created_at)}`)).toBe(true);
  expect(hasText(r, `hash-of-${shown.body_hex}`)).toBe(true);
});

test('a signature is not said to be in for a replacement the founder has not signed', async () => {
  mockSign.mockResolvedValue({ok: true, pending: pending()});
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  expect(hasText(r, 'Your signature is in')).toBe(true);

  await pollReturns(r, pending({body_hex: 'ef'.repeat(8), signed_founders: []}));
  await act(async () => {
    findButton(r, 'Read the new version')!.props.onPress();
  });

  expect(hasText(r, 'Your signature is in')).toBe(false);
  expect(isDisabled(findButton(r, 'Sign the founding charter')!)).toBe(false);
});

test('a body the phone cannot read is said so, and not offered for signing', async () => {
  mockPending.data = pending({body_hex: 'abc'});
  const r = await renderScreen();
  expect(hasText(r, 'This phone can’t read the charter your station sent')).toBe(true);
  expect(isDisabled(findButton(r, 'Sign the founding charter')!)).toBe(true);
});

test.each([
  ['has since been ratified', {published: true}, 'Charter ratified'],
  ['this founder has signed', {signed_founders: ['rrn1self']}, 'Your signature is in'],
])('a replacement that %s says nothing about the charter on screen', async (_, over, said) => {
  const r = await renderScreen();
  await pollReturns(r, pending({body_hex: 'ef'.repeat(8), ...over}));
  expect(hasText(r, 'The charter changed while you were reading it')).toBe(true);
  expect(hasText(r, said)).toBe(false);
  expect(hasText(r, 'Ratified')).toBe(false);
});

test('a replacement leaves the count and rows as last read for the charter on screen', async () => {
  const r = await renderScreen();
  await pollReturns(r, pending({signed_founders: ['rrn1b', 'rrn1self']}));
  await pollReturns(r, pending({body_hex: 'ef'.repeat(8), signed_founders: []}));

  expect(hasText(r, '2 of 3 needed')).toBe(true);
  expect(hasText(r, 'Your signature is in')).toBe(true);
  expect(hasText(r, 'Your signature is needed')).toBe(false);
});

test('a signature accepted as a replacement arrives is counted on the charter on screen', async () => {
  let finishSign!: (result: unknown) => void;
  mockSign.mockReturnValue(new Promise(resolve => (finishSign = resolve)));
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });
  await pollReturns(r, pending({body_hex: 'ef'.repeat(8), signed_founders: []}));
  await act(async () => {
    finishSign({ok: true, pending: pending()});
  });

  expect(hasText(r, 'Your signature is in')).toBe(true);
  expect(hasText(r, '2 of 3 needed')).toBe(true);
});

test('the signature that completes the charter is not followed by waiting for others', async () => {
  mockPending.data = pending({signed_founders: ['rrn1b', 'rrn1c']});
  mockSign.mockResolvedValue({ok: true, pending: pending()});
  const r = await renderScreen();
  await act(async () => {
    findButton(r, 'Sign the founding charter')!.props.onPress();
  });

  expect(hasText(r, 'Charter ratified')).toBe(true);
  expect(hasText(r, 'Waiting for the other founders')).toBe(false);
});
