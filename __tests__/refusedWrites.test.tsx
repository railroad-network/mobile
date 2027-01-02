/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {recordError} from '../src/diagnostics/crashLog';
import {clearAttempts} from '../src/ledger/attempts';
import {StationClientError} from '../src/network/StationClient';
import {Send} from '../src/screens/main/Send';
import {SignCharter} from '../src/screens/main/SignCharter';
import {Vouch} from '../src/screens/main/Vouch';
import {ThemeProvider} from '../src/theme';

const mockClient = {
  stationAddress: 'rrn1station',
  nextNonce: jest.fn(async () => ({nonce: 1})),
  submitSignedRecord: jest.fn(),
  signedRecord: jest.fn(),
  whoami: jest.fn(async () => ({community: 'northern-forest'})),
  submitVouch: jest.fn(),
  pendingCharter: jest.fn(),
  submitCharterSignature: jest.fn(),
};

registerRrnCryptoFfi({
  Hash: {of: () => ({toHex: () => 'the charter hash'})},
} as unknown as RrnCryptoFfi);

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));

jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));

jest.mock('../src/crypto/address', () => ({isValidAddress: () => true}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('@react-navigation/native', () => ({useFocusEffect: () => {}}));

jest.mock('../src/wallet/proposal', () => ({
  createSendProposal: async () => ({
    id: 'tx-1',
    payloadBytes: new Uint8Array(),
    signature: new Uint8Array(),
    nonce: 1,
    proposedAt: 0,
    expiresAt: 4_000_000_000,
  }),
}));
jest.mock('../src/wallet/vouch', () => ({
  createSignedVouch: async () => ({
    vouchId: 'v',
    payloadBytes: new Uint8Array(),
    signature: new Uint8Array(),
  }),
}));
jest.mock('../src/wallet/governance', () => ({
  ...jest.requireActual('../src/wallet/governance'),
  createSignedCharterSignature: async () => ({signature: new Uint8Array()}),
}));

const mockCharter = {
  exists: true,
  published: false,
  charter_hash: 'ab'.repeat(32),
  community_id: 'northern-forest',
  founding_principles: ['Mutual aid'],
  rights_floor: ['Right to leave'],
  founders: ['rrn1self', 'rrn1b'],
  signed_founders: [],
  threshold: 2,
  created_at: 0,
  version: 1,
  body_hex: 'cd',
};

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => ({data: {address: 'rrn1self'}}),
  useBalance: () => ({data: {centi: 100}}),
  useConnectivity: () => ({level: 'mesh', isOffline: false}),
  useVouchCounts: () => ({isError: false}),
  usePendingCharter: () => ({
    data: mockCharter,
    isLoading: false,
    isError: false,
  }),
}));

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

let current: Renderer | undefined;

async function render(Screen: React.ComponentType<any>): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <QueryClientProvider client={new QueryClient()}>
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>
            <Screen
              navigation={{navigate: jest.fn(), goBack: jest.fn()}}
              route={{}}
            />
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  current = r;
  return r;
}

const textOf = (node: Instance): string =>
  node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');

const screenText = (r: Renderer): string =>
  r.root
    .findAll(n => (n.type as unknown as string) === 'Text')
    .map(textOf)
    .join('\n');

async function press(r: Renderer, name: string): Promise<void> {
  const button = r.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );
  await act(async () => {
    button.props.onPress?.();
  });
}

async function type(r: Renderer, label: string, text: string): Promise<void> {
  const field = r.root.find(
    n =>
      n.props.accessibilityLabel === label &&
      typeof n.props.onChangeText === 'function',
  );
  await act(async () => {
    field.props.onChangeText(text);
  });
}

const answered = (code: number, message: string, more: object = {}) =>
  Object.assign(
    new StationClientError('method-error', message, code),
    {writeAttempted: true},
    more,
  );

async function pay(): Promise<Renderer> {
  const r = await render(Send);
  await type(r, 'Pay to', 'rrn1receiver');
  await press(r, 'Continue');
  await type(r, 'Amount', '3.50');
  await press(r, 'Review payment');
  await press(r, 'Sign & propose');
  return r;
}

async function vouch(): Promise<Renderer> {
  const r = await render(Vouch);
  await type(
    r,
    'Vouch for',
    'rrn1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sxzsn8s',
  );
  await press(r, 'Continue');
  await press(r, 'Review');
  await press(r, 'Sign & vouch');
  return r;
}

beforeEach(() => {
  clearAttempts();
  mockClient.submitSignedRecord.mockReset();
  mockClient.signedRecord.mockReset();
  mockClient.submitVouch.mockReset();
  mockClient.submitCharterSignature.mockReset();
  mockClient.pendingCharter.mockResolvedValue(mockCharter);
});

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
});

