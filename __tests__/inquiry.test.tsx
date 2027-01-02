/**
 * @format
 *
 * The inquiry thread screen (T1.7.4): rendering the conversation and offers, and
 * the moves with real logic behind them. The model is "the provider grants the
 * inquiry": only the provider accepts, and only the buyer's standing offer — so
 * the buyer never sees Accept, and a provider who has countered waits for the
 * buyer to re-offer. Declining is scoped to the viewer's side (the buyer
 * withdraws, the provider declines). The hooks are mocked so the test drives the
 * screen's own reasoning, not the network.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {Inquiry} from '../src/screens/main/Inquiry';
import {clearDrafts} from '../src/ledger/drafts';
import {ThemeProvider} from '../src/theme';
import type {
  StationContractRow,
  StationInquiryThread,
  StationListingDetail,
  StationReputationBand,
} from '../src/network/StationClient';
import {asWriteError} from '../src/ledger/useLedger';
import {deadlineLabel} from '../src/ledger/format';
import {StationClientError} from '../src/network/StationClient';

const lost = () =>
  asWriteError(Object.assign(new StationClientError('unreachable', 'Aborted'), {writeAttempted: true}));

jest.mock('../src/marketplace/useInquiryNews', () => ({
  useMarkInquirySeen: () => {},
  useUnreadInquiries: () => new Set(),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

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

const mockThread: {data?: StationInquiryThread; isLoading: boolean; isError: boolean; error: Error | null} = {
  data: undefined,
  isLoading: false,
  isError: false,
  error: null,
};

const mockSend = jest.fn(
  async (_args: {inquiryId: string; body: string; counterOfferCenti: number | null}) =>
    ({ok: true}) as const,
);
const mockClose = jest.fn(
  async (_args: {inquiryId: string; outcome: unknown}) => ({ok: true}) as const,
);
const mockCreateContract = jest.fn(
  async (_args: {
    inquiryId: string;
    listingId: string;
    providerAddress: string;
    terms: unknown;
  }) => ({ok: true, contractId: 'c1'}) as const,
);
const mockMyContracts: {data: StationContractRow[]} = {data: []};
let mockListing: {data?: Partial<StationListingDetail>; isError: boolean} = {isError: false};
let mockBand: {data?: Partial<StationReputationBand>; isError: boolean} = {isError: false};
jest.mock('../src/marketplace', () => ({
  ...jest.requireActual('../src/marketplace'),
  useInquiryThread: () => mockThread,
  useSendInquiryMessage: () => mockSend,
  useCloseInquiry: () => mockClose,
  useCreateContract: () => mockCreateContract,
  useMyContracts: () => mockMyContracts,
  useListingDetail: () => mockListing,
  useReputationBand: () => mockBand,
}));

const BUYER = 'rrn1qbuyeraaaaaaaaaaaaaaaaaaaaaaaa';
const PROVIDER = 'rrn1qproviderbbbbbbbbbbbbbbbbbbbb';
const mockSession: {wallet: {address: string} | null} = {wallet: {address: BUYER}};
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => mockSession,
}));

// The Agreed settle action reaches into the ledger to send the payment and to
// check (by the inquiry's memo) whether one already exists. Real `inquiryMemo`
// and formatters come through; the two hooks are stubbed.
const mockSettle = jest.fn(
  async (_args: {
    inquiryId: string;
    listingTitle: string;
    providerAddress: string;
    amountCenti: number;
    listingIdHex: string;
    checking?: {stationAddress: string; id: string};
  }): Promise<{
    ok: boolean;
    id?: string;
    error?: string;
    message?: string;
    unanswered?: {stationAddress: string; id: string};
  }> => ({ok: true, id: 'tx1'}),
);
const mockActivity: {data: {id?: string; memo?: string; state: string}[]} = {data: []};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useSettleAgreement: () => mockSettle,
  useActivity: () => mockActivity,
}));

const NOW = 1_800_000_000;

function thread(overrides: Partial<StationInquiryThread> = {}): StationInquiryThread {
  return {
    inquiry_id: 'iq1',
    listing_id: 'l1',
    listing_title: 'Barn raising',
    listed_amount_centi: 4500,
    negotiable: true,
    buyer: BUYER,
    provider: PROVIDER,
    initial_message: 'Interested — could you do it next week?',
    initial_offer_centi: 4000,
    opened_at: NOW,
    messages: [{sender: PROVIDER, body: 'I can do 43', counter_offer_centi: 4300, sent_at: NOW + 5}],
    state: 'open',
    last_activity_at: NOW + 5,
    ...overrides,
  };
}

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;
let current: Renderer | undefined;

function screen(nav: Record<string, unknown> = {}) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <Inquiry
          navigation={{navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), ...nav} as any}
          route={{params: {inquiryId: 'iq1'}} as any}
        />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

async function render(nav: Record<string, unknown> = {}): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(screen(nav));
  });
  current = r;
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
const findButton = (r: Renderer, name: string): Instance | undefined =>
  r.root.findAll(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  )[0];
const input = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityLabel === label && n.props.onChangeText !== undefined);
async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}
async function type(node: Instance, value: string): Promise<void> {
  await act(async () => {
    node.props.onChangeText?.(value);
  });
}

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
});
beforeEach(() => {
  clearDrafts();
  jest.clearAllMocks();
  mockThread.data = thread();
  mockThread.isLoading = false;
  mockThread.isError = false;
  mockThread.error = null;
  mockSession.wallet = {address: BUYER};
  mockActivity.data = [];
  mockMyContracts.data = [];
  mockListing = {isError: false};
  mockBand = {isError: false};
});

/** A weekly recurring block, as the station carries it on an agreed thread. */
const recurring = {
  frequency: 'weekly' as const,
  period_secs: 604_800,
  duration_periods: 4,
  notice_period_days: 7,
  early_termination_penalty_centi: 500,
};

