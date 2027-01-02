/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {ScrollView} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {referenceCanonicalBytes} from '../__mocks__/cborReference';
import {RecordOpenError, registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import {useEmergencies, useRefreshLedger} from '../src/ledger';
import {clearAttempts} from '../src/ledger/attempts';
import {forgetWalletMemory} from '../src/ledger/walletMemory';
import {
  METHOD_NOT_FOUND,
  StationClientError,
  type StationEmergencies,
} from '../src/network/StationClient';
import {AskForEmergency} from '../src/screens/main/AskForEmergency';
import {Emergencies} from '../src/screens/main/Emergencies';
import {Button} from '../src/components';
import {EmergencyBanners} from '../src/screens/main/EmergencyBanners';
import {ThemeProvider} from '../src/theme';

const ME = 'rrn1qme';
const BEN = 'rrn1qbenbenbenbenbenbenben';
const CHLOE = 'rrn1qchloechloechloechloe';
const FLOOD = 'f1'.repeat(32);
const FIRE = 'f2'.repeat(32);
const ASK = 'a1'.repeat(32);
const ENDING = 'e1'.repeat(32);
const NOW = Math.floor(Date.now() / 1000);

/** What the phone finds when it opens the record under each id. */
const mockRecords: Record<string, any> = {};
const declaration = (id: string, reason: string, scope: string, author = BEN) => ({
  tag: 'EmergencyDeclaration',
  inner: {
    id,
    communityId: 'rrn-phase0',
    author,
    reason,
    scope,
    durationSecs: 3 * 86400,
    createdAt: NOW,
  },
});
const ending = (id: string, declarationId: string) => ({
  tag: 'EmergencyLapse',
  inner: {id, declarationId, author: CHLOE},
});

const emergency = (id: string, over: object = {}) => ({
  declaration_hash: id,
  reason: 'the station’s words for it',
  scope: 'the station’s scope',
  activation_instant: NOW - 3600,
  scheduled_expiry: NOW + 2 * 86400,
  renewal_count: 0,
  active: true,
  lapsed: false,
  signed_by: [BEN, CHLOE],
  ...over,
});
const waiting = (over: object = {}) => ({
  author: BEN,
  admitted_at: NOW - 60,
  signs_until: NOW + 7 * 86400,
  signed: 1,
  needed: 3,
  signed_by_me: false,
  ...over,
});

const mockStation = {
  stationAddress: 'rrn1station',
  stationKey: {toBytes: () => new Uint8Array(32)},
  status: {} as StationEmergencies,
  statusError: undefined as Error | undefined,
  presented: [] as [string, string][],
  loseReplies: 0,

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
      founders: [ME, BEN, CHLOE],
      founding_principles: [],
      rights_floor: [],
      cosign_threshold: 3,
    };
  },
  async pendingCharter() {
    return {exists: false, published: false, founders: [], signed_founders: []};
  },
  async reputation() {
    return {band: 'New'};
  },
  async governanceEmergencyStatus() {
    if (this.statusError !== undefined) {
      throw this.statusError;
    }
    return this.status;
  },
  async signedRecord(id: string) {
    if (mockRecords[id] === undefined) {
      throw new StationClientError('method-error', 'no servable record with that id', -32602);
    }
    return {kind: mockRecords[id].tag, body_hex: '', signer_hex: '', signature_hex: '', seq: 1};
  },
  async take(method: string, payload: Uint8Array) {
    this.presented.push([method, bytesToHex(payload)]);
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw Object.assign(new StationClientError('unreachable', 'Aborted'), {
        writeAttempted: true,
      });
    }
    return {signed: 1, needed: 3, active: false};
  },
  /** As the real one: it keeps what it takes, lists it, and takes it once. */
  async submitEmergencyDeclaration(payload: Uint8Array) {
    const id = mockDigest(payload);
    if (mockRecords[id] !== undefined) {
      this.presented.push(['declare', bytesToHex(payload)]);
      throw Object.assign(
        new StationClientError('method-error', 'emergency record is already on the log', -32602),
        {writeAttempted: true},
      );
    }
    mockRecords[id] = declaration(id, 'The dam is leaking', 'Water', ME);
    this.status = {
      ...this.status,
      waiting_declarations: [
        ...this.status.waiting_declarations,
        {declaration_hash: id, ...waiting({author: ME, signed_by_me: true})},
      ],
    };
    return this.take('declare', payload);
  },
  async submitEmergencyCosign(payload: Uint8Array) {
    return this.take('cosign', payload);
  },
  async submitEmergencyLapse(payload: Uint8Array) {
    return this.take('lapse', payload);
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
      address: 'rrn1qme',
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
  isFocused: jest.fn(() => true),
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
const ask = () => render(<AskForEmergency navigation={navigation as any} route={{} as any} />);
const banners = () => render(<EmergencyBanners onOpen={() => {}} />);

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const texts = () =>
  renderer.root.findAll(n => (n.type as unknown as string) === 'Text').map(textOf);
const shows = (text: string) => texts().some(t => t.includes(text));

const buttons = (name: string) =>
  renderer.root.findAll(
    n => n.props.accessibilityRole === 'button' && textOf(n) === name && n.props.onPress,
  );
async function press(name: string): Promise<void> {
  await act(async () => {
    buttons(name)[0].props.onPress();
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

const statusRead = mockStation.governanceEmergencyStatus;

beforeAll(() =>
  registerRrnCryptoFfi({
    canonicalBytes: referenceCanonicalBytes,
    Hash: {of: (data: Uint8Array) => ({toHex: () => mockDigest(data)})},
    signedRecordOpen: (
      _kind: string,
      _body: Uint8Array,
      _signer: Uint8Array,
      _signature: Uint8Array,
      expected: Uint8Array,
    ) => {
      const record = mockRecords[bytesToHex(expected)];
      if (record === 'forged') {
        throw new RecordOpenError('BadSignature');
      }
      return record;
    },
  } as unknown as RrnCryptoFfi),
);

beforeEach(() => {
  clearAttempts();
  forgetWalletMemory();
  jest.clearAllMocks();
  mockStation.governanceEmergencyStatus = statusRead;
  for (const id of Object.keys(mockRecords)) {
    delete mockRecords[id];
  }
  mockRecords[FLOOD] = declaration(FLOOD, 'The river is over the bridge', 'Water');
  mockRecords[FIRE] = declaration(FIRE, 'Fire on the ridge', 'Fire');
  mockRecords[ASK] = declaration(ASK, 'The well is fouled', 'Drinking water');
  mockRecords[ENDING] = ending(ENDING, FLOOD);
  Object.assign(mockStation, {
    status: {in_force: [], waiting_declarations: [], waiting_endings: [], history: []},
    statusError: undefined,
    presented: [],
    loseReplies: 0,
  });
});

afterEach(async () => {
  await act(async () => {
    renderer.unmount();
  });
  queries.clear();
});

describe('the banner', () => {
  test('every emergency in force is on it, in the words the phone checked', async () => {
    mockStation.status.in_force = [emergency(FLOOD), emergency(FIRE)];
    await banners();

    expect(shows('The river is over the bridge')).toBe(true);
    expect(shows('Fire on the ridge')).toBe(true);
    expect(shows('Water')).toBe(true);
    expect(shows('Ends ')).toBe(true);
    expect(shows('The charter is frozen')).toBe(true);
    expect(shows('Ending one leaves the other in force.')).toBe(true);
    expect(shows('the station’s words for it')).toBe(false);
  });

  test('nothing is said when none is in force', async () => {
    await banners();
    expect(texts()).toEqual([]);
  });
});

test('a station slow to answer about emergencies holds nothing else back', async () => {
  // A payment's success waits for the ledger to be read again.
  mockStation.governanceEmergencyStatus = () => new Promise<never>(() => {});
  let refresh!: () => Promise<void>;
  function Probe() {
    useEmergencies();
    refresh = useRefreshLedger();
    return null;
  }
  await render(<Probe />);

  let refreshed = false;
  await act(async () => {
    refresh().then(() => (refreshed = true));
  });
  await settle();

  expect(refreshed).toBe(true);
});

describe('what waits', () => {
  test('says who asked and how many have signed, and never who', async () => {
    mockStation.status.waiting_declarations = [
      {declaration_hash: ASK, ...waiting({signed: 2})},
    ];
    await list();

    expect(shows('The well is fouled')).toBe(true);
    expect(shows('Asked by rrn1qben')).toBe(true);
    expect(shows('2 of 3 have signed')).toBe(true);
    expect(shows('Others can sign until')).toBe(true);
    expect(shows('rrn1qchlo')).toBe(false);
    expect(buttons('Sign this request')).toHaveLength(1);
  });

  test('says that the member has signed', async () => {
    mockStation.status.waiting_declarations = [
      {declaration_hash: ASK, ...waiting({signed_by_me: true})},
    ];
    await list();

    expect(shows('You’ve signed this.')).toBe(true);
    expect(buttons('Sign this request')).toHaveLength(0);
  });

  test('a signature is given only over a record the phone opened', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    mockRecords[ASK] = 'forged';
    // The station still serves it; the phone does not accept it.
    mockStation.signedRecord = async () =>
      ({kind: 'x', body_hex: '', signer_hex: '', signature_hex: '', seq: 1});
    await list();

    expect(shows('This couldn’t be checked')).toBe(true);
    expect(buttons('Sign this request')).toHaveLength(0);
  });

  test('signing while one is in force says it lengthens it', async () => {
    mockStation.status.in_force = [emergency(FLOOD)];
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    await list();

    expect(shows('If this one takes force too, the emergency lasts longer.')).toBe(true);
  });

  test('a signature whose answer is lost is presented again, not made twice', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    mockStation.loseReplies = 1;
    await list();

    await press('Sign this request');
    await press('Sign this request');

    expect(mockStation.presented).toHaveLength(2);
    expect(mockStation.presented[1]).toEqual(mockStation.presented[0]);
    expect(mockStation.presented[0][0]).toBe('cosign');
  });
});

describe('in force', () => {
  test('names who signed, and offers to end only the first', async () => {
    mockStation.status.in_force = [emergency(FLOOD), emergency(FIRE)];
    await list();

    expect(shows('Signed by rrn1qben')).toBe(true);
    expect(buttons('Ask to end it')).toHaveLength(1);
    expect(shows('It can be ended once the one above has.')).toBe(true);

    await press('Ask to end it');
    expect(mockStation.presented.map(p => p[0])).toEqual(['lapse']);
  });

  test('a request to end is signed rather than asked again', async () => {
    mockStation.status.in_force = [emergency(FLOOD)];
    mockStation.status.waiting_endings = [
      {lapse_hash: ENDING, declaration_hash: FLOOD, ...waiting({author: CHLOE, needed: 4})},
    ];
    await list();

    expect(shows('1 of 4 have signed to end it')).toBe(true);
    expect(buttons('Ask to end it')).toHaveLength(0);
    await press('Sign to end it');
    expect(mockStation.presented.map(p => p[0])).toEqual(['cosign']);
  });
});

describe('that nobody is called', () => {
  const NO_HELP = 'This does not call for help.';
  const GO = 'If someone is in danger, call or go to people now.';
  const NO_RING = 'No phone rings.';
  const isReadBefore = (first: string, then: string) => {
    const all = texts().join('\n');
    return all.includes(first) && all.indexOf(first) < all.indexOf(then);
  };
  const strong = (name: string) =>
    renderer.root.findAll(n => n.type === Button && n.props.children === name)[0].props.variant ===
    'primary';

  test('is said first on the form, and again before signing', async () => {
    await ask();
    for (const line of [NO_HELP, GO, NO_RING]) {
      expect(isReadBefore(line, 'What is happening')).toBe(true);
    }

    await type('What is happening', 'The dam is leaking');
    await type('What it is about', 'Water');
    await press('Review');
    expect(isReadBefore(NO_HELP, 'The dam is leaking')).toBe(true);
  });

  /** The scroll view: a new one starts at its top. */
  const scroller = () => renderer.root.findByType(ScrollView).instance;

  test('each step of asking opens at the sentence', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    await ask();
    const first = scroller();
    await press('Ask for a different one');
    const form = scroller();
    expect(form).not.toBe(first);

    await type('What is happening', 'The dam is leaking');
    await type('What it is about', 'Water');
    await press('Review');
    expect(scroller()).not.toBe(form);
  });

  test('a request just sent is shown from the top', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as any, 'scrollTo');
    await list();
    scrollTo.mockClear();

    await mockStation.submitEmergencyDeclaration(new Uint8Array([1]));
    await act(async () => {
      await queries.refetchQueries();
    });
    await settle();

    expect(shows('The dam is leaking')).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith({y: 0, animated: false});
    scrollTo.mockRestore();
  });

  test('is said before what already waits', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    await ask();
    expect(isReadBefore(NO_HELP, 'Look at these first')).toBe(true);
  });

  test('is said first where a request waits, with who sees it', async () => {
    mockStation.status.waiting_declarations = [
      {declaration_hash: ASK, ...waiting({author: ME, signed_by_me: true})},
    ];
    await list();

    for (const line of [NO_HELP, GO, NO_RING]) {
      expect(isReadBefore(line, 'The well is fouled')).toBe(true);
    }
  });

  test('is not said where nothing waits', async () => {
    await list();
    expect(shows(NO_HELP)).toBe(false);
  });

  test('signing is the strong button while a request waits', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    await list();

    expect(strong('Sign this request')).toBe(true);
    expect(strong('Ask for an emergency')).toBe(false);
  });

  test('asking is the strong button while none waits', async () => {
    await list();
    expect(strong('Ask for an emergency')).toBe(true);
  });
});

