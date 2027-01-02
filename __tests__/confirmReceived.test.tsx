/**
 * @format
 *
 * Confirm received payment flow. Drives the real ConfirmReceived screen over
 * mocked ledger + wallet + confirmation-signing: confirming signs and shows the
 * settlement countdown; Reject asks first and claims no refusal; and an expired
 * proposal cannot be confirmed.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {ConfirmReceived} from '../src/screens/main/ConfirmReceived';
import {deadlineLabel, type Transaction} from '../src/ledger';
import {RecordUnverifiedError, type VerifiedProposal} from '../src/wallet/verifiedRecord';
import {asWriteError} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';

const unreachable = () => asWriteError(new StationClientError('unreachable', 'ECONNREFUSED'));

const lost = () =>
  asWriteError(Object.assign(new StationClientError('unreachable', 'Aborted'), {writeAttempted: true}));

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

const PROPOSAL_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00';

// --- Mocks ------------------------------------------------------------------

const mockActivity: {data?: Transaction[]} = {};
const mockRecord = jest.fn(async () => {});
// The confirm hook signs + transmits; the screen test asserts it's called with
// the proposal id and reacts to its typed result.
const mockConfirmProposal = jest.fn();
let mockVerified: {data?: VerifiedProposal; isError: boolean; error: unknown} = {
  isError: false,
  error: null,
};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useActivity: () => mockActivity,
  useRecordDecision: () => mockRecord,
  useConfirmProposal: () => mockConfirmProposal,
  useVerifiedProposal: () => mockVerified,
}));
jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1qself'}}),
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
  return {goBack: jest.fn(), navigate: jest.fn()} as any;
}

function proposal(overrides: Partial<Transaction> = {}): Transaction {
  const nowSecs = Math.floor(Date.now() / 1000);
  return {
    id: PROPOSAL_ID,
    counterparty: 'valley_farm',
    counterpartyAddress: 'rrn1qvalley',
    direction: 'in',
    amountCenti: 1500,
    memo: 'Split the seed order',
    state: 'pending',
    timestamp: nowSecs - 3600,
    expiresAt: nowSecs + 172800,
    ...overrides,
  };
}

function verifiedProposal(overrides: Partial<VerifiedProposal> = {}): VerifiedProposal {
  const nowSecs = Math.floor(Date.now() / 1000);
  return {
    id: PROPOSAL_ID,
    sender: 'rrn1qvalley',
    receiver: 'rrn1qself',
    amountCenti: 1500,
    memo: 'Split the seed order',
    effectiveTier: 1,
    nonce: 4,
    proposedAt: nowSecs - 3600,
    expiresAt: nowSecs + 172800,
    ...overrides,
  } as VerifiedProposal;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

let current: Renderer | undefined;

async function renderScreen(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <ConfirmReceived navigation={navigation} route={{params: {id: PROPOSAL_ID}} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  current = r;
  return r;
}

/** Re-render in place (same component state) so the screen re-reads mocked activity. */
async function rerender(r: Renderer, navigation: any): Promise<void> {
  await act(async () => {
    r.update(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <ConfirmReceived navigation={navigation} route={{params: {id: PROPOSAL_ID}} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text)).length > 0;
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

const buttons = (r: Renderer, name: string): Instance[] =>
  r.root.findAll(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );
const button = (r: Renderer, name: string): Instance => buttons(r, name)[0];
async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}

afterEach(() => {
  // Unmount so the Countdown's interval is cleared (no leaked timers).
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockActivity.data = [proposal()];
  mockVerified = {data: verifiedProposal(), isError: false, error: null};
  mockConfirmProposal.mockResolvedValue({ok: true});
});

// --- Tests ------------------------------------------------------------------

test('shows the proposal detail', async () => {
  const r = await renderScreen();
  expect(hasText(r, 'rrn1qvalley is paying you')).toBe(true);
  expect(hasText(r, 'Split the seed order')).toBe(true);
});

test('confirming signs + sends via the hook and shows the countdown — no re-prompt', async () => {
  const r = await renderScreen();
  // The wallet is unlocked for the session; one tap signs, sends, and advances.
  await press(button(r, 'All good — I received this'));

  expect(mockConfirmProposal).toHaveBeenCalledWith(mockVerified.data);
  expect(hasText(r, 'You confirmed receipt')).toBe(true);
  expect(hasText(r, 'WILL SETTLE IN')).toBe(true);
});

test('the confirmed screen drops the countdown and points to the dispute when the payment is disputed', async () => {
  const navigation = nav();
  const r = await renderScreen(navigation);
  await press(button(r, 'All good — I received this'));
  expect(hasText(r, 'WILL SETTLE IN')).toBe(true);

  // The station pushes the freeze: the activity cache now carries `disputed`.
  mockActivity.data = [proposal({state: 'disputed'})];
  await rerender(r, navigation);

  expect(hasText(r, 'WILL SETTLE IN')).toBe(false);
  expect(hasText(r, 'This payment is being disputed')).toBe(true);
  await press(button(r, 'View dispute'));
  expect(navigation.navigate).toHaveBeenCalledWith('DisputeDetail', {txId: PROPOSAL_ID});
});

test('the confirmed screen shows the reversal when an upheld dispute voids the payment', async () => {
  const navigation = nav();
  const r = await renderScreen(navigation);
  await press(button(r, 'All good — I received this'));

  // An upheld dispute cancels the transfer while the success screen is still open.
  mockActivity.data = [proposal({state: 'cancelled'})];
  await rerender(r, navigation);

  expect(hasText(r, 'WILL SETTLE IN')).toBe(false);
  expect(hasText(r, 'This payment was reversed')).toBe(true);
});

test('reject asks first, and says what is true', async () => {
  const navigation = nav();
  const r = await renderScreen(navigation);
  await press(button(r, 'Reject'));

  expect(mockRecord).not.toHaveBeenCalled();
  expect(hasText(r, 'rrn1qvalley is not told')).toBe(true);
  expect(
    hasText(r, `ends by itself: after ${deadlineLabel(mockVerified.data!.expiresAt)} it can no longer be confirmed`),
  ).toBe(true);
  expect(hasText(r, 'This phone stops asking you about it until the app restarts.')).toBe(true);
  expect(hasText(r, 'Proposal rejected')).toBe(false);

  await press(button(r, 'Go back'));
  expect(mockRecord).not.toHaveBeenCalled();
  expect(navigation.goBack).not.toHaveBeenCalled();
  expect(buttons(r, 'All good — I received this')).not.toHaveLength(0);
});

test('saying yes leaves it unconfirmed on this phone and claims no refusal', async () => {
  const navigation = nav();
  const r = await renderScreen(navigation);
  await press(button(r, 'Reject'));
  await press(button(r, 'Yes, leave it'));

  expect(mockRecord).toHaveBeenCalledWith(PROPOSAL_ID, {state: 'set-aside'});
  expect(mockConfirmProposal).not.toHaveBeenCalled();
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
  expect(hasText(r, 'rejected')).toBe(false);
  expect(hasText(r, 'Cancelled')).toBe(false);
});

test('a certificate-backed payment says the station’s deadline, not its own', async () => {
  const nowSecs = Math.floor(Date.now() / 1000);
  mockVerified.data = verifiedProposal({expiresAt: nowSecs - 3600, certId: 'cc'.repeat(32)});
  mockActivity.data = [proposal({expiresAt: nowSecs + 7200})];
  const r = await renderScreen();
  await press(button(r, 'Reject'));
  expect(hasText(r, `after ${deadlineLabel(nowSecs + 7200)} it`)).toBe(true);
});

test('before the record is read, a request is still asked about as a request', async () => {
  mockActivity.data = [proposal({amountCenti: -1500})];
  mockVerified = {data: undefined, isError: false, error: null};
  const r = await renderScreen();
  await press(button(r, 'Reject'));
  expect(hasText(r, 'Leave this request unpaid?')).toBe(true);
});

test('nothing can be left while the confirmation is on its way', async () => {
  mockConfirmProposal.mockReturnValue(new Promise(() => {}));
  const r = await renderScreen();
  await press(button(r, 'All good — I received this'));
  await press(button(r, 'Reject'));
  expect(hasText(r, 'Nothing is sent')).toBe(false);
});

test('an expired proposal cannot be confirmed', async () => {
  mockVerified.data = verifiedProposal({expiresAt: Math.floor(Date.now() / 1000) - 3600});
  const r = await renderScreen();
  expect(hasText(r, 'This proposal expired')).toBe(true);
  expect(buttons(r, 'All good — I received this')).toHaveLength(0);
});

test('a certificate-backed payment past its own expiry can still be confirmed', async () => {
  const nowSecs = Math.floor(Date.now() / 1000);
  mockVerified.data = verifiedProposal({expiresAt: nowSecs - 3600, certId: 'cc'.repeat(32)});
  // The station's row carries the certificate's boundary.
  mockActivity.data = [proposal({expiresAt: nowSecs + 7200})];
  const r = await renderScreen();
  expect(hasText(r, 'This proposal expired')).toBe(false);
  expect(hasText(r, '00:00:00')).toBe(false);
  expect(hasText(r, '01:59') || hasText(r, '02:00:00')).toBe(true);
  expect(buttons(r, 'All good — I received this')).not.toHaveLength(0);
});

test('a certificate-backed payment past the station’s deadline is shown as expired', async () => {
  const nowSecs = Math.floor(Date.now() / 1000);
  mockVerified.data = verifiedProposal({expiresAt: nowSecs - 90_000, certId: 'cc'.repeat(32)});
  mockActivity.data = [proposal({expiresAt: nowSecs - 60})];
  const r = await renderScreen();
  expect(hasText(r, 'This proposal expired')).toBe(true);
  expect(buttons(r, 'All good — I received this')).toHaveLength(0);
});

test('a confirm that cannot reach the station surfaces a failure and stays on the detail', async () => {
  mockConfirmProposal.mockResolvedValue(unreachable());
  const r = await renderScreen();
  await press(button(r, 'All good — I received this'));
  expect(hasText(r, 'Not confirmed')).toBe(true);
  expect(hasText(r, 'Couldn’t reach your station')).toBe(true);
  expect(hasText(r, 'You confirmed receipt')).toBe(false);
});

test('an unanswered confirm offers to check again, and nothing that says it did not happen', async () => {
  mockVerified.data = verifiedProposal({amountCenti: -2000});
  mockConfirmProposal.mockResolvedValue(lost());
  const r = await renderScreen();
  await press(button(r, 'Pay 20.00'));
  expect(hasText(r, 'This may have gone through')).toBe(true);
  expect(hasText(r, 'so your confirmation may have gone through')).toBe(true);
  expect(hasText(r, 'Not confirmed')).toBe(false);
  expect(buttons(r, 'Decline')).toHaveLength(0);

  mockConfirmProposal.mockResolvedValue({ok: true});
  await press(button(r, 'Check again'));
  expect(hasText(r, 'You agreed to pay')).toBe(true);
});

// --- payment requests -------------------------------------------------------

test('a payment request reads as a request the member pays', async () => {
  // A negative proposal debits its receiver: the counterparty is asking this
  // member to pay 20.00, not paying them.
  mockVerified.data = verifiedProposal({amountCenti: -2000});
  const r = await renderScreen();
  expect(hasText(r, 'rrn1qvalley is asking you to pay')).toBe(true);
  expect(hasText(r, 'is paying you')).toBe(false);
  expect(hasText(r, 'This is a request for you to pay')).toBe(true);
  expect(hasText(r, 'Confirming signs a debit of 20.00 from your balance to rrn1qvalley.')).toBe(true);
  // The amount is drawn signed (a debit), not as a bare 20.00.
  expect(
    r.root.findAll(n => n.props.accessibilityLabel === 'minus 20.00 Commons').length,
  ).toBeGreaterThan(0);
  expect(buttons(r, 'All good — I received this')).toHaveLength(0);
  expect(buttons(r, 'Reject')).toHaveLength(0);

  await press(button(r, 'Pay 20.00'));
  expect(mockConfirmProposal).toHaveBeenCalledWith(mockVerified.data);
  expect(hasText(r, 'You agreed to pay')).toBe(true);
  expect(hasText(r, 'You confirmed receipt')).toBe(false);
});

test('a request shows the whole address of who asks, above the button that pays', async () => {
  const requester = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
  mockNicknames.saved = {[requester]: 'Maria'};
  mockVerified = {
    data: verifiedProposal({sender: requester, amountCenti: -1500}),
    isError: false,
    error: null,
  };
  const r = await renderScreen();
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  expect(addressAboveButton(r, 'Pay 15.00')).toBe(requester);
});

test('declining a payment request asks the same way', async () => {
  mockVerified.data = verifiedProposal({amountCenti: -2000});
  const r = await renderScreen();
  await press(button(r, 'Decline'));
  expect(mockRecord).not.toHaveBeenCalled();
  expect(hasText(r, 'Leave this request unpaid?')).toBe(true);
  expect(hasText(r, 'rrn1qvalley is not told')).toBe(true);

  await press(button(r, 'Yes, leave it'));
  expect(mockRecord).toHaveBeenCalledWith(PROPOSAL_ID, {state: 'set-aside'});
  expect(mockConfirmProposal).not.toHaveBeenCalled();
});

test("the screen shows the signed amount, not the station's JSON", async () => {
  mockActivity.data = [
    proposal({counterparty: 'Maria', counterpartyAddress: 'rrn1qmaria', amountCenti: 500}),
  ];
  mockVerified.data = verifiedProposal({sender: 'rrn1qmaria', amountCenti: -2000});
  const r = await renderScreen();

  expect(hasText(r, 'rrn1qmaria is asking you to pay')).toBe(true);
  expect(hasText(r, 'is paying you')).toBe(false);
  expect(hasText(r, '5.00')).toBe(false);
  await press(button(r, 'Pay 20.00'));
  expect(mockConfirmProposal).toHaveBeenCalledWith(mockVerified.data);
  expect(mockConfirmProposal.mock.calls[0][0].id).toBe(PROPOSAL_ID);
});

test('no verifiable record, no confirm button', async () => {
  for (const error of [
    new Error('method not found: signed_record'),
    new RecordUnverifiedError('IdMismatch'),
  ]) {
    mockVerified = {data: undefined, isError: true, error};
    const r = await renderScreen();
    expect(hasText(r, 'This couldn’t be checked')).toBe(true);
    expect(hasText(r, 'Ask your operator to update the station.')).toBe(true);
    expect(buttons(r, 'All good — I received this')).toHaveLength(0);
    expect(buttons(r, 'Pay')).toHaveLength(0);
    act(() => r.unmount());
  }
  expect(mockConfirmProposal).not.toHaveBeenCalled();
});

test('while the record is being checked, confirm is disabled', async () => {
  mockVerified = {data: undefined, isError: false, error: null};
  const r = await renderScreen();
  expect(hasText(r, 'Checking the signed proposal')).toBe(true);
  expect(buttons(r, 'All good — I received this')).toHaveLength(0);
  const checking = button(r, 'Checking…');
  expect(checking.props.accessibilityState.disabled).toBe(true);
  await press(checking);
  expect(mockConfirmProposal).not.toHaveBeenCalled();
});

test('a proposal addressed to someone else is not confirmable', async () => {
  mockVerified.data = verifiedProposal({receiver: 'rrn1qsomeoneelse'});
  const r = await renderScreen();
  expect(hasText(r, 'addressed to someone else')).toBe(true);
  expect(buttons(r, 'All good — I received this')).toHaveLength(0);
  expect(mockConfirmProposal).not.toHaveBeenCalled();
});

test('after confirming, the note is quoted apart from the amount', async () => {
  const memo = 'seed\u2029share\u202E';
  mockVerified.data = verifiedProposal({amountCenti: -2000, memo});
  const r = await renderScreen();
  await press(button(r, 'Pay 20.00'));

  const nodes = r.root
    .findAll(n => (n.type as unknown as string) === 'Text')
    .map(textOf);
  expect(nodes).toContain('You signed to pay 20.00 to rrn1qvalley.');
  expect(nodes).toContain('“\u2068seed share\u2069”');
});