// The first test to render pays for transforming React Native when Jest's cache
// is empty, as on every CI run. That has taken over 5 s on a slow runner; the
// same test takes under 100 ms once the files are cached.
test('the buyer sets up a recurring contract instead of a one-off payment', async () => {
  mockSession.wallet = {address: BUYER};
  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    closed_at: NOW + 100,
    listing_recurring: recurring,
  });
  const replace = jest.fn();
  const r = await render({replace});
  // A recurring agreement is a contract, not a single payment.
  expect(findButton(r, 'Send 43.00 payment')).toBeUndefined();
  await press(button(r, 'Set up recurring contract'));
  expect(mockCreateContract).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    listingId: 'l1',
    providerAddress: PROVIDER,
    terms: {
      frequency: {unit: 'weekly'},
      durationPeriods: 4,
      commonsPerPeriodCenti: 4300,
      performanceMetrics: {},
      noticePeriodDays: 7,
      earlyTerminationPenaltyCenti: 500,
    },
  });
  expect(replace).toHaveBeenCalledWith('Contract', {contractId: 'c1'});
}, 15_000);

test('an agreed recurring inquiry already under contract links to it', async () => {
  mockSession.wallet = {address: BUYER};
  mockMyContracts.data = [
    {
      contract_id: 'c9',
      inquiry_id: 'iq1',
      listing_title: 'Barn raising',
      role: 'buyer',
      counterparty: PROVIDER,
      state: 'active',
      commons_per_period_centi: 4300,
      periods_charged: 1,
      periods_remaining: 3,
      started_at: NOW,
    },
  ];
  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    listing_recurring: recurring,
  });
  const navigate = jest.fn();
  const r = await render({navigate});
  expect(findButton(r, 'Set up recurring contract')).toBeUndefined();
  expect(hasText(r, 'Recurring contract active')).toBe(true);
  await press(button(r, 'View contract'));
  expect(navigate).toHaveBeenCalledWith('Contract', {contractId: 'c9'});
});

test('renders the conversation and the offers on the table', async () => {
  const r = await render();
  expect(hasText(r, 'Barn raising')).toBe(true);
  expect(hasText(r, 'Interested — could you do it next week?')).toBe(true);
  expect(hasText(r, 'I can do 43')).toBe(true);
  // Opening offer and the counter both appear in the stepped bar.
  expect(hasText(r, '40.00')).toBe(true);
  expect(hasText(r, '43.00')).toBe(true);
});

test('the provider accepts the buyer’s standing offer', async () => {
  mockSession.wallet = {address: PROVIDER};
  // The buyer's opening 40.00 is on the table (no provider counter).
  mockThread.data = thread({messages: []});
  const r = await render();
  await press(button(r, 'Accept 40.00'));
  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'agreed', finalPriceCenti: 4000},
  });
});

test('the provider accepts a fixed-price inquiry at the listed price', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({negotiable: false, initial_offer_centi: undefined, messages: []});
  const r = await render();
  await press(button(r, 'Accept 45.00'));
  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'agreed', finalPriceCenti: 4500},
  });
});

