/**
 * @format
 *
 * Transaction detail (T1.2.7). Drives the real TransactionDetail screen over a
 * mocked activity source, asserting: it shows the full field set, copy-to-
 * clipboard puts the address on the clipboard and confirms it, only a signature
 * the phone checked is called verified, and "View on station log" says it can't.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import Clipboard from '@react-native-clipboard/clipboard';

import {ThemeProvider} from '../src/theme';
import {TransactionDetail, forLabel} from '../src/screens/main/TransactionDetail';
import type {Transaction} from '../src/ledger';
import {RecordUnverifiedError, type VerifiedProposal} from '../src/wallet/verifiedRecord';
import {clearDrafts} from '../src/ledger/drafts';

const ADDR = 'rrn1qvalleyfarm000000000000000000000000000';

const SELF = 'rrn1qself0000000000000000000000000000000';
const mockActivity: {data?: Transaction[]} = {};
const mockRaiseDispute = jest.fn(async (..._args: unknown[]) => ({ok: true as const}));
let mockVerified: {data?: VerifiedProposal; isError: boolean; error: Error | null};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useActivity: () => mockActivity,
  useRaiseDispute: () => mockRaiseDispute,
  useVerifiedProposal: () => mockVerified,
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: SELF}}),
}));

function signed(overrides: Partial<VerifiedProposal> = {}): VerifiedProposal {
  const row = tx();
  return {
    id: row.id,
    sender: SELF,
    receiver: ADDR,
    amountCenti: -row.amountCenti,
    memo: row.memo,
    nonce: row.nonce,
    effectiveTier: 1,
    proposedAt: row.timestamp,
    expiresAt: row.expiresAt,
    ...overrides,
  } as VerifiedProposal;
}

function tx(overrides: Partial<Transaction> = {}): Transaction {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: 'deadbeefcafef00d1122334455667788',
    counterparty: 'valley_farm',
    counterpartyAddress: ADDR,
    direction: 'out',
    amountCenti: -1500,
    memo: 'Seed order',
    state: 'pending',
    timestamp: now - 3600,
    expiresAt: now + 86400,
    nonce: 4,
    ...overrides,
  };
}

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {goBack: jest.fn(), navigate: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderDetail(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <TransactionDetail navigation={nav()} route={{params: {id: tx().id}} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text)).length > 0;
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

beforeEach(() => {
  clearDrafts();
  jest.clearAllMocks();
  mockActivity.data = [tx()];
  mockVerified = {data: signed(), isError: false, error: null};
});

test('shows the full field set', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'Sent to valley_farm')).toBe(true);
  expect(hasText(r, 'Seed order')).toBe(true);
  expect(hasText(r, 'Outgoing debit')).toBe(true);
  expect(hasText(r, '4')).toBe(true); // nonce
  expect(hasText(r, ADDR)).toBe(true);
  expect(hasText(r, 'Signatures')).toBe(true);
  expect(hasText(r, 'b3:deadbeef…')).toBe(true); // short content-address
});

test('copy-to-clipboard copies the address and confirms', async () => {
  const r = await renderDetail();
  await press(button(r, 'Copy address'));
  expect(Clipboard.setString).toHaveBeenCalledWith(ADDR);
  expect(hasText(r, 'Copied ✓')).toBe(true);
});

test('the receiver signature is unverified while pending, verified once confirmed', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'Awaiting')).toBe(true); // receiver, still pending

  mockActivity.data = [tx({state: 'settled'})];
  const r2 = await renderDetail();
  expect(hasText(r2, 'Awaiting')).toBe(false);
  expect(hasText(r2, 'Confirmed, says your station')).toBe(true);
});

const verified = (r: Renderer) =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n) === 'Verified').length;

test('only the signature the phone checked is called verified', async () => {
  mockActivity.data = [tx({state: 'settled'})];
  const r = await renderDetail();
  expect(verified(r)).toBe(1);
});

test.each([
  ['is still being read', {isError: false, error: null}, 'Checking'],
  ['cannot be read', {isError: true, error: new RecordUnverifiedError('BadSignature')}, 'Not checked'],
])('nothing is called verified while the record %s', async (_, record, said) => {
  mockActivity.data = [tx({state: 'settled'})];
  mockVerified = record;
  const r = await renderDetail();
  expect(verified(r)).toBe(0);
  expect(hasText(r, said)).toBe(true);
});

test.each([
  ['another amount', {amountCenti: 500}],
  ['another receiver', {receiver: 'rrn1qsomeoneelse'}],
  ['someone else as sender', {sender: 'rrn1qsomeoneelse'}],
])('a signed record with %s is not what is listed', async (_, over) => {
  mockActivity.data = [tx({state: 'confirmed', confirmedAt: 1_800_000_000})];
  mockVerified = {data: signed(over), isError: false, error: null};
  const r = await renderDetail();
  expect(verified(r)).toBe(0);
  expect(hasText(r, 'doesn’t match the signed payment')).toBe(true);
  expect(r.root.findAll(n => n.props.accessibilityRole === 'button' && textOf(n).includes('Raise a dispute'))).toHaveLength(0);
});

test('an incoming row matches the record the other side signed', async () => {
  mockActivity.data = [tx({direction: 'in', amountCenti: 800, state: 'settled'})];
  mockVerified = {data: signed({sender: ADDR, receiver: SELF, amountCenti: 800}), isError: false, error: null};
  const r = await renderDetail();
  expect(verified(r)).toBe(1);
});

const openDispute = async () => {
  mockActivity.data = [tx({state: 'confirmed', confirmedAt: 1_800_000_000})];
  const r = await renderDetail();
  await press(button(r, 'Raise a dispute'));
  return r;
};

test('a dispute shows the signed payment and is raised over it, not over the listed id', async () => {
  const r = await openDispute();
  expect(hasText(r, `You are disputing the signed payment of 15.00 to ${ADDR}`)).toBe(true);

  const field = r.root.find(
    n => n.props.accessibilityLabel === 'What’s wrong?' && n.props.onChangeText !== undefined,
  );
  await act(async () => field.props.onChangeText('never came'));
  await press(button(r, 'Raise dispute'));

  expect(mockRaiseDispute).toHaveBeenCalledWith(mockVerified.data, 'never came');
});

test('no dispute is offered over a record the phone could not check', async () => {
  mockActivity.data = [tx({state: 'confirmed', confirmedAt: 1_800_000_000})];
  mockVerified = {isError: true, error: new RecordUnverifiedError('BadSignature')};
  const r = await renderDetail();
  expect(hasText(r, 'This couldn’t be checked')).toBe(true);
  expect(r.root.findAll(n => n.props.accessibilityRole === 'button' && textOf(n).includes('Raise a dispute'))).toHaveLength(0);
});


test('a direction the app does not know does not make this member the signer', async () => {
  mockActivity.data = [tx({direction: 'sent' as Transaction['direction'], state: 'confirmed'})];
  mockVerified = {data: signed({sender: ADDR, receiver: SELF, amountCenti: -1500}), isError: false, error: null};
  const r = await renderDetail();
  expect(verified(r)).toBe(0);
});

test('what the signed payment says replaces what the row says about it', async () => {
  mockActivity.data = [
    tx({memo: 'A gift', listingTitle: 'Edited title', nonce: 99, oracleTier: 2, timestamp: 1_000_000_000}),
  ];
  mockVerified = {
    data: signed({memo: 'May rent', nonce: 7, effectiveTier: 1, proposedAt: 1_700_000_000}),
    isError: false,
    error: null,
  };
  const r = await renderDetail();
  expect(hasText(r, 'May rent')).toBe(true);
  expect(hasText(r, 'Listing, from your station')).toBe(true);
  expect(hasText(r, 'A gift')).toBe(false);
  expect(hasText(r, '99')).toBe(false);
  expect(hasText(r, '2023')).toBe(true);
  expect(hasText(r, '2001')).toBe(false);
  expect(hasText(r, 'Tier 2')).toBe(false);
});

test('a certificate-backed payment keeps the deadline the station lists', async () => {
  mockActivity.data = [tx({expiresAt: 1_800_000_000})];
  mockVerified = {data: signed({certId: 'ce'.repeat(32), expiresAt: 1_000_000_000}), isError: false, error: null};
  const r = await renderDetail();
  expect(hasText(r, '2027')).toBe(true);
  expect(hasText(r, '2001')).toBe(false);
});

test('"View on station log" shows a placeholder', async () => {
  const r = await renderDetail();
  await press(button(r, 'View on station log'));
  expect(hasText(r, 'Not available yet')).toBe(true);
  expect(hasText(r, 'This app can’t show the station’s log yet.')).toBe(true);
  expect(hasText(r, 'once this device is paired')).toBe(false);
});

test('shows a not-available message for an unknown id', async () => {
  mockActivity.data = [];
  const r = await renderDetail();
  expect(hasText(r, 'isn’t available')).toBe(true);
});

describe('the "For" line', () => {
  test('prefers the station-resolved listing title over the memo', () => {
    expect(forLabel('Seed potatoes', 'Inquiry 71b326edb139d01244af…')).toBe('Seed potatoes');
  });
  test('falls back to the listing in a marketplace memo when no title is resolved', () => {
    expect(forLabel(undefined, 'Seed potatoes · #71b326ed')).toBe('Seed potatoes');
  });
  test('reads a legacy Inquiry <hex> memo as a plain marketplace payment', () => {
    expect(
      forLabel(undefined, 'Inquiry 71b326edb139d01244afa4b218d8530eca1ea91b9e4430cbb3dd2dc27e004316'),
    ).toBe('Marketplace payment');
  });
  test('passes a normal memo through, and shows a dash for none', () => {
    expect(forLabel(undefined, 'Seed order')).toBe('Seed order');
    expect(forLabel(undefined, undefined)).toBe('—');
    expect(forLabel(undefined, '')).toBe('—');
  });
});

test.each([
  ['paying_you', 'in', 1500, 'Received from valley_farm', 'Incoming credit'],
  ['requesting_from_you', 'in', -1500, 'Requested by valley_farm', 'Payment request — you pay'],
  ['you_paid', 'out', -1500, 'Sent to valley_farm', 'Outgoing debit'],
  ['you_requested', 'out', 1500, 'Requested from valley_farm', 'Payment request — they pay'],
] as const)(
  'the %s role renders its title and direction label',
  async (_role, direction, amountCenti, title, label) => {
    mockActivity.data = [tx({direction, amountCenti})];
    const r = await renderDetail();
    expect(hasText(r, title)).toBe(true);
    expect(hasText(r, label)).toBe(true);
  },
);

test('a dispute reason past 2,048 bytes is stopped at the field', async () => {
  mockActivity.data = [tx({state: 'confirmed', confirmedAt: 1_800_000_000})];
  const r = await renderDetail();
  await press(button(r, 'Raise a dispute'));
  const field = r.root.find(
    n => n.props.accessibilityLabel === 'What’s wrong?' && n.props.onChangeText !== undefined,
  );
  await act(async () => field.props.onChangeText('é'.repeat(1025)));

  expect(hasText(r, 'Your text is too long. Shorten it and send it again.')).toBe(true);
  expect(button(r, 'Raise dispute').props.accessibilityState?.disabled).toBe(true);
});

test('a grievance being written is there when the payment is opened again', async () => {
  const wrong = (r: Renderer) =>
    r.root.find(n => n.props.accessibilityLabel === 'What’s wrong?' && n.props.onChangeText !== undefined);
  const first = await openDispute();
  await act(async () => wrong(first).props.onChangeText('never came'));
  act(() => first.unmount());

  const again = await renderDetail();
  expect(wrong(again).props.value).toBe('never came');
});

test('a cancelled grievance is not kept', async () => {
  const first = await openDispute();
  const field = first.root.find(
    n => n.props.accessibilityLabel === 'What’s wrong?' && n.props.onChangeText !== undefined,
  );
  await act(async () => field.props.onChangeText('never came'));
  await press(button(first, 'Cancel'));
  act(() => first.unmount());

  const again = await renderDetail();
  expect(again.root.findAll(n => n.props.accessibilityLabel === 'What’s wrong?')).toHaveLength(0);
  await press(button(again, 'Raise a dispute'));
  expect(
    again.root.find(n => n.props.accessibilityLabel === 'What’s wrong?' && n.props.onChangeText !== undefined)
      .props.value,
  ).toBe('');
});
