/**
 * @format
 *
 * The fake station answers a repeat as the station does: a
 * vouch or a message it holds is answered with the record, and a listing or an
 * inquiry it holds is refused with no reason code.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {clearAttempts} from '../src/ledger/attempts';
import {StationClientError} from '../src/network/StationClient';
import {CreateListing} from '../src/screens/main/CreateListing';
import {Inquiry} from '../src/screens/main/Inquiry';
import {ListingDetail} from '../src/screens/main/ListingDetail';
import {Vouch} from '../src/screens/main/Vouch';
import {ThemeProvider} from '../src/theme';

const ME = 'rrn1qme';
const THEM = 'rrn1qthem';

let mockSignatures = 0;
const mockSign = (prefix: string) => {
  const id = `${prefix}-${++mockSignatures}`;
  return {id, payloadBytes: Uint8Array.from(id, c => c.charCodeAt(0)), signature: new Uint8Array()};
};

jest.mock('../src/wallet/vouch', () => ({
  createSignedVouch: async (_w: unknown, _s: string, community: string) => {
    const signed = mockSign('vouch');
    return {...signed, vouchId: signed.id, community};
  },
}));
jest.mock('../src/wallet/listing', () => ({
  ...jest.requireActual('../src/wallet/listing'),
  createSignedListing: async () => {
    const signed = mockSign('listing');
    return {...signed, listingId: signed.id};
  },
}));
jest.mock('../src/wallet/inquiry', () => ({
  createSignedInquiryOpened: async () => {
    const signed = mockSign('inquiry');
    return {...signed, inquiryId: signed.id};
  },
  createSignedInquiryMessage: async () => mockSign('message'),
}));

const mockStation = {
  stationAddress: 'rrn1station',
  presented: [] as string[],
  held: new Set<string>(),
  loseReplies: 0,

  admit(payload: Uint8Array, repeat: 'answered' | 'refused') {
    const id = String.fromCharCode(...payload);
    this.presented.push(id);
    if (this.held.has(id) && repeat === 'refused') {
      throw Object.assign(new StationClientError('method-error', 'already there', -32602), {
        writeAttempted: true,
      });
    }
    this.held.add(id);
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw Object.assign(new StationClientError('unreachable', 'Aborted'), {
        writeAttempted: true,
      });
    }
    return id;
  },
  heldOf(prefix: string) {
    return [...this.held].filter(id => id.startsWith(prefix));
  },

  async whoami() {
    return {community: 'rrn-phase0'};
  },
  async vouchCounts() {
    return {given: 1, received: 0};
  },
  async submitVouch(payload: Uint8Array) {
    return {vouchId: this.admit(payload, 'answered')};
  },
  async submitListing(payload: Uint8Array) {
    return {listingId: this.admit(payload, 'refused'), oracleTier: 1};
  },
  async myListings() {
    return {listings: this.heldOf('listing').map(listing_id => ({listing_id}))};
  },
  async submitInquiry(payload: Uint8Array) {
    return {inquiryId: this.admit(payload, 'refused')};
  },
  async myInquiries() {
    return {inquiries: this.heldOf('inquiry').map(inquiry_id => ({inquiry_id}))};
  },
  async submitInquiryMessage(payload: Uint8Array) {
    this.admit(payload, 'answered');
    return {inquiryId: 'i1'};
  },
  async marketplaceListing() {
    return {
      listing_id: 'ab'.repeat(32),
      provider: THEM,
      surface: 'services',
      category: 'construction',
      title: 'Barn raising',
      amount_centi: 4500,
      pricing_model: 'negotiable',
      negotiable: true,
      availability: {status: 'available', capacity: null, next_slot: null},
      provider_composite: 2.6,
      provider_band: 'Member',
      created_at: 1,
      expires_at: null,
      community: 'rrn-phase0',
      description: '',
      min_reputation: 0,
      community_member_only: false,
      oracle_tier: 1,
      state: 'active',
      close_reason: null,
      closed_at: null,
      provider_vouches_received: 0,
    };
  },
  async inquiryThread() {
    return {
      inquiry_id: 'i1',
      listing_id: 'l1',
      listing_title: 'Barn raising',
      listed_amount_centi: 4500,
      negotiable: true,
      buyer: ME,
      provider: THEM,
      initial_message: 'hi',
      opened_at: 1,
      messages: [],
      state: 'open',
      last_activity_at: 1,
    };
  },
  async myContracts() {
    return {contracts: []};
  },
  async marketplaceContracts() {
    return {contracts: []};
  },
  async transactions() {
    return {transactions: []};
  },
};

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockStation,
  useActiveStation: () => ({station: {}}),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1qme'}}),
}));
jest.mock('../src/crypto/address', () => ({isValidAddress: () => true}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('../src/wallet/vouchNicknames', () => ({
  ...jest.requireActual('../src/wallet/vouchNicknames'),
  saveVouchNickname: async () => {},
}));

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

const navigation = () => ({navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn()});

let renderer: Renderer;
let queries: QueryClient;

async function render(screen: React.ReactElement): Promise<void> {
  queries = new QueryClient({defaultOptions: {queries: {retry: false}}});
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <QueryClientProvider client={queries}>
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, left: 0, right: 0, bottom: 34},
          }}>
          <ThemeProvider>{screen}</ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  // React Query hands results to its subscribers on the next tick.
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const shows = (text: string) =>
  renderer.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

async function press(name: string): Promise<void> {
  const node = renderer.root.find(
    n =>
      ['button', 'radio'].includes(n.props.accessibilityRole) &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );
  await act(async () => {
    node.props.onPress();
  });
}

const input = (label: string) =>
  renderer.root.find(
    n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function',
  );
async function type(label: string, value: string): Promise<void> {
  await act(async () => {
    input(label).props.onChangeText(value);
  });
}

beforeEach(() => {
  clearAttempts();
  mockSignatures = 0;
  mockStation.presented = [];
  mockStation.held = new Set();
  mockStation.loseReplies = 1;
});

afterEach(() => {
  act(() => renderer.unmount());
  queries.clear();
});

function expectSentOnce(record: string) {
  expect(mockStation.presented).toEqual([record, record]);
  expect(mockSignatures).toBe(1);
  expect([...mockStation.held]).toEqual([record]);
}

test('vouching again after a lost reply records one vouch', async () => {
  await render(<Vouch navigation={navigation() as any} route={{} as any} />);
  await type('Vouch for', THEM);
  await press('Continue');
  await type('Your statement', 'I know them');
  await press('Review vouch');

  await press('Sign & vouch');
  expect(shows('may have gone through')).toBe(true);
  await press('Sign & vouch');

  expectSentOnce('vouch-1');
  expect(shows('Vouch recorded')).toBe(true);
});

test('publishing again after a lost reply publishes one listing', async () => {
  const nav = navigation();
  await render(<CreateListing navigation={nav as any} route={{params: undefined} as any} />);
  await press('Services');
  await press('Continue');
  await type('Title', 'Maths tutoring');
  await press('Continue');
  await press('Education');
  await press('Continue');
  await type('Amount', '8.00');
  await press('Continue');
  await press('Continue');
  await press('Continue');

  await press('Publish listing');
  expect(shows('may have gone through')).toBe(true);
  await press('Publish listing');

  expectSentOnce('listing-1');
  expect(nav.goBack).toHaveBeenCalled();
});

test('inquiring again after a lost reply opens one inquiry', async () => {
  const nav = navigation();
  await render(
    <ListingDetail
      navigation={nav as any}
      route={{params: {listingId: 'ab'.repeat(32)}} as any}
    />,
  );
  await press('Inquire');
  await type('Your message', 'Is this still on?');

  await press('Send inquiry');
  expect(shows('may have gone through')).toBe(true);
  await press('Send inquiry');

  expectSentOnce('inquiry-1');
  expect(nav.replace).toHaveBeenCalledWith('Inquiry', {inquiryId: 'inquiry-1'});
});

test('sending again after a lost reply sends one message', async () => {
  await render(
    <Inquiry navigation={navigation() as any} route={{params: {inquiryId: 'i1'}} as any} />,
  );
  await type('Message', 'Saturday works');

  await press('Send');
  expect(shows('may have gone through')).toBe(true);
  await press('Send');

  expectSentOnce('message-1');
  expect(input('Message').props.value).toBe('');
  expect(shows('may have gone through')).toBe(false);
  expect(shows('the same message as your earlier try, so it was sent only once')).toBe(true);

  await type('Message', 'Saturday works');
  await press('Send');
  expect(mockStation.presented).toEqual(['message-1', 'message-1', 'message-2']);
  expect(shows('sent only once')).toBe(false);
});
