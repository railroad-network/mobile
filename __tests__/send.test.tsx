/**
 * @format
 *
 * Send payment flow (T1.2.5). Drives the real Send screen over mocked ledger
 * hooks, wallet unlock, and proposal signing, asserting the acceptance
 * behaviours: an invalid address blocks; paying yourself blocks; a malformed
 * amount is rejected; an over-balance amount warns but is allowed; and the happy
 * path signs a proposal, sends it, shows it as Pending, and lands
 * on the success screen.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do); the RN
 * testing libraries don't render cleanly against React 19 here.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {Send} from '../src/screens/main/Send';
import {clearDrafts} from '../src/ledger/drafts';
import {asWriteError} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';
import {appFailure, NO_DIAGNOSTIC} from '../src/errors/failure';

const unreachable = () => asWriteError(new StationClientError('unreachable', 'ECONNREFUSED'));

const lost = () =>
  asWriteError(Object.assign(new StationClientError('unreachable', 'Aborted'), {writeAttempted: true}));

const unsettled = (outcome: 'other-station') => ({
  ok: false as const,
  failure: {outcome, diagnostic: NO_DIAGNOSTIC},
});

import type {Transaction} from '../src/ledger';

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

// --- Mocks ------------------------------------------------------------------

const mockIsValid = jest.fn<boolean, [string]>();
jest.mock('../src/crypto/address', () => ({
  isValidAddress: (a: string) => mockIsValid(a),
}));

jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1qme'}}),
}));

const mockIdentity: {data?: {address: string}} = {};
const mockBalance: {data?: {centi: number; committedCenti?: number; floorCenti?: number}} = {};
let mockOffline = false;
// The send hook is the seam under test at the screen level: assert the screen
// calls it with the right args and reacts to its typed result.
const mockSendProposal = jest.fn();
const mockActivity: {data?: Transaction[]} = {};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => mockIdentity,
  useBalance: () => mockBalance,
  useActivity: () => mockActivity,
  useConnectivity: () => ({level: 'mesh', isOffline: mockOffline}),
  useSendProposal: () => mockSendProposal,
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactActual = require('react');
    ReactActual.useEffect(cb, [cb]);
  },
}));

const mockNicknames: {saved: Record<string, string>} = {saved: {}};
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: async () => mockNicknames.saved,
}));

// --- Harness ----------------------------------------------------------------

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderSend(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <Send navigation={navigation} route={{} as any} />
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

function addressAboveButton(r: Renderer, action: string): string | undefined {
  const [first, second] = r.root.findAll(
    n =>
      typeof n.type === 'string' &&
      (n.props.testID === 'address-block' ||
        (n.props.accessible === true && textOf(n).includes(action))),
  );
  return first?.props.testID === 'address-block' && second !== undefined
    ? textOf(first)
    : undefined;
}

const field = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function');

async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}
async function type(node: Instance, text: string): Promise<void> {
  await act(async () => {
    node.props.onChangeText?.(text);
  });
}

/** Advances from the recipient step through review with a valid address+amount. */
async function toReview(r: Renderer, {address = 'rrn1receiver', amount = '3.50'} = {}): Promise<void> {
  await type(field(r, 'Pay to'), address);
  await press(button(r, 'Continue'));
  await type(field(r, 'Amount'), amount);
  await press(button(r, 'Review payment'));
}

beforeEach(() => {
  clearDrafts();
  jest.clearAllMocks();
  mockNicknames.saved = {};
  mockIsValid.mockReturnValue(true);
  mockIdentity.data = {address: 'rrn1qme'};
  mockBalance.data = {centi: 2400};
  mockActivity.data = [];
  mockOffline = false;
  mockSendProposal.mockResolvedValue({ok: true, id: 'deadbeefcafef00d'});
});

// --- Tests ------------------------------------------------------------------

test('an invalid address blocks continuing', async () => {
  mockIsValid.mockReturnValue(false);
  const r = await renderSend();
  await type(field(r, 'Pay to'), 'garbage');
  await press(button(r, 'Continue'));
  expect(hasText(r, 'valid rrn1')).toBe(true);
  // Still on the recipient step.
  expect(button(r, 'Continue')).toBeTruthy();
});