test('the buyer never sees Accept — the provider grants the inquiry', async () => {
  mockSession.wallet = {address: BUYER};
  // The buyer's own offer is on the table; still no Accept for them.
  mockThread.data = thread({messages: []});
  const r = await render();
  expect(findButton(r, 'Accept')).toBeUndefined();
  expect(hasText(r, 'The provider will accept or decline your inquiry')).toBe(true);
});

test('the provider cannot accept their own counter — they wait for the buyer', async () => {
  mockSession.wallet = {address: PROVIDER};
  // Default thread: the last offer on the table is the provider's 43.00 counter.
  const r = await render();
  expect(findButton(r, 'Accept')).toBeUndefined();
  expect(hasText(r, 'Waiting for the buyer')).toBe(true);
});

test('declining is scoped to the viewer’s side — the buyer withdraws, the provider declines', async () => {
  mockSession.wallet = {address: BUYER};
  const r = await render();
  await press(button(r, 'Withdraw'));
  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'declined_by_buyer'},
  });

  jest.clearAllMocks();
  mockSession.wallet = {address: PROVIDER};
  const r2 = await render();
  await press(button(r2, 'Decline'));
  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'declined_by_seller'},
  });
});

test('sending a message forwards the body and parsed counter-offer', async () => {
  const r = await render();
  await type(input(r, 'Message'), 'How about a Tuesday?');
  await type(input(r, 'Counter-offer (optional)'), '4.20');
  await press(button(r, 'Send'));
  expect(mockSend).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    body: 'How about a Tuesday?',
    counterOfferCenti: 420,
  });
});

test('the whole address of who is paid is shown above the one-tap payment', async () => {
  mockNicknames.saved = {[PROVIDER]: 'Maria'};
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 4300});
  const r = await render();
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  expect(addressAboveButton(r, 'Send 43.00 payment')).toBe(PROVIDER);
});

test('and above the signature that authorizes a recurring charge', async () => {
  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    listing_recurring: recurring,
  });
  const r = await render();
  expect(addressAboveButton(r, 'Set up recurring contract')).toBe(PROVIDER);
});

test('the buyer settles an agreed inquiry with a one-tap payment', async () => {
  mockSession.wallet = {address: BUYER};
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 4300, closed_at: NOW + 100});
  const r = await render();
  await press(button(r, 'Send 43.00 payment'));
  expect(mockSettle).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    listingTitle: 'Barn raising',
    providerAddress: PROVIDER,
    amountCenti: 4300,
    listingIdHex: 'l1',
  });
});

test('an unanswered payment offers to check again', async () => {
  mockSession.wallet = {address: BUYER};
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 4300, closed_at: NOW + 100});
  const unanswered = {stationAddress: 'rrn1station', id: 'tx1'};
  mockSettle.mockResolvedValueOnce({...lost(), unanswered});
  const r = await render();
  await press(button(r, 'Send 43.00 payment'));
  expect(hasText(r, 'may have gone through')).toBe(true);
  // The check succeeds, and the activity refresh brings nothing back.
  await press(button(r, 'Check again'));
  expect(mockSettle).toHaveBeenLastCalledWith(expect.objectContaining({checking: unanswered}));
  expect(hasText(r, 'Payment sent')).toBe(true);
  expect(findButton(r, 'Check again')).toBeUndefined();

  // Cancelled later: the screen offers a new payment, not a check.
  mockActivity.data = [{id: 'tx1', state: 'cancelled'}];
  await act(async () => {
    mockThread.data = {...mockThread.data!};
    r.update(screen());
  });
  expect(findButton(r, 'Send 43.00 payment')).toBeDefined();
});

test('the settle button is withheld once a payment for the inquiry exists', async () => {
  mockSession.wallet = {address: BUYER};
  mockActivity.data = [{memo: 'Barn raising · #iq1', state: 'pending'}]; // matches inquiryMemo('iq1','Barn raising')
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 4300});
  const r = await render();
  expect(findButton(r, 'Send 43.00 payment')).toBeUndefined();
  expect(hasText(r, 'Payment sent')).toBe(true);
});

test('the provider is not asked to pay on an agreed inquiry', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 4300});
  const r = await render();
  expect(findButton(r, 'Send 43.00 payment')).toBeUndefined();
});

