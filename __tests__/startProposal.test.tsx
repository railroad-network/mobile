/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {referenceCanonicalBytes} from '../__mocks__/cborReference';
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import {clearAttempts} from '../src/ledger/attempts';
import {forgetWalletMemory} from '../src/ledger/walletMemory';
import {StationClientError} from '../src/network/StationClient';
import {Governance} from '../src/screens/main/Governance';
import {StartProposal} from '../src/screens/main/StartProposal';
import {ThemeProvider} from '../src/theme';

const ME = 'rrn1qme';
let mockOwn = ME;

const mockStation = {
  stationAddress: 'rrn1station',
  presented: [] as string[],
  held: new Set<string>(),
  loseReplies: 0,
  gate: undefined as Promise<void> | undefined,
  founders: [ME, 'rrn1qben', 'rrn1qchloe'],
  published: true,
  established: 0,
  inGrace: true,
  band: 'New',

  async whoami() {
    return {
      community: 'rrn-phase0',
      bootstrap_in_grace: this.inGrace,
      established_members: this.established,
      grace_threshold: 3,
    };
  },
  async governanceCharter() {
    return {
      published: this.published,
      version: 1,
      charter_hash: 'ab'.repeat(32),
      community_id: 'rrn-phase0',
      founding_principles: [],
      rights_floor: [],
      founders: this.published ? this.founders : [],
      statute_quorum_pct: 30,
      statute_approval_pct: 50,
      deliberation_window_days: 7,
      implementation_delay_days: 7,
      charter_quorum_pct: 50,
      charter_approval_pct: 75,
      cosign_threshold: 3,
    };
  },
  async pendingCharter() {
    return {
      exists: !this.published,
      published: false,
      founders: this.founders,
      signed_founders: this.founders,
    };
  },
  async reputation() {
    if (this.band === 'unread') {
      throw new StationClientError('unreachable', 'Aborted');
    }
    return {band: this.band};
  },
  async governanceProposals() {
    return {proposals: []};
  },
  async governanceStatutes() {
    return {statutes: []};
  },
  async submitGovProposal(payload: Uint8Array) {
    const id = mockDigest(payload);
    this.presented.push(bytesToHex(payload));
    await this.gate;
    const held = this.held.has(id);
    this.held.add(id);
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw Object.assign(new StationClientError('unreachable', 'Aborted'), {
        writeAttempted: true,
      });
    }
    if (held) {
      throw Object.assign(
        new StationClientError('method-error', `proposal ${id} is already on the log`, -32602),
        {writeAttempted: true},
      );
    }
    return {proposalId: id};
  },
  async governanceProposal(id: string) {
    if (!this.held.has(id)) {
      throw new StationClientError('method-error', 'unknown proposal', -32602);
    }
    return {proposal_id: id};
  },
};

function mockDigest(data: Uint8Array): string {
  let h = 7;
  for (const byte of data) {
    h = (h * 31 + byte) % 2147483647;
  }
  return h.toString(16).padStart(64, '0');
}

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockStation,
  useActiveStation: () => ({station: {}}),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({
    wallet: {
      address: mockOwn,
      publicKey: () => ({toBytes: () => new Uint8Array(32)}),
      sign: async () => ({toBytes: () => new Uint8Array(64)}),
    },
  }),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

const navigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  replace: jest.fn(),
  isFocused: () => true,
};
let renderer: Renderer;
let queries: QueryClient;

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });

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
  await settle();
  await settle();
}

const hub = () => render(<Governance navigation={navigation as any} route={{} as any} />);
const form = () => render(<StartProposal navigation={navigation as any} route={{} as any} />);

async function unmount(): Promise<void> {
  await act(async () => {
    renderer.unmount();
  });
  queries.clear();
}

/** An app lock takes the screen away with everything it held. */
const lockApp = unmount;

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const shows = (text: string) =>
  renderer.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

const button = (name: string) =>
  renderer.root.findAll(
    n => n.props.accessibilityRole === 'button' && textOf(n).includes(name),
  )[0];

