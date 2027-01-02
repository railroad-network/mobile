/**
 * @format
 *
 * Listing detail (T1.7.1). Drives the real screen over a mocked detail hook and
 * asserts the behaviours that matter: an active listing shows its description,
 * availability, provider band + vouching context, stated requirements, and the
 * Inquire CTA; a closed/expired listing keeps its detail but loses the CTA and
 * says why; and a load failure distinguishes a missing listing from an
 * unreachable station. When the viewer is the provider (T1.7.2), the CTA is
 * Close listing rather than Inquire.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {ListingDetail} from '../src/screens/main/ListingDetail';
import {clearDrafts} from '../src/ledger/drafts';
import {StationClientError, type StationListingDetail} from '../src/network/StationClient';

const detail: {data?: StationListingDetail; isLoading: boolean; isError: boolean; error: Error | null} = {
  isLoading: false,
  isError: false,
  error: null,
};

const mockClose = jest.fn(async (_id: string) => ({ok: true}) as const);
const mockOpenInquiry = jest.fn(
  async (_args: {listingId: string; message: string; offerCenti: number | null}) =>
    ({ok: true, inquiryId: 'iq-1'}) as const,
);
jest.mock('../src/marketplace', () => ({
  ...jest.requireActual('../src/marketplace'),
  useListingDetail: () => detail,
  useCloseListing: () => mockClose,
  useOpenInquiry: () => mockOpenInquiry,
}));

// The screen reads the session to tell whether the viewer is the provider.
const session: {wallet: {address: string} | null} = {wallet: null};
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => session,
}));

const PROVIDER = 'rrn1qprovideraaaaaaaaaaaaaaaaaaaa';

function listing(overrides: Partial<StationListingDetail> = {}): StationListingDetail {
  return {
    listing_id: 'abc123',
    provider: PROVIDER,
    surface: 'services',
    category: 'construction',
    title: 'Barn raising',
    amount_centi: 4500,
    pricing_model: 'negotiable',
    negotiable: true,
    availability: {status: 'available', capacity: null, next_slot: Math.floor(Date.now() / 1000) + 86400},
    provider_composite: 2.6,
    provider_band: 'Member',
    created_at: Math.floor(Date.now() / 1000) - 3600,
    expires_at: null,
    community: 'Cedar Valley',
    description: 'A full day of framing labour, tools included.',
    min_reputation: 1.5,
    community_member_only: true,
    oracle_tier: 2,
    state: 'active',
    close_reason: null,
    closed_at: null,
    provider_vouches_received: 3,
    ...overrides,
  };
}

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

let current: Renderer | undefined;

async function renderDetail(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <ListingDetail navigation={navigation} route={{params: {listingId: 'abc123'}} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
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
const findButton = (r: Renderer, name: string): Instance | undefined =>
  r.root.findAll(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  )[0];
async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
}

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  clearDrafts();
  jest.clearAllMocks();
  detail.data = listing();
  detail.isLoading = false;
  detail.isError = false;
  detail.error = null;
  session.wallet = null; // a non-provider viewer unless a test says otherwise
});

test('renders the full listing', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'Barn raising')).toBe(true);
  expect(hasText(r, 'A full day of framing labour')).toBe(true);
  expect(hasText(r, '45.00')).toBe(true); // price
  expect(hasText(r, 'Negotiable')).toBe(true);
  expect(hasText(r, 'Construction')).toBe(true);
});

test('a recurring service listing shows its standing terms and a cadence badge', async () => {
  detail.data = listing({
    recurring: {
      frequency: 'weekly',
      period_secs: 604_800,
      duration_periods: 4,
      notice_period_days: 7,
      early_termination_penalty_centi: 500,
    },
  });
  const r = await renderDetail();
  expect(hasText(r, 'Recurring service')).toBe(true);
  expect(hasText(r, 'Weekly')).toBe(true);
  expect(hasText(r, '45.00 per week, for 4 periods')).toBe(true);
  expect(hasText(r, '7 days’ notice')).toBe(true);
});

test('shows the provider band and vouching context', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'Member')).toBe(true);
  expect(hasText(r, '3 members have vouched for them')).toBe(true);
  expect(hasText(r, 'Cedar Valley')).toBe(true);
});

test('shows the provider’s stated requirements', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'at least 1.50')).toBe(true);
  expect(hasText(r, 'A member of \u2068Cedar Valley\u2069')).toBe(true);
});

test('the Inquire CTA opens a composer and sends an inquiry into its thread', async () => {
  const navigation = nav();
  const r = await renderDetail(navigation);
  await press(button(r, 'Inquire')); // reveal the composer
  expect(findButton(r, 'Send inquiry')).toBeDefined();

  await press(button(r, 'Send inquiry'));
  expect(mockOpenInquiry).toHaveBeenCalledWith({
    listingId: 'abc123',
    message: '',
    offerCenti: null,
  });
  // On success it drops the member into the thread (replace, so Back returns to
  // the listing, not the spent compose form).
  expect(navigation.replace).toHaveBeenCalledWith('Inquiry', {inquiryId: 'iq-1'});
});

test('the Inquire CTA is disabled with the reason when the member is ineligible', async () => {
  detail.data = listing({
    viewer_eligible: {eligible: false, unmet: 'listing requires reputation 2, but yours is 0'},
  });
  const r = await renderDetail();
  expect(hasText(r, 'listing requires reputation 2, but yours is 0')).toBe(true);
  expect(button(r, 'Inquire').props.disabled).toBe(true);
});

test('the provider’s own listing offers Close listing instead of Inquire', async () => {
  session.wallet = {address: PROVIDER};
  const navigation = nav();
  const r = await renderDetail(navigation);
  expect(findButton(r, 'Inquire')).toBeUndefined();

  // It reads plainly as yours: the owner marker leads, the "Offered by [your own
  // address]" panel is dropped, and Edit/Close sit under a Manage heading.
  expect(hasText(r, 'Your listing')).toBe(true);
  expect(hasText(r, 'Manage this listing')).toBe(true);
  expect(hasText(r, 'Offered by')).toBe(false);

  // Edit routes back into the listing form in edit mode, on this listing.
  await press(button(r, 'Edit listing'));
  expect(navigation.navigate).toHaveBeenCalledWith('CreateListing', {
    editListingId: 'abc123',
  });

  await press(button(r, 'Close listing')); // reveal the inline confirm
  expect(findButton(r, 'Keep it')).toBeDefined(); // the stacked way-out appears
  expect(findButton(r, 'Close listing')).toBeUndefined(); // trigger label gives way to the confirm label
  await press(button(r, 'Confirm close')); // commit
  expect(mockClose).toHaveBeenCalledWith('abc123');
});

test('another member’s active listing still offers Inquire, not Close', async () => {
  session.wallet = {address: 'rrn1qsomeoneelsebbbbbbbbbbbbbbbbbb'};
  const r = await renderDetail();
  expect(findButton(r, 'Close listing')).toBeUndefined();
  expect(findButton(r, 'Inquire')).toBeDefined();
});

test('a closed listing keeps its detail but withholds the CTA', async () => {
  detail.data = listing({state: 'closed', close_reason: 'provider_closed', closed_at: Math.floor(Date.now() / 1000)});
  const r = await renderDetail();
  expect(hasText(r, 'This listing is closed')).toBe(true);
  expect(hasText(r, 'no longer on offer')).toBe(true);
  expect(findButton(r, 'Inquire')).toBeUndefined();
});

test('an expired listing says so', async () => {
  detail.data = listing({state: 'expired'});
  const r = await renderDetail();
  expect(hasText(r, 'This listing has expired')).toBe(true);
  expect(findButton(r, 'Inquire')).toBeUndefined();
});

test('a Commons freebie reads as Free', async () => {
  detail.data = listing({surface: 'commons', amount_centi: 0, community_member_only: false, min_reputation: 0});
  const r = await renderDetail();
  expect(hasText(r, 'Free')).toBe(true);
});

test('a missing listing reads differently from an unreachable station', async () => {
  detail.data = undefined;
  detail.isError = true;
  detail.error = new StationClientError('method-error', 'no such listing on this station', -32602);
  const r = await renderDetail();
  expect(hasText(r, 'isn’t on your station')).toBe(true);
});

test('a station fault is not called a missing listing', async () => {
  detail.data = undefined;
  detail.isError = true;
  detail.error = new StationClientError('method-error', 'database is locked', -32603);
  const r = await renderDetail();
  expect(hasText(r, 'Your station had a problem. Tell whoever runs it.')).toBe(true);
  expect(hasText(r, 'isn’t on your station')).toBe(false);
});

test('an offline station is named as offline, not as a missing listing', async () => {
  detail.data = undefined;
  detail.isError = true;
  detail.error = new StationClientError('unreachable', 'station unreachable');
  const r = await renderDetail();
  expect(hasText(r, 'Can’t reach your station')).toBe(true);
});

// --- offer entry follows the station's sign rule -------------------------------

async function typeOffer(r: Renderer, value: string): Promise<void> {
  const field = r.root.find(
    n => n.props.accessibilityLabel === 'Your offer (optional)' && n.props.onChangeText !== undefined,
  );
  await act(async () => {
    field.props.onChangeText(value);
  });
}

test('a negative offer on a non-subsidy listing is refused', async () => {
  const r = await renderDetail(nav());
  await press(button(r, 'Inquire'));
  await typeOffer(r, '-20');
  expect(hasText(r, 'Offers on this listing can’t be negative.')).toBe(true);
  expect(button(r, 'Send inquiry').props.accessibilityState?.disabled).toBe(true);
  await press(button(r, 'Send inquiry'));
  expect(mockOpenInquiry).not.toHaveBeenCalled();
});

test('a subsidy listing takes a negative offer with its sign', async () => {
  detail.data = listing({surface: 'commons', amount_centi: -500});
  const r = await renderDetail(nav());
  await press(button(r, 'Inquire'));
  await typeOffer(r, '−3');
  await press(button(r, 'Send inquiry'));
  expect(mockOpenInquiry).toHaveBeenCalledWith({listingId: 'abc123', message: '', offerCenti: -300});
});

test('1e3 and 0x10 are not amounts', async () => {
  const r = await renderDetail(nav());
  await press(button(r, 'Inquire'));
  for (const s of ['1e3', '0x10']) {
    await typeOffer(r, s);
    expect(hasText(r, 'Enter an amount in Commons')).toBe(true);
    expect(button(r, 'Send inquiry').props.accessibilityState?.disabled).toBe(true);
  }
  await typeOffer(r, '4.20');
  await press(button(r, 'Send inquiry'));
  expect(mockOpenInquiry).toHaveBeenCalledWith({listingId: 'abc123', message: '', offerCenti: 420});
});

test('the example offer on a four-figure price can be typed back', async () => {
  detail.data = listing({amount_centi: 123400, negotiable: true});
  const r = await renderDetail(nav());
  await press(button(r, 'Inquire'));
  const offer = r.root.find(n => n.props.accessibilityLabel === 'Your offer (optional)');
  await typeOffer(r, offer.props.placeholder.replace('e.g. ', ''));
  await press(button(r, 'Send inquiry'));
  expect(mockOpenInquiry).toHaveBeenCalledWith({listingId: 'abc123', message: '', offerCenti: 123400});
});

test('an opening message past 4 KB is stopped at the field', async () => {
  const r = await renderDetail();
  await press(button(r, 'Inquire'));
  const message = r.root.find(
    n => n.props.accessibilityLabel === 'Your message' && n.props.onChangeText !== undefined,
  );
  await act(async () => message.props.onChangeText('é'.repeat(2049)));

  expect(hasText(r, 'Your message is too long. Shorten it.')).toBe(true);
  expect(button(r, 'Send inquiry').props.accessibilityState?.disabled).toBe(true);
});

test('a first message being written is there when the listing is opened again', async () => {
  session.wallet = {address: 'rrn1qbuyer'};
  const first = await renderDetail();
  await press(button(first, 'Inquire'));
  const message = (r: Renderer) =>
    r.root.find(n => n.props.accessibilityLabel === 'Your message' && n.props.onChangeText !== undefined);
  await act(async () => message(first).props.onChangeText('Is Saturday free?'));
  act(() => first.unmount());

  const again = await renderDetail();
  expect(message(again).props.value).toBe('Is Saturday free?');
});

test('a cancelled inquiry is not kept', async () => {
  const first = await renderDetail();
  await press(button(first, 'Inquire'));
  const message = (r: Renderer) =>
    r.root.find(n => n.props.accessibilityLabel === 'Your message' && n.props.onChangeText !== undefined);
  await act(async () => message(first).props.onChangeText('Is Saturday free?'));
  await press(button(first, 'Cancel'));
  act(() => first.unmount());

  const again = await renderDetail();
  expect(findButton(again, 'Send inquiry')).toBeUndefined();
});

test('an offer kept from before the price was fixed is not sent', async () => {
  const first = await renderDetail();
  await press(button(first, 'Inquire'));
  const offer = first.root.find(
    n => n.props.accessibilityLabel === 'Your offer (optional)' && n.props.onChangeText !== undefined,
  );
  await act(async () => offer.props.onChangeText('5'));
  act(() => first.unmount());

  detail.data = listing({pricing_model: 'fixed', negotiable: false});
  const again = await renderDetail();
  await press(button(again, 'Send inquiry'));
  expect(mockOpenInquiry).toHaveBeenCalledWith({listingId: 'abc123', message: '', offerCenti: null});
});