describe('asking', () => {
  async function fill(): Promise<void> {
    await type('What is happening', 'The dam is leaking');
    await type('What it is about', 'Water');
    await press('Review');
  }

  test('shows first what already waits and what is in force', async () => {
    mockStation.status.in_force = [emergency(FLOOD)];
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    await ask();

    expect(shows('The river is over the bridge')).toBe(true);
    expect(shows('The well is fouled')).toBe(true);
    expect(buttons('Review')).toHaveLength(0);

    await press('Ask for a different one');
    expect(buttons('Review')).toHaveLength(1);
  });

  test('says what it does and does not do, then sends one declaration', async () => {
    await ask();
    await fill();

    expect(shows('A decision still takes at least a day.')).toBe(true);
    // A charter may set the share higher, and the phone is not told it.
    expect(shows('at least two thirds of the people who can vote')).toBe(true);
    expect(shows('Nothing here moves money.')).toBe(true);
    expect(shows('A rehearsal counts as a real one.')).toBe(true);
    expect(shows('You can’t take it back.')).toBe(true);
    expect(mockStation.presented).toEqual([]);

    await press('Sign and ask');

    expect(mockStation.presented.map(p => p[0])).toEqual(['declare']);
    expect(navigation.goBack).toHaveBeenCalled();
  });

  test('after a lost answer, pressing again presents the same declaration', async () => {
    mockStation.loseReplies = 1;
    await ask();
    await fill();

    await press('Sign and ask');
    await press('Sign and ask');

    expect(mockStation.presented).toHaveLength(2);
    expect(mockStation.presented[1]).toEqual(mockStation.presented[0]);
  });

  test('a lost answer is still said when the station turns out to list the request', async () => {
    mockStation.loseReplies = 1;
    await ask();
    await fill();

    await press('Sign and ask');

    expect(shows('may have gone through')).toBe(true);
    expect(buttons('Sign and ask')).toHaveLength(1);
  });

  test('the same words after the earlier request closed ask again, and say so', async () => {
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValue(NOW * 1000);
    mockStation.loseReplies = 1;
    await ask();
    await fill();
    await press('Sign and ask');
    // It ran out of time, or took force and ended: the station lists it no more.
    mockStation.status = {...mockStation.status, waiting_declarations: []};
    clock.mockReturnValue((NOW + 60) * 1000);

    await press('Sign and ask');
    expect(shows('has since been closed')).toBe(true);
    expect(navigation.goBack).not.toHaveBeenCalled();

    await press('Sign and ask');
    expect(mockStation.presented).toHaveLength(3);
    expect(mockStation.presented[2]).not.toEqual(mockStation.presented[0]);
    expect(navigation.goBack).toHaveBeenCalled();
    clock.mockRestore();
  });

  test('why a send failed is said above what is shown first', async () => {
    jest.spyOn(mockStation, 'submitEmergencyDeclaration').mockImplementationOnce(async () => {
      mockStation.status = {
        ...mockStation.status,
        waiting_declarations: [{declaration_hash: ASK, ...waiting()}],
      };
      throw new StationClientError('unreachable', 'no route');
    });
    await ask();
    await fill();

    await press('Sign and ask');

    expect(shows('Look at these first')).toBe(true);
    expect(shows('Couldn’t reach your station.')).toBe(true);
  });

  test('after a send that did not go out, what appeared meanwhile is shown first', async () => {
    jest.spyOn(mockStation, 'submitEmergencyDeclaration').mockImplementationOnce(async () => {
      mockStation.status = {
        ...mockStation.status,
        waiting_declarations: [{declaration_hash: ASK, ...waiting()}],
      };
      throw new StationClientError('unreachable', 'no route');
    });
    await ask();
    await fill();

    await press('Sign and ask');

    expect(shows('Look at these first')).toBe(true);
    expect(buttons('Sign and ask')).toHaveLength(0);
  });

  test('a member who has gone back is not sent back again when the answer arrives', async () => {
    navigation.isFocused.mockReturnValue(false);
    await ask();
    await fill();

    await press('Sign and ask');

    expect(mockStation.presented).toHaveLength(1);
    expect(navigation.goBack).not.toHaveBeenCalled();
    navigation.isFocused.mockReturnValue(true);
  });

  test('a request the station’s limits refuse at once says so', async () => {
    jest
      .spyOn(mockStation, 'submitEmergencyDeclaration')
      .mockImplementationOnce(async () => ({signed: 1, needed: 1, active: false}));
    await ask();
    await fill();

    await press('Sign and ask');

    expect(shows('This can’t take effect. Emergencies have run too long lately.')).toBe(true);
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  test('beside a longer emergency, a short one is not said to lengthen it', async () => {
    mockStation.status.in_force = [emergency(FLOOD, {scheduled_expiry: NOW + 6 * 86400})];
    await ask();
    await press('Ask for a different one');
    await type('What is happening', 'The dam is leaking');
    await type('What it is about', 'Water');
    await act(async () => {
      renderer.root
        .find(n => n.props.accessibilityLabel === '1 day' && n.props.onPress)
        .props.onPress();
    });
    await press('Review');

    expect(shows('If the last signature for this one comes late enough')).toBe(true);
    expect(shows('would end before')).toBe(false);
  });

  test.each([
    ['What is happening', 'é'.repeat(513), 'Too long. Shorten it.'],
    ['What it is about', 'é'.repeat(101), 'Too long. Shorten it.'],
    ['What is happening', ' ', 'Say what is happening.'],
    ['What it is about', '\u200B', 'Say what it is about.'],
  ])('a %s the station would not take stays on the form', async (field, value, sentence) => {
    await ask();
    await type('What is happening', 'The dam is leaking');
    await type('What it is about', 'Water');
    await type(field, value);
    await press('Review');

    expect(shows(sentence)).toBe(true);
    expect(buttons('Sign and ask')).toHaveLength(0);
  });

  test.each([
    ['taken', undefined, ''],
    ['not taken', new StationClientError('unreachable', 'no route'), 'The dam is leaking'],
  ])('a form locked away while sending comes back only if %s', async (_how, failure, after) => {
    let answer!: () => void;
    const answered = new Promise<void>(resolve => (answer = resolve));
    jest.spyOn(mockStation, 'submitEmergencyDeclaration').mockImplementationOnce(async () => {
      await answered;
      if (failure !== undefined) {
        throw failure;
      }
      return {signed: 1, needed: 3, active: false};
    });
    await ask();
    await fill();
    await press('Sign and ask');
    await act(async () => {
      renderer.unmount();
    });
    queries.clear();

    await ask();
    expect(input('What is happening').props.value).toBe('');
    await act(async () => answer());
    await settle();

    expect(input('What is happening').props.value).toBe(after);
  });

  test('what was typed is there again after the app locked', async () => {
    await ask();
    await type('What is happening', 'The dam is leaking');
    await act(async () => {
      renderer.unmount();
    });
    queries.clear();

    await ask();
    expect(input('What is happening').props.value).toBe('The dam is leaking');
  });
});

describe('without a station to ask', () => {
  test('out of reach, it says where to go and promises nothing else', async () => {
    mockStation.statusError = new StationClientError('unreachable', 'no route');
    await ask();

    expect(shows('Your phone can’t reach the station')).toBe(true);
    expect(shows('Go where it can, on the station’s own network.')).toBe(true);
    expect(buttons('Review')).toHaveLength(0);
    expect(shows('wallet')).toBe(false);
  });

  test.each([
    ['the list', list],
    ['asking', ask],
  ])('an older station says it has to be updated: %s', async (_name, screen) => {
    mockStation.statusError = new StationClientError(
      'method-error',
      'method not available to mobiles',
      METHOD_NOT_FOUND,
    );
    await screen();

    expect(shows('Your station has to be updated before emergencies work here.')).toBe(true);
    expect(buttons('Review')).toHaveLength(0);
  });
});

describe('what has changed while the member was not looking', () => {
  test('an emergency past its end is not said to be in force', async () => {
    mockStation.status.in_force = [emergency(FLOOD, {scheduled_expiry: NOW - 10})];
    await banners();
    expect(shows('Emergency in force')).toBe(false);
  });

  test('a list that could not be read again is said to be out of date', async () => {
    mockStation.status.in_force = [emergency(FLOOD)];
    await banners();
    expect(shows('may be out of date')).toBe(false);

    mockStation.statusError = new StationClientError('unreachable', 'no route');
    await act(async () => {
      await queries.refetchQueries();
    });
    await settle();

    expect(shows('Emergency in force')).toBe(true);
    expect(shows('may be out of date')).toBe(true);
  });

  test('a deciding signature the station’s limits refuse says so', async () => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting({signed: 2})}];
    jest.spyOn(mockStation, 'submitEmergencyCosign').mockImplementationOnce(async () => {
      mockStation.status = {...mockStation.status, waiting_declarations: []};
      return {signed: 3, needed: 3, active: false};
    });
    await list();

    await press('Sign this request');

    expect(shows('This can’t take effect. Emergencies have run too long lately.')).toBe(true);
  });

  test.each([
    ['governance.emergency.declaration_dead', 'Emergencies have run too long lately.'],
    ['governance.emergency.declaration_expired', 'Too few people signed in 7 days.'],
  ])('a signature refused as %s is said after its request has gone', async (reason, sentence) => {
    mockStation.status.waiting_declarations = [{declaration_hash: ASK, ...waiting()}];
    jest.spyOn(mockStation, 'submitEmergencyCosign').mockImplementationOnce(async () => {
      mockStation.status = {...mockStation.status, waiting_declarations: []};
      throw Object.assign(new StationClientError('method-error', 'gone', -32602), {
        writeAttempted: true,
        reason,
      });
    });
    await list();

    await press('Sign this request');

    expect(shows(sentence)).toBe(true);
  });

  test('that message goes with the next signature', async () => {
    mockStation.status.waiting_declarations = [
      {declaration_hash: ASK, ...waiting({signed: 2})},
      {declaration_hash: FIRE, ...waiting()},
    ];
    jest.spyOn(mockStation, 'submitEmergencyCosign').mockImplementationOnce(async () => {
      mockStation.status = {
        ...mockStation.status,
        waiting_declarations: [{declaration_hash: FIRE, ...waiting()}],
      };
      return {signed: 3, needed: 3, active: false};
    });
    await list();
    await press('Sign this request');
    expect(shows('run too long lately')).toBe(true);

    await press('Sign this request');

    expect(shows('run too long lately')).toBe(false);
  });
});