test('a payment past the debt floor is explained in Commons', async () => {
  mockClient.submitSignedRecord.mockRejectedValue(
    answered(
      -32602,
      'debt floor exceeded: this debit would take the projected balance to -2350 centicommons, below the floor of -2000',
      {
        reason: 'ledger.debt_floor_exceeded',
        params: {projected_centi: -2350, floor_centi: -2000},
      },
    ),
  );
  mockClient.signedRecord.mockRejectedValue(
    answered(-32602, 'no servable record with that id'),
  );
  const shown = screenText(await pay());
  expect(shown).toContain(
    'This would take your balance to −23.50, below the lowest allowed, −20.00.',
  );
  expect(shown).not.toContain('centicommons');
});

test('a read-only station is named as one, without its own words', async () => {
  mockClient.submitVouch.mockRejectedValue(
    answered(
      -32010,
      'this station is a read-replica and does not admit records (ADR-0020 §7); `submit_vouch` is a write',
    ),
  );
  const shown = screenText(await vouch());
  expect(shown).toContain('This station only shows records.');
  expect(shown).not.toContain('read-replica');
});

test('a vouch whose reply is lost is not reported as unsent', async () => {
  mockClient.submitVouch.mockRejectedValue(
    Object.assign(new StationClientError('unreachable', 'Aborted'), {
      writeAttempted: true,
    }),
  );
  const shown = screenText(await vouch());
  expect(shown).toContain('may have gone through');
  expect(shown).not.toContain('Couldn’t reach your station');
});

test('a founder with a bad signature is not told they are no founder', async () => {
  mockClient.submitCharterSignature.mockRejectedValue(
    answered(
      -32602,
      'a collected founder signature did not verify over the Charter body',
    ),
  );
  const r = await render(SignCharter);
  await press(r, 'Sign the founding charter');
  const shown = screenText(r);
  expect(shown).not.toContain('Only the declared founders');
  expect(shown).toContain(
    'Couldn’t sign the charter. Your station refused it.',
  );
});

test('what went wrong is kept for the Diagnostics screen, without the addresses', async () => {
  mockClient.submitVouch.mockRejectedValue(
    answered(-32602, 'vouch for rrn1qqqsyqcyq5rqwzqf was not accepted'),
  );
  const shown = screenText(await vouch());
  expect(shown).toContain('Details');
  expect(recordError).toHaveBeenLastCalledWith(
    'failure',
    'refused: station -32602 no reason: vouch for rrn1… was not accepted',
  );
});

test('a second press that never leaves the phone does not call the first one unsent', async () => {
  mockClient.submitVouch.mockRejectedValue(
    Object.assign(new StationClientError('unreachable', 'Aborted'), {
      writeAttempted: true,
    }),
  );
  const r = await vouch();
  mockClient.submitVouch.mockRejectedValueOnce(
    new StationClientError('unreachable', 'Aborted'),
  );
  await press(r, 'Sign & vouch');

  const shown = screenText(r);
  expect(shown).toContain('Couldn’t reach your station.');
  expect(shown).toContain('Your earlier try may have gone through');
  expect(shown).toContain('This may have gone through');
  expect(shown).not.toContain('Vouch not sent');
});

test.each([
  ['busy', new StationClientError('unreachable', '', undefined, 'busy', 503)],
  ['unverifiable', new StationClientError('unverified', 'bad signature')],
])(
  'a %s reply to a vouch does not say to send it again',
  async (_name, reply) => {
    mockClient.submitVouch.mockRejectedValue(
      Object.assign(reply, {writeAttempted: true}),
    );
    const shown = screenText(await vouch());
    expect(shown).toContain('Check before you try again.');
    expect(shown).not.toContain('Try again in a moment');
    expect(shown).not.toContain('didn’t answer');
  },
);

test('a station problem during a vouch does not claim nothing happened', async () => {
  mockClient.submitVouch.mockRejectedValue(answered(-32603, 'disk full'));
  const shown = screenText(await vouch());
  expect(shown).toContain('Your station had a problem.');
  expect(shown).toContain('may already have gone through');
  expect(shown).toContain('Details');
});

test('a failure the app decides itself is logged too', async () => {
  mockClient.whoami.mockResolvedValueOnce({} as {community: string});
  await vouch();
  expect(recordError).toHaveBeenLastCalledWith(
    'failure',
    'not-sent: app station-too-old',
  );
});

test('a storage fault answered as a bad request may still have stored the vouch', async () => {
  mockClient.submitVouch.mockRejectedValue(
    answered(-32602, 'database is locked', {reason: 'station.internal'}),
  );
  const shown = screenText(await vouch());
  expect(shown).toContain('may already have gone through');
});