test('a closed inquiry shows the outcome and no composer', async () => {
  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    closed_at: NOW + 100,
  });
  const r = await render();
  expect(hasText(r, 'You agreed on a price')).toBe(true);
  // No composer on a closed thread: no reply field and no decline/withdraw. (The
  // buyer's "Send … payment" settle action is a separate, expected control.)
  const replyFields = r.root.findAll(
    n => n.props.accessibilityLabel === 'Message' && n.props.onChangeText !== undefined,
  );
  expect(replyFields).toHaveLength(0);
  expect(findButton(r, 'Decline')).toBeUndefined();
  expect(findButton(r, 'Withdraw')).toBeUndefined();
});

// --- signs: an amount beside an action keeps its minus ------------------------

test('a negative offer is never shown as a positive Accept', async () => {
  // A Goods listing (priced above zero) whose buyer offered below zero: accepting
  // would bind the provider to pay. The provider must not see "Accept 20.00".
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({listed_amount_centi: 2500, initial_offer_centi: -2000, messages: []});
  const r = await render();
  const accepts = r.root.findAll(
    n => n.props.accessibilityRole === 'button' && textOf(n).includes('Accept'),
  );
  expect(accepts.filter(n => textOf(n).includes('Accept 20.00'))).toHaveLength(0);
  expect(accepts).toHaveLength(0);
  expect(hasText(r, 'below zero on a listing that isn’t a subsidy')).toBe(true);
  // The provider can still decline.
  expect(findButton(r, 'Decline')).toBeDefined();
});

test('a subsidy listing accepts a negative offer with its sign', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({listed_amount_centi: -500, initial_offer_centi: -300, messages: []});
  const r = await render();
  await press(button(r, 'Accept −3.00'));
  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'agreed', finalPriceCenti: -300},
  });
});

test('the agreed banner and recurring card keep the sign', async () => {
  mockThread.data = thread({
    listed_amount_centi: -500,
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: -300,
  });
  const r = await render();
  expect(hasText(r, 'Both sides agreed at −3.00')).toBe(true);

  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    listing_recurring: recurring,
  });
  const r2 = await render();
  expect(hasText(r2, 'You’ll be charged 43.00 per week')).toBe(true);
});

test('a negative agreed price on a subsidy offers Request, not Send', async () => {
  mockSession.wallet = {address: BUYER};
  mockThread.data = thread({
    listed_amount_centi: -500,
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: -300,
  });
  const r = await render();
  expect(
    r.root.findAll(n => n.props.accessibilityRole === 'button' && textOf(n).includes('Send')),
  ).toHaveLength(0);
  await press(button(r, 'Request 3.00 from the provider'));
  // The same settle call — a negative proposal is the request.
  expect(mockSettle).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    listingTitle: 'Barn raising',
    providerAddress: PROVIDER,
    amountCenti: -300,
    listingIdHex: 'l1',
  });

  mockActivity.data = [{memo: 'Barn raising · #iq1', state: 'pending'}];
  const r2 = await render();
  expect(hasText(r2, 'Request sent')).toBe(true);
  expect(hasText(r2, 'You requested 3.00, pending the provider’s confirmation')).toBe(true);
});

test('an agreed price of zero offers nothing to pay', async () => {
  mockSession.wallet = {address: BUYER};
  mockThread.data = thread({state: 'closed', outcome: 'agreed', final_price_centi: 0});
  const r = await render();
  expect(
    r.root.findAll(
      n =>
        n.props.accessibilityRole === 'button' &&
        (textOf(n).includes('Send') || textOf(n).includes('Request')),
    ),
  ).toHaveLength(0);
  expect(hasText(r, 'Agreed at no charge — nothing to pay.')).toBe(true);
});

test('a zero or negative per-period price offers no recurring contract', async () => {
  mockSession.wallet = {address: BUYER};
  for (const price of [0, -300]) {
    mockThread.data = thread({
      listed_amount_centi: -500,
      state: 'closed',
      outcome: 'agreed',
      final_price_centi: price,
      listing_recurring: recurring,
    });
    const r = await render();
    expect(findButton(r, 'Set up recurring contract')).toBeUndefined();
    expect(hasText(r, 'a recurring charge must be above zero')).toBe(true);
  }
});

test('a counter-offer below zero is refused on a listing that isn’t a subsidy', async () => {
  const r = await render();
  await type(input(r, 'Counter-offer (optional)'), '-4');
  expect(hasText(r, 'Offers on this listing can’t be negative.')).toBe(true);
  expect(button(r, 'Send').props.accessibilityState?.disabled).toBe(true);
});

