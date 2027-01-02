/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {referenceCanonicalBytes} from '../__mocks__/cborReference';
import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {clearAttempts} from '../src/ledger/attempts';
import {StationClientError} from '../src/network/StationClient';
import {forgetWalletMemory} from '../src/ledger/walletMemory';
import {deadlineLabel} from '../src/ledger/format';
import type {StationEmergencies} from '../src/network/StationClient';
import {Emergencies} from '../src/screens/main/Emergencies';
import {measureEnds} from '../src/screens/main/measureEnds';
import {StartProposal} from '../src/screens/main/StartProposal';
import {ThemeProvider} from '../src/theme';

const ME = 'rrn1qme';
const FLOOD = 'f1'.repeat(32);
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
let mockOwn = ME;
/** The tagged trees handed to the encoder: what was signed. */
const signed: any[] = [];

const emergency = (id: string, expiry: number) => ({
  declaration_hash: id,
  reason: 'r',
  scope: 's',
  activation_instant: NOW - 3600,
  scheduled_expiry: expiry,
  renewal_count: 0,
  active: true,
  lapsed: false,
});

const mockStation = {
  stationAddress: 'rrn1station',
  stationKey: {toBytes: () => new Uint8Array(32)},
  status: {} as StationEmergencies,
  presented: 0,
  async whoami() {
    return {
      community: 'rrn-phase0',
      bootstrap_in_grace: true,
      established_members: 0,
      grace_threshold: 3,
    };
  },
  async governanceCharter() {
    return {
      published: true,
      community_id: 'rrn-phase0',
      founders: [ME, 'rrn1qben', 'rrn1qchloe', 'rrn1qdina', 'rrn1qerin'],
      founding_principles: [],
      rights_floor: [],
      cosign_threshold: 3,
      deliberation_window_days: 7,
      implementation_delay_days: 7,
      emergency_threshold_pct: 67,
    };
  },
  async pendingCharter() {
    return {exists: false, published: false, founders: [], signed_founders: []};
  },
  async reputation() {
    return {band: 'New'};
  },
  async governanceEmergencyStatus() {
    return this.status;
  },
  async signedRecord() {
    throw new Error('no record is read by these screens');
  },
  loseReplies: 0,
  async submitGovProposal() {
    this.presented++;
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw Object.assign(new StationClientError('unreachable', 'Aborted'), {
        writeAttempted: true,
      });
    }
  },
};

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

const settle = async () => {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
};

async function render(screen: React.ReactElement): Promise<void> {
  rendered = true;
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
}

const list = () => render(<Emergencies navigation={navigation as any} route={{} as any} />);
const form = (params?: {measure: boolean}) =>
  render(<StartProposal navigation={navigation as any} route={{params} as any} />);
const measure = () => form({measure: true});