test('the rrn:address form of an address QR is accepted, as on the vouch screen', async () => {
  mockIsValid.mockImplementation(a => a === 'rrn1receiver');
  const r = await renderSend();
  await toReview(r, {address: 'rrn:address?addr=rrn1receiver&n=Sam'});
  await press(button(r, 'Sign & propose'));
  expect(mockSendProposal).toHaveBeenCalledWith('rrn1receiver', 350, '', undefined);
});

test('paying your own address is blocked', async () => {
  const r = await renderSend();
  await type(field(r, 'Pay to'), 'rrn1qme');
  await press(button(r, 'Continue'));
  expect(hasText(r, 'your own address')).toBe(true);
});

test('an amount typed with a comma is reviewed and signed as that amount', async () => {
  const r = await renderSend();
  await toReview(r, {amount: '3,50'});
  expect(hasText(r, '3.50')).toBe(true);
  expect(hasText(r, '3,50')).toBe(false);
  await press(button(r, 'Sign & propose'));
  expect(mockSendProposal).toHaveBeenCalledWith('rrn1receiver', 350, '', undefined);
});

test('the review shows the whole address above the button that signs', async () => {
  const payee = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
  const r = await renderSend();
  await toReview(r, {address: payee});
  expect(addressAboveButton(r, 'Sign & propose')).toBe(payee);
});

test('an address typed in capitals is shown and signed as the payee shows it', async () => {
  const payee = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
  mockNicknames.saved = {[payee]: 'Maria'};
  const r = await renderSend();
  await toReview(r, {address: payee.toUpperCase()});
  expect(addressAboveButton(r, 'Sign & propose')).toBe(payee);
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  await press(button(r, 'Sign & propose'));
  expect(mockSendProposal).toHaveBeenCalledWith(payee, 350, '', undefined);
});

test('your own address in capitals is still your own', async () => {
  const r = await renderSend();
  await type(field(r, 'Pay to'), 'RRN1QME');
  await press(button(r, 'Continue'));
  expect(hasText(r, 'your own address')).toBe(true);
});

test('a saved name is shown with the whole address, never instead of it', async () => {
  const payee = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
  mockNicknames.saved = {[payee]: 'Maria\u202e'};
  const r = await renderSend();
  await toReview(r, {address: payee});
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  expect(hasText(r, 'Name saved on this phone')).toBe(true);
  expect(addressAboveButton(r, 'Sign & propose')).toBe(payee);
});

test('a malformed amount is rejected', async () => {
  const r = await renderSend();
  await type(field(r, 'Pay to'), 'rrn1receiver');
  await press(button(r, 'Continue'));
  await type(field(r, 'Amount'), '3.001');
  await press(button(r, 'Review payment'));
  expect(hasText(r, 'two decimal')).toBe(true);
});

test('an amount above the balance warns but is allowed', async () => {
  mockBalance.data = {centi: 100};
  const r = await renderSend();
  await type(field(r, 'Pay to'), 'rrn1receiver');
  await press(button(r, 'Continue'));
  await type(field(r, 'Amount'), '5.00');
  expect(hasText(r, 'This puts you in debt')).toBe(true);
  // Review is still reachable.
  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Review payment')).toBe(true);
});

test('the happy path signs, sends, and shows success — no passphrase re-prompt', async () => {
  const r = await renderSend();
  await toReview(r);
  // The wallet is already unlocked for the session; review goes straight to send.
  await press(button(r, 'Sign & propose'));

  // Sent with the positive (sender-pays) amount to the receiver.
  expect(mockSendProposal).toHaveBeenCalledWith('rrn1receiver', 350, '', undefined);
  expect(hasText(r, 'Payment proposed')).toBe(true);
});

test('a busy station is not worded as one that cannot be reached', async () => {
  const busy = 'The station is busy or restarting. Try again in a moment.';
  mockSendProposal.mockResolvedValue(
    asWriteError(new StationClientError('unreachable', busy, undefined, 'busy', 503)),
  );
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, busy)).toBe(true);
  expect(hasText(r, 'Couldn’t reach your station')).toBe(false);
});

test('a send that cannot reach the station surfaces a failure and stays on review', async () => {
  mockSendProposal.mockResolvedValue(unreachable());
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, 'Payment not sent')).toBe(true);
  expect(hasText(r, 'Couldn’t reach your station')).toBe(true);
  // Still on the review step (not the success screen).
  expect(hasText(r, 'Payment proposed')).toBe(false);
});