test('the example counter-offer on a four-figure price can be typed back', async () => {
  mockThread.data = thread({listed_amount_centi: 123400, negotiable: true});
  const r = await render();
  const offer = input(r, 'Counter-offer (optional)');
  await type(offer, offer.props.placeholder.replace('e.g. ', ''));
  await press(button(r, 'Send'));
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({counterOfferCenti: 123400}));
});

test('a message past 4 KB is stopped at the field', async () => {
  const r = await render();
  await type(input(r, 'Message'), 'é'.repeat(2048));
  expect(hasText(r, 'too long')).toBe(false);

  await type(input(r, 'Message'), 'é'.repeat(2049));
  expect(hasText(r, 'Your message is too long. Shorten it.')).toBe(true);
  expect(button(r, 'Send').props.accessibilityState?.disabled).toBe(true);
});

test.each([
  ['an unknown inquiry', new StationClientError('method-error', 'no', -32602), 'isn’t yours to see'],
  ['a station fault', new StationClientError('method-error', 'no', -32603), 'Your station had a problem'],
  ['a reply it cannot check', new StationClientError('unverified', 'no'), 'reply couldn’t be checked'],
  ['no connection', new StationClientError('unreachable', 'no'), 'Can’t reach your station'],
])('a thread that fails to load for %s says so', async (_label, error, says) => {
  mockThread.data = undefined;
  mockThread.isError = true;
  mockThread.error = error;
  const r = await render();
  expect(hasText(r, says)).toBe(true);
  expect(hasText(r, 'isn’t yours to see')).toBe(says === 'isn’t yours to see');
});

const fixedAtFive = () =>
  thread({listed_amount_centi: 500, negotiable: false, initial_offer_centi: undefined, messages: []});
const listingSays = (amount_centi: number, over: Partial<StationListingDetail> = {}) => ({
  isError: false,
  data: {state: 'active' as const, amount_centi, ...over},
});
const ADVICE = 'Withdraw and ask again to get it.';

test('a buyer is told that the listing now says less', async () => {
  mockThread.data = fixedAtFive();
  mockListing = listingSays(400);
  const r = await render();
  expect(hasText(r, `This listing now says 4.00. ${ADVICE}`)).toBe(true);
});

test.each([
  ['says the same', listingSays(500)],
  ['says more', listingSays(600)],
  ['is closed', listingSays(400, {state: 'closed'})],
  ['could not be read again', {...listingSays(400), isError: true}],
])('nothing is said when the listing %s', async (_, listing) => {
  mockThread.data = fixedAtFive();
  mockListing = listing;
  const r = await render();
  expect(hasText(r, 'This listing now says')).toBe(false);
});

test('a buyer whose own offer is lower still is not told to ask again', async () => {
  mockThread.data = thread({listed_amount_centi: 500, initial_offer_centi: 300, messages: []});
  mockListing = listingSays(400);
  const r = await render();
  expect(hasText(r, 'This listing now says')).toBe(false);
});

test('a buyer who could not ask again is not told to withdraw', async () => {
  mockThread.data = fixedAtFive();
  mockListing = listingSays(400, {viewer_eligible: {eligible: false, unmet: 'too low'}});
  const r = await render();
  expect(hasText(r, 'This listing now says 4.00')).toBe(true);
  expect(hasText(r, ADVICE)).toBe(false);
});

test('the provider is shown the buyer’s standing beside Accept', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({messages: []});
  mockBand = {isError: false, data: {band: 'Trusted'}};
  const r = await render();
  expect(hasText(r, 'The buyer’s standing now')).toBe(true);
  expect(hasText(r, 'Trusted')).toBe(true);
});

test('a standing that cannot be read is said, and Accept stays', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = thread({messages: []});
  mockBand = {isError: true, data: {band: 'Trusted'}};
  const r = await render();
  expect(hasText(r, 'Couldn’t read the buyer’s standing.')).toBe(true);
  expect(hasText(r, 'Trusted')).toBe(false);
  expect(findButton(r, 'Accept 40.00')).toBeDefined();
});

test.each([
  [500, true],
  [0, false],
])('the set-up card names an early-exit fee of %i', async (fee, named) => {
  mockThread.data = thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    listing_recurring: {...recurring, early_termination_penalty_centi: fee},
  });
  const r = await render();
  expect(hasText(r, 'If you end it early, you pay the provider a 5.00 early-exit fee.')).toBe(named);
  expect(hasText(r, 'early-exit fee')).toBe(named);
});

const seconds = () => Math.floor(Date.now() / 1000);