async function press(name: string): Promise<void> {
  await act(async () => {
    button(name).props.onPress();
  });
  await settle();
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

async function write(title = 'Quiet hours', body = 'No machines after 21:00.'): Promise<void> {
  await type('Title', title);
  await type('Text', body);
}

async function writeAndReview(): Promise<void> {
  await form();
  await write();
  await press('Review');
}

beforeAll(() =>
  registerRrnCryptoFfi({
    canonicalBytes: referenceCanonicalBytes,
    Hash: {of: (data: Uint8Array) => ({toHex: () => mockDigest(data)})},
  } as unknown as RrnCryptoFfi),
);

beforeEach(() => {
  clearAttempts();
  forgetWalletMemory();
  jest.clearAllMocks();
  mockOwn = ME;
  Object.assign(mockStation, {
    presented: [],
    held: new Set<string>(),
    loseReplies: 0,
    gate: undefined,
    founders: [ME, 'rrn1qben', 'rrn1qchloe'],
    published: true,
    established: 0,
    inGrace: true,
    band: 'New',
  });
});

afterEach(unmount);

describe('who is offered it', () => {
  test('a founder in grace opens the form from Governance', async () => {
    await hub();
    await press('Start a proposal');
    expect(navigation.navigate).toHaveBeenCalledWith('StartProposal');
  });

  test('an established member opens it once grace has ended', async () => {
    Object.assign(mockStation, {inGrace: false, established: 5, founders: [], band: 'Member'});
    await hub();
    expect(button('Start a proposal')).toBeDefined();
  });

  test('a member who cannot vote is told why, and offered nothing', async () => {
    mockOwn = 'rrn1qnew';
    await hub();
    expect(button('Start a proposal')).toBeUndefined();
    expect(shows('Only members who can vote here can start a proposal.')).toBe(true);
    expect(shows('For now the founders decide.')).toBe(true);
  });

  test('a founder in grace needs no standing read to be offered it', async () => {
    mockStation.band = 'unread';
    await hub();
    expect(button('Start a proposal')).toBeDefined();
  });

  test('nobody is told no before their standing has been read', async () => {
    mockOwn = 'rrn1qnew';
    mockStation.band = 'unread';
    await hub();
    expect(button('Start a proposal')).toBeUndefined();
    expect(shows('Only members who can vote')).toBe(false);
  });

  test('a founder whose charter is not finished is told that, not that they cannot vote', async () => {
    mockStation.published = false;
    await hub();
    expect(shows('The charter isn’t finished yet.')).toBe(true);
    expect(shows('Only members who can vote')).toBe(false);
    expect(button('Start a proposal')).toBeUndefined();
  });
});

describe('before signing', () => {
  test('the member sees it as others will, and what signing does', async () => {
    await form();
    await write('Quiet\u202E hours', 'First line.\n\nSecond line.');
    await type('Applies to (optional)', 'The yard');
    await press('Review');

    expect(shows('Quiet hours')).toBe(true);
    expect(shows('First line.\n\nSecond line.')).toBe(true);
    expect(shows('Admin rule')).toBe(true);
    expect(shows('The yard')).toBe(true);
    expect(shows('2 co-signers')).toBe(true);
    expect(shows('open for 7 days')).toBe(true);
    expect(shows('starts 7 days after voting closes')).toBe(true);
    expect(shows('You can’t take it back.')).toBe(true);
    expect(mockStation.presented).toEqual([]);
  });

  test('the indentation of a list is shown as it will be signed', async () => {
    await form();
    await write('Quiet hours', '1. Machines\n   - saws\n   - drills');
    await press('Review');
    expect(shows('1. Machines\n   - saws\n   - drills')).toBe(true);
  });

  test.each([
    ['five founders', {founders: [ME, 'b', 'c', 'd', 'e']}, '3 co-signers'],
    ['two founders', {founders: [ME, 'b']}, '1 co-signer '],
    [
      'an established founder among three',
      {established: 1, band: 'Member'},
      '2 co-signers',
    ],
    [
      'an established member who may or may not be one of the two founders',
      {founders: [ME, 'b'], established: 1},
      '1 or 2 co-signers',
    ],
    ['grace over', {inGrace: false, established: 3, founders: [ME], band: 'Member'}, '2 co-signers'],
  ])('with %s it asks for %s', async (_name, community, phrase) => {
    Object.assign(mockStation, community);
    await writeAndReview();
    expect(shows(phrase)).toBe(true);
  });

  test.each([
    ['Title', 'é'.repeat(101), 'The title is too long. Shorten it.'],
    ['Text', 'é'.repeat(8193), 'The text is too long. Shorten it.'],
    ['Applies to (optional)', 'é'.repeat(101), '“Applies to” is too long. Shorten it.'],
    ['Title', '\u200B', 'Add a title.'],
    ['Text', '  ', 'Add the text of your proposal.'],
    ['Applies to (optional)', '\u200B', 'Clear “Applies to”, or write what the rule is for.'],
  ])('a %s that the station would not take stays on the form', async (field, value, sentence) => {
    await form();
    await write();
    await type(field, value);
    await press('Review');

    expect(shows(sentence)).toBe(true);
    expect(button('Sign and send')).toBeUndefined();
  });

  test('the limits are bytes: 100 two-byte letters fit a title', async () => {
    await form();
    await write('é'.repeat(100));
    await press('Review');
    expect(button('Sign and send')).toBeDefined();
  });
});

describe('sending', () => {
  const landedOn = () => [...mockStation.held][0];

  test('it is sent once and the member lands on it', async () => {
    await writeAndReview();
    await press('Sign and send');

    expect(mockStation.presented).toHaveLength(1);
    expect(navigation.replace).toHaveBeenCalledWith('GovProposalDetail', {proposalId: landedOn()});
  });

  test('after a lost answer, pressing again presents the same record', async () => {
    mockStation.loseReplies = 1;
    await writeAndReview();
    await press('Sign and send');
    expect(shows('may have gone through')).toBe(true);
    expect(navigation.replace).not.toHaveBeenCalled();

    await press('Sign and send');

    expect(mockStation.presented).toHaveLength(2);
    expect(mockStation.presented[1]).toBe(mockStation.presented[0]);
    expect(navigation.replace).toHaveBeenCalledWith('GovProposalDetail', {proposalId: landedOn()});
  });

  test('so does pressing again after the app locked in between', async () => {
    mockStation.loseReplies = 1;
    await writeAndReview();
    await press('Sign and send');
    await lockApp();

    await form();
    await press('Review');
    await press('Sign and send');

    expect(mockStation.held.size).toBe(1);
    expect(mockStation.presented[1]).toBe(mockStation.presented[0]);
  });

  test('two presses before the first is answered send one', async () => {
    let answer!: () => void;
    mockStation.gate = new Promise<void>(resolve => (answer = resolve));
    await writeAndReview();
    const send = button('Sign and send').props.onPress;
    await act(async () => {
      send();
      send();
    });
    await act(async () => answer());
    await settle();

    expect(mockStation.presented).toHaveLength(1);
  });
});

describe('what was typed', () => {
  test('is there again after the app locked', async () => {
    await form();
    await write();
    await lockApp();

    await form();
    expect(input('Title').props.value).toBe('Quiet hours');
    expect(input('Text').props.value).toBe('No machines after 21:00.');
  });

  test('is gone once sent', async () => {
    await writeAndReview();
    await press('Sign and send');
    await lockApp();

    await form();
    expect(input('Title').props.value).toBe('');
  });

  test('is gone when another wallet is opened, and stays for the same one', async () => {
    await form();
    await write();
    await lockApp();

    forgetWalletMemory(ME);
    await form();
    expect(input('Title').props.value).toBe('Quiet hours');
    await lockApp();

    forgetWalletMemory('rrn1qother');
    await form();
    expect(input('Title').props.value).toBe('');
  });

  test('is never another wallet’s to read', async () => {
    await form();
    await write();
    await lockApp();

    mockOwn = 'rrn1qother';
    await form();
    expect(input('Title').props.value).toBe('');
  });
});