test('an unanswered send says it may have gone through and offers to check', async () => {
  mockSendProposal.mockResolvedValue({
    ...lost(),
    unanswered: {stationAddress: 'rrn1station', id: 'tx-1'},
  });
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, 'This may have gone through')).toBe(true);
  expect(hasText(r, 'Checking again can’t send it twice.')).toBe(true);
  expect(hasText(r, 'not sent')).toBe(false);
  await press(button(r, 'Check again'));
  expect(mockSendProposal).toHaveBeenLastCalledWith('rrn1receiver', 350, '', {
    stationAddress: 'rrn1station',
    id: 'tx-1',
  });
});

test('a changed payment after no answer says the earlier one may still go through', async () => {
  mockSendProposal.mockResolvedValue({
    ...lost(),
    unanswered: {stationAddress: 'rrn1station', id: 'tx-1'},
  });
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  await press(button(r, 'Back'));
  await type(field(r, 'Amount'), '4.00');
  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Your earlier payment may still go through')).toBe(true);
  expect(hasText(r, 'This may have gone through')).toBe(false);
  expect(button(r, 'Sign & propose')).toBeTruthy();
});

test('a send the station refuses is called refused', async () => {
  mockSendProposal.mockResolvedValue(
    asWriteError(
      Object.assign(new StationClientError('method-error', 'no such nonce', -32602), {
        writeAttempted: true,
        reason: 'ledger.bad_nonce',
      }),
    ),
  );
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, 'Payment refused')).toBe(true);
  expect(hasText(r, 'This arrived out of order. Try again.')).toBe(true);
});

test('a payment held back by an unanswered one does not offer to check it', async () => {
  mockSendProposal.mockResolvedValue({
    ok: false,
    failure: appFailure('earlier-unknown', 'locked'),
  });
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, 'Your earlier payment may still go through.')).toBe(true);
  expect(button(r, 'Sign & propose')).toBeTruthy();
});

test('a repeated send that succeeds says it was sent only once', async () => {
  mockSendProposal.mockResolvedValue({ok: true, id: 'deadbeefcafef00d', repeat: true});
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  expect(hasText(r, 'it was sent only once')).toBe(true);
});

test('checking after a change of station is not titled as a payment that was not sent', async () => {
  const unanswered = {stationAddress: 'rrn1station', id: 'tx-1'};
  mockSendProposal
    .mockResolvedValueOnce({...lost(), unanswered})
    .mockResolvedValueOnce(unsettled('other-station'));
  const r = await renderSend();
  await toReview(r);
  await press(button(r, 'Sign & propose'));
  await press(button(r, 'Check again'));
  expect(hasText(r, 'Sent to your other station')).toBe(true);
  expect(hasText(r, 'Payment not sent')).toBe(false);
  expect(button(r, 'Sign & propose')).toBeTruthy();
});

const sentAlready = {
  id: 'sent',
  direction: 'out',
  amountCenti: -1000,
  state: 'pending',
  timestamp: 1,
  expiresAt: Number.MAX_SAFE_INTEGER,
} as Transaction;

const figures = (committedCenti: number) => ({centi: 2400, committedCenti, floorCenti: -2000});

async function toAmount(r: Renderer, amount: string): Promise<void> {
  await type(field(r, 'Pay to'), 'rrn1receiver');
  await press(button(r, 'Continue'));
  await type(field(r, 'Amount'), amount);
}

const CAN = 'You can spend up to 34.00. One payment can be at most 49.99.';
const TOO_MUCH = 'More than you can spend';

test('what the station says is committed comes off before a payment is judged', async () => {
  mockBalance.data = figures(1000);
  const r = await renderSend();
  await toAmount(r, '20.00');

  expect(hasText(r, 'Available after: −6.00')).toBe(true);
  expect(hasText(r, 'This puts you in debt')).toBe(true);

  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Waiting to go out: 10.00')).toBe(true);
  expect(hasText(r, 'Balance after this and what’s waiting: −6.00')).toBe(true);
});

test('what can be spent, and the most one payment may be, are said while typing', async () => {
  mockBalance.data = figures(1000);
  const r = await renderSend();
  await toAmount(r, '34.00');

  expect(hasText(r, CAN)).toBe(true);
  expect(hasText(r, TOO_MUCH)).toBe(false);
});