const agreedRecurring = (sign_up_by: number, over: Partial<StationInquiryThread> = {}) =>
  thread({
    state: 'closed',
    outcome: 'agreed',
    final_price_centi: 4300,
    listing_recurring: recurring,
    sign_up_by,
    ...over,
  });

const PASSED = 'The time to sign up has passed.';

test('the buyer is told by when to sign up', async () => {
  const by = seconds() + 3600;
  mockThread.data = agreedRecurring(by);
  const r = await render();
  expect(hasText(r, `Sign up by ${deadlineLabel(by)}.`)).toBe(true);
  expect(findButton(r, 'Set up recurring contract')).toBeDefined();
});

test('a buyer who is late is offered no sign-up', async () => {
  mockThread.data = agreedRecurring(seconds() - 60);
  const r = await render();
  expect(hasText(r, `${PASSED} Ask the seller again.`)).toBe(true);
  expect(findButton(r, 'Set up recurring contract')).toBeUndefined();
});

test('the sign-up goes when its time passes with the screen open', async () => {
  jest.useFakeTimers();
  try {
    mockThread.data = agreedRecurring(seconds() + 30);
    const r = await render();
    expect(findButton(r, 'Set up recurring contract')).toBeDefined();

    await act(async () => {
      jest.advanceTimersByTime(32_000);
    });

    expect(findButton(r, 'Set up recurring contract')).toBeUndefined();
    expect(hasText(r, PASSED)).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test('the seller sees the date and takes the yes back on a second tap', async () => {
  mockSession.wallet = {address: PROVIDER};
  const by = seconds() + 3600;
  mockThread.data = agreedRecurring(by);
  const r = await render();
  expect(hasText(r, `The buyer can sign up by ${deadlineLabel(by)}.`)).toBe(true);

  await press(button(r, 'Take back my yes'));
  expect(mockClose).not.toHaveBeenCalled();
  await press(button(r, 'Take it back'));

  expect(mockClose).toHaveBeenCalledWith({
    inquiryId: 'iq1',
    outcome: {kind: 'declined_by_seller'},
    takingBack: true,
  });
});

test('the seller can still take back a yes the buyer is too late for', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = agreedRecurring(seconds() - 60);
  const r = await render();
  expect(hasText(r, PASSED)).toBe(true);
  expect(hasText(r, 'Ask the seller again')).toBe(false);
  expect(findButton(r, 'Take back my yes')).toBeDefined();
});

test('with no date from the station the thread is as before', async () => {
  mockSession.wallet = {address: PROVIDER};
  mockThread.data = agreedRecurring(0, {sign_up_by: undefined});
  const r = await render();
  expect(findButton(r, 'Take back my yes')).toBeUndefined();
  expect(hasText(r, 'sign up by')).toBe(false);
});

test.each([
  [BUYER, 'The seller took back their yes'],
  [PROVIDER, 'You took back your yes'],
])('a yes taken back is said to %s', async (viewer, title) => {
  mockSession.wallet = {address: viewer};
  mockThread.data = thread({
    state: 'closed',
    outcome: 'declined_by_seller',
    listing_recurring: recurring,
    yes_taken_back_at: NOW + 50,
  });
  const r = await render();
  expect(hasText(r, title)).toBe(true);
  expect(hasText(r, 'Inquiry declined')).toBe(false);
  expect(findButton(r, 'Set up recurring contract')).toBeUndefined();
});

test('a reply being written is there when the thread is opened again', async () => {
  const first = await render();
  await type(input(first, 'Message'), 'How about a Tuesday?');
  act(() => first.unmount());

  const again = await render();
  expect(input(again, 'Message').props.value).toBe('How about a Tuesday?');
});

test('a reply handed to the station is not kept while it is on its way', async () => {
  mockSend.mockReturnValueOnce(new Promise(() => {}));
  const first = await render();
  await type(input(first, 'Message'), 'How about a Tuesday?');
  await press(button(first, 'Send'));
  act(() => first.unmount());

  const again = await render();
  expect(input(again, 'Message').props.value).toBe('');
});

test('an offer kept from before the price was fixed is not sent', async () => {
  const first = await render();
  await type(input(first, 'Message'), 'Saturday?');
  await type(input(first, 'Counter-offer (optional)'), '5');
  act(() => first.unmount());

  mockThread.data = thread({negotiable: false});
  const again = await render();
  await press(button(again, 'Send'));
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({counterOfferCenti: null}));
});