let rendered = false;
async function unmount(): Promise<void> {
  if (!rendered) {
    return;
  }
  rendered = false;
  await act(async () => {
    renderer.unmount();
  });
  queries.clear();
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const shows = (text: string) =>
  renderer.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

const pressables = (role: string) =>
  renderer.root.findAll(n => n.props.accessibilityRole === role && n.props.onPress);
const button = (name: string) => pressables('button').find(n => textOf(n) === name);
const choices = () => pressables('radio').map(textOf);

async function press(node: Instance | undefined): Promise<void> {
  await act(async () => {
    node!.props.onPress();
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

beforeAll(() =>
  registerRrnCryptoFfi({
    canonicalBytes: (json: string) => {
      signed.push(JSON.parse(json));
      return referenceCanonicalBytes(json);
    },
    Hash: {of: () => ({toHex: () => 'ab'.repeat(32)})},
  } as unknown as RrnCryptoFfi),
);

beforeEach(() => {
  clearAttempts();
  forgetWalletMemory();
  jest.clearAllMocks();
  mockOwn = ME;
  signed.length = 0;
  mockStation.presented = 0;
  mockStation.loseReplies = 0;
  mockStation.status = {
    in_force: [emergency(FLOOD, NOW + 2 * DAY)],
    waiting_declarations: [],
    waiting_endings: [],
    history: [],
  };
});

afterEach(unmount);

describe('the end of a measure', () => {
  const at = (expiry: number) => measureEnds(NOW, expiry);

  test('is after its vote can have closed, and no later than the station’s limit', () => {
    const limit = NOW + 2 * DAY + 7 * DAY;
    const ends = at(NOW + 2 * DAY);

    // The vote takes a day, and the clocks may differ by five minutes.
    expect(Math.min(...ends)).toBeGreaterThan(NOW + DAY + 300);
    expect(Math.max(...ends)).toBe(limit);
    expect(ends.length).toBeGreaterThanOrEqual(8);
    expect([...ends].sort((a, b) => a - b)).toEqual(ends);
    expect(new Set(ends).size).toBe(ends.length);
  });

  test('never offers two ends that read the same', () => {
    const lastOfDay = new Date((NOW + 5 * DAY) * 1000);
    lastOfDay.setHours(23, 59, 30, 0);
    const ends = at(lastOfDay.getTime() / 1000 - 7 * DAY);

    expect(new Set(ends.map(deadlineLabel)).size).toBe(ends.length);
  });

  test('has no choice at all once the limit is inside the vote', () => {
    expect(at(NOW - 7 * DAY + 3600)).toEqual([]);
  });
});

describe('where a measure starts', () => {
  test('is offered while an emergency is in force', async () => {
    await list();
    await press(button('Propose a measure'));
    expect(navigation.navigate).toHaveBeenCalledWith('StartProposal', {measure: true});
  });

  test('is not offered with none in force, or to one who cannot vote', async () => {
    mockStation.status.in_force = [];
    await list();
    expect(button('Propose a measure')).toBeUndefined();
    await unmount();

    mockStation.status.in_force = [emergency(FLOOD, NOW + 2 * DAY)];
    mockOwn = 'rrn1qnobody';
    await list();
    expect(button('Propose a measure')).toBeUndefined();
  });
});

describe('proposing a measure', () => {
  const ends = () => measureEnds(Math.floor(Date.now() / 1000), NOW + 2 * DAY);

  async function write(): Promise<void> {
    await type('Title', 'The hall is open');
    await type('Text', 'Anyone may sleep in the hall.');
  }
  async function choose(at: number): Promise<void> {
    await press(pressables('radio').find(n => textOf(n) === deadlineLabel(at)));
  }

  test('offers the ends the station would take, and asks for no "Applies to"', async () => {
    await measure();

    expect(choices()).toEqual(ends().map(deadlineLabel));
    expect(renderer.root.findAll(n => n.props.accessibilityLabel === 'Applies to (optional)'))
      .toHaveLength(0);
  });

  test('says what signing does, and signs the end that was chosen', async () => {
    await measure();
    await write();
    await choose(ends()[1]);
    await press(button('Review'));

    expect(shows('Emergency')).toBe(true);
    expect(shows('3 co-signers')).toBe(true);
    expect(shows('Co-signing and voting close at least a day after you send it.')).toBe(true);
    expect(shows('or more if your charter says so')).toBe(true);
    expect(shows(`in force from then until ${deadlineLabel(ends()[1])}`)).toBe(true);
    expect(shows('At least half of the people who can vote must take part')).toBe(true);
    expect(shows('two thirds of the yes and no votes')).toBe(true);
    expect(shows('You can’t take it back.')).toBe(true);

    await press(button('Sign and send'));

    expect(mockStation.presented).toBe(1);
    const kind = signed[0].map.find(([key]: [string]) => key === 'proposal_kind')[1];
    expect(kind.map).toEqual([
      ['type', {text: 'emergency'}],
      ['expires_at', {int: String(ends()[1])}],
    ]);
    expect(navigation.replace).toHaveBeenCalledWith('GovProposalDetail', {
      proposalId: 'ab'.repeat(32),
    });
  });

  test('without an end chosen it stays on the form', async () => {
    await measure();
    await write();
    await press(button('Review'));

    expect(shows('Choose when it ends.')).toBe(true);
    expect(button('Sign and send')).toBeUndefined();
  });

  test('with no emergency in force it says so and signs nothing', async () => {
    mockStation.status.in_force = [];
    await measure();

    expect(shows('No emergency is in force, so this can’t be decided faster.')).toBe(true);
    expect(button('Review')).toBeUndefined();
  });

  test('is kept apart from a rule being written, across an app lock', async () => {
    await form();
    await type('Title', 'Quiet hours');
    await unmount();
    await measure();
    expect(input('Title').props.value).toBe('');
    await type('Title', 'The hall is open');
    await unmount();

    await form();
    expect(input('Title').props.value).toBe('Quiet hours');
    await unmount();
    await measure();
    expect(input('Title').props.value).toBe('The hall is open');
  });

  test.each([
    ['a rule', form],
    ['a measure', measure],
  ])('%s locked away while it is sent does not come back', async (_name, open) => {
    let answer!: () => void;
    const answered = new Promise<void>(resolve => (answer = resolve));
    jest.spyOn(mockStation, 'submitGovProposal').mockImplementationOnce(() => answered);
    await open();
    await write();
    if (open === measure) {
      await choose(ends()[1]);
    }
    await press(button('Review'));
    await press(button('Sign and send'));
    await unmount();

    await open();
    expect(input('Title').props.value).toBe('');
    await act(async () => answer());
  });
});

describe('time passing while a measure is written or sent', () => {
  const clock = () => jest.spyOn(Date, 'now');
  afterEach(() => jest.restoreAllMocks());

  async function review(which = 0): Promise<number> {
    const end = measureEnds(NOW, NOW + 6 * DAY)[which];
    mockStation.status.in_force = [emergency(FLOOD, NOW + 6 * DAY)];
    await measure();
    await type('Title', 'The hall is open');
    await type('Text', 'Anyone may sleep in the hall.');
    await press(pressables('radio').find(n => textOf(n) === deadlineLabel(end)));
    await press(button('Review'));
    return end;
  }

  test('after a lost answer the same record goes again, though its end is no longer offered', async () => {
    const end = await review();
    mockStation.loseReplies = 1;
    await press(button('Sign and send'));
    await unmount();
    clock().mockReturnValue((end - 3600) * 1000);

    await measure();
    await press(button('Review'));
    expect(shows('Choose when it ends.')).toBe(false);
    await press(button('Sign and send'));

    expect(mockStation.presented).toBe(2);
    expect(signed).toHaveLength(1);
  });

  test('a lost answer is still said when the emergency has ended meanwhile', async () => {
    await review();
    mockStation.loseReplies = 1;
    await press(button('Sign and send'));

    mockStation.status = {...mockStation.status, in_force: []};
    await act(async () => {
      await queries.refetchQueries();
    });
    await settle();

    expect(shows('may have gone through')).toBe(true);
    expect(button('Sign and send')).toBeDefined();
  });

  test('nothing is signed once the emergency ended with the form still open', async () => {
    await review();
    clock().mockReturnValue((NOW + 7 * DAY) * 1000);

    await press(button('Sign and send'));

    expect(mockStation.presented).toBe(0);
    expect(shows('No emergency is in force')).toBe(true);
  });

  const radio = (at: number) => pressables('radio').find(n => textOf(n) === deadlineLabel(at));

  test('choosing another end does not take the sent one away', async () => {
    const end = await review();
    mockStation.loseReplies = 1;
    await press(button('Sign and send'));
    await unmount();
    clock().mockReturnValue((end - 3600) * 1000);
    await measure();

    await press(radio(measureEnds(end - 3600, NOW + 6 * DAY)[0]));
    await press(radio(end));
    await press(button('Review'));
    await press(button('Sign and send'));

    expect(mockStation.presented).toBe(2);
    expect(signed).toHaveLength(1);
  });

  test('what was sent can be brought back after an edit, with the emergency over', async () => {
    await review();
    mockStation.loseReplies = 1;
    await press(button('Sign and send'));
    await unmount();
    mockStation.status = {...mockStation.status, in_force: []};
    await measure();
    await type('Title', 'The hall is open!');

    await press(button('Bring back what was sent'));
    expect(input('Title').props.value).toBe('The hall is open');
    await press(button('Review'));
    await press(button('Sign and send'));

    expect(mockStation.presented).toBe(2);
    expect(signed).toHaveLength(1);
  });

  test('a sent end is not listed beside another that reads the same', async () => {
    // Far enough out that an emergency still in force can stop just past it.
    const end = await review(7);
    mockStation.loseReplies = 1;
    await press(button('Sign and send'));
    await unmount();
    // The latest the station would now take falls half a minute after it.
    mockStation.status.in_force = [emergency(FLOOD, end + 30 - 7 * DAY)];
    await measure();

    expect(choices().filter(label => label === deadlineLabel(end))).toHaveLength(1);
    expect(new Set(choices()).size).toBe(choices().length);
  });
});