test('more than one can spend is said as soon as it is typed', async () => {
  mockBalance.data = figures(1000);
  const r = await renderSend();
  await toAmount(r, '34.01');

  expect(hasText(r, TOO_MUCH)).toBe(true);
  expect(hasText(r, 'Your station will refuse it. You can spend up to 34.00.')).toBe(true);
  expect(hasText(r, 'This puts you in debt')).toBe(false);
});

test('with nothing left to spend the screen says so', async () => {
  mockBalance.data = {centi: 0, committedCenti: 2000, floorCenti: -2000};
  const r = await renderSend();
  await toAmount(r, '1.00');

  expect(hasText(r, 'You can’t spend anything right now.')).toBe(true);
});

test('more than one payment may be is said while typed, and not reviewed', async () => {
  mockBalance.data = {centi: 100000, committedCenti: 0, floorCenti: -2000};
  const r = await renderSend();
  await toAmount(r, '50.00');
  expect(hasText(r, 'One payment can be at most 49.99.')).toBe(true);

  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Sign & propose')).toBe(false);

  await type(field(r, 'Amount'), '49.99');
  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Sign & propose')).toBe(true);
});

test('a station that does not say what is committed has no figure drawn for it', async () => {
  const r = await renderSend();
  await toAmount(r, '3.00');
  expect(hasText(r, 'You can spend')).toBe(false);
  expect(hasText(r, 'Available after')).toBe(false);
  expect(hasText(r, 'One payment can be at most 49.99.')).toBe(true);

  await press(button(r, 'Review payment'));
  expect(hasText(r, 'Balance after')).toBe(false);
});

test('a payment that is being sent is not counted a second time as waiting', async () => {
  mockBalance.data = figures(0);
  mockSendProposal.mockImplementation(() => {
    mockBalance.data = figures(1000);
    return new Promise(() => {});
  });
  const r = await renderSend();
  await toReview(r, {amount: '15.00'});
  await press(button(r, 'Sign & propose'));

  expect(hasText(r, 'Balance after this: +9.00')).toBe(true);
  expect(hasText(r, 'Waiting to go out')).toBe(false);
});

test('a payment being checked on is not counted a second time as waiting', async () => {
  mockBalance.data = figures(0);
  mockSendProposal.mockResolvedValueOnce({
    ok: false,
    failure: appFailure('unknown', 'locked'),
    unanswered: {stationAddress: 'rrn1station', id: 'sent'},
  });
  const r = await renderSend();
  await toReview(r, {amount: '10.00'});
  await press(button(r, 'Sign & propose'));
  // The station has it, and counts it. The screen draws again with that.
  mockActivity.data = [sentAlready];
  mockBalance.data = figures(1000);
  await press(r.root.find(n => n.props.accessibilityLabel === 'Back' && typeof n.props.onPress === 'function'));
  await press(button(r, 'Review payment'));
  mockSendProposal.mockReturnValue(new Promise(() => {}));
  await press(button(r, 'Check again'));

  expect(hasText(r, 'Balance after this: +14.00')).toBe(true);
  expect(hasText(r, 'Waiting to go out')).toBe(false);
});

test('a payment being checked on that is not yet listed has no figure drawn', async () => {
  mockBalance.data = figures(0);
  mockSendProposal.mockResolvedValueOnce({
    ok: false,
    failure: appFailure('unknown', 'locked'),
    unanswered: {stationAddress: 'rrn1station', id: 'sent'},
  });
  const r = await renderSend();
  await toReview(r, {amount: '30.00'});
  await press(button(r, 'Sign & propose'));
  // The balance has it before the list does.
  mockBalance.data = figures(3000);
  await press(r.root.find(n => n.props.accessibilityLabel === 'Back' && typeof n.props.onPress === 'function'));

  expect(hasText(r, 'More than you can spend')).toBe(false);
  expect(hasText(r, 'Available after')).toBe(false);
});

test('an amount changed while a payment is on its way is judged as typed', async () => {
  mockBalance.data = figures(0);
  mockSendProposal.mockReturnValue(new Promise(() => {}));
  const r = await renderSend();
  await toReview(r, {amount: '5.00'});
  await press(button(r, 'Sign & propose'));
  await press(r.root.find(n => n.props.accessibilityLabel === 'Back' && typeof n.props.onPress === 'function'));
  await type(field(r, 'Amount'), '30.00');

  expect(hasText(r, 'Available after: −6.00')).toBe(true);
  expect(hasText(r, 'This puts you in debt')).toBe(true);
});

test('a half-written payment is there when the screen is opened again', async () => {
  const first = await renderSend();
  await type(field(first, 'Pay to'), 'rrn1receiver');
  await press(button(first, 'Continue'));
  await type(field(first, 'Amount'), '3.50');
  await type(field(first, 'What’s this for?'), 'Grain');
  act(() => first.unmount());

  const again = await renderSend();
  expect(field(again, 'Pay to').props.value).toBe('rrn1receiver');
  await press(button(again, 'Continue'));
  expect(field(again, 'Amount').props.value).toBe('3.50');
  expect(field(again, 'What’s this for?').props.value).toBe('Grain');
});

test('a payment handed to the station is not kept, and comes back if it did not go', async () => {
  let answer!: (result: unknown) => void;
  mockSendProposal.mockReturnValue(new Promise(resolve => (answer = resolve)));
  const first = await renderSend();
  await toReview(first);
  await press(button(first, 'Sign & propose'));
  act(() => first.unmount());

  const during = await renderSend();
  expect(field(during, 'Pay to').props.value).toBe('');
  act(() => during.unmount());

  await act(async () => answer({ok: false, failure: appFailure('not-sent', 'locked')}));
  const after = await renderSend();
  expect(field(after, 'Pay to').props.value).toBe('rrn1receiver');
});

const unknownOutcome = {
  ok: false,
  failure: appFailure('unknown', 'locked'),
  unanswered: {stationAddress: 'rrn1station', id: 'tx1'},
};

async function reopenAtReview() {
  const r = await renderSend();
  await press(button(r, 'Continue'));
  await press(button(r, 'Review payment'));
  return r;
}

test('a payment that may have gone through comes back as one to check, not to send', async () => {
  mockSendProposal.mockResolvedValue(unknownOutcome);
  const first = await renderSend();
  await toReview(first);
  await press(button(first, 'Sign & propose'));
  act(() => first.unmount());

  const again = await reopenAtReview();
  expect(button(again, 'Check again')).toBeDefined();
});

test('a screen opened while the payment was on its way shows what became of it', async () => {
  let answer!: (result: unknown) => void;
  mockSendProposal.mockReturnValue(new Promise(resolve => (answer = resolve)));
  const first = await renderSend();
  await toReview(first);
  await press(button(first, 'Sign & propose'));
  act(() => first.unmount());

  const during = await renderSend();
  await act(async () => answer(unknownOutcome));
  expect(field(during, 'Pay to').props.value).toBe('rrn1receiver');
  await press(button(during, 'Continue'));
  await press(button(during, 'Review payment'));
  expect(button(during, 'Check again')).toBeDefined();
});

jest.mock('../src/components/QRScanner', () => {
  const {Pressable} = require('react-native');
  return {
    QRScanner: ({onScan}: {onScan: (value: string) => void}) => (
      <Pressable accessibilityLabel="scan" onPress={() => onScan('rrnshard1:not-an-address')} />
    ),
  };
});

test('a scanned code that is no address is not kept', async () => {
  mockIsValid.mockReturnValue(false);
  const first = await renderSend();
  await press(button(first, 'Scan a QR code'));
  await press(first.root.findAll(n => n.props.accessibilityLabel === 'scan')[0]);
  act(() => first.unmount());

  const again = await renderSend();
  expect(field(again, 'Pay to').props.value).toBe('');
});

test('a payment that went through does not come back for a field touched on the way', async () => {
  let answer!: (result: unknown) => void;
  mockSendProposal.mockReturnValue(new Promise(resolve => (answer = resolve)));
  const first = await renderSend();
  await toReview(first);
  await press(button(first, 'Sign & propose'));
  await press(first.root.find(n => n.props.accessibilityLabel === 'Back' && typeof n.props.onPress === 'function'));
  await type(field(first, 'Amount'), '3.5');
  await act(async () => answer({ok: true, id: 'deadbeefcafef00d'}));
  act(() => first.unmount());

  const again = await renderSend();
  expect(field(again, 'Pay to').props.value).toBe('');
});
