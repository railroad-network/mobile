import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider, notifyManager} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {Home} from '../src/screens/main/Home';
import {Cases} from '../src/screens/main/Cases';
import {StationSubscription} from '../src/network/useStationSubscription';
import {useEnqueueTransaction} from '../src/ledger';
import {
  StationClientError,
  type CaseCard,
  type MyCases,
} from '../src/network/StationClient';

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);
jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, [cb])};
});
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: () => Promise.resolve({}),
}));
jest.mock('../src/wallet/recoveryConfig', () => ({
  loadRecoveryConfig: () => Promise.resolve({}),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: mockWallet}),
}));
jest.mock('../src/network/useStation', () => ({
  useStationClient: () => mockClient,
  useActiveStation: () => ({
    station: {address: 'rrn1station'},
    isLoading: false,
    needsChoice: false,
  }),
}));

const mockWallet = {address: 'rrn1self'};

const mockCases = jest.fn<Promise<MyCases>, [{skip?: number}?]>();
const mockSubscribe = jest.fn();
const mockClient = {
  stationAddress: 'rrn1station',
  whoami: async () => ({address: 'rrn1station', community: 'Blue Ridge'}),
  balance: async () => ({balance_centi: 0}),
  transactions: async () => ({
    transactions: [
      {
        id: 'aa',
        counterparty_address: 'rrn1qmill',
        direction: 'out',
        amount_centi: -1250,
        memo: 'Candles',
        state: 'disputed',
        timestamp: 1_700_000_000,
      },
    ],
  }),
  myCases: (opts?: {skip?: number}) => mockCases(opts),
  subscribe: (...args: unknown[]) => mockSubscribe(...args),
};

const DUE = Math.floor(new Date(2027, 0, 1, 14, 30).getTime() / 1000);
const DUE_LABEL = 'Fri, Jan 1 at 14:30';

function card(overrides: Partial<CaseCard> = {}): CaseCard {
  return {
    case_id: 'aa',
    kind: 'payment',
    role: 'payer',
    stage: 'jury',
    your_move: null,
    move_by: null,
    ends_at: Math.floor(Date.now() / 1000) + 86_400,
    outcome: null,
    ...overrides,
  };
}

const listed = (cards: CaseCard[], more = 0) =>
  mockCases.mockResolvedValue({cards, more});

const answeredWith = (code: number) =>
  mockCases.mockRejectedValue(new StationClientError('method-error', 'no', code));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

let current: Renderer | undefined;
let queries: QueryClient;
const navigation = {navigate: jest.fn(), goBack: jest.fn()} as any;

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setImmediate(resolve));
    });
  }
};

async function render(screen: React.ReactElement): Promise<Renderer> {
  await act(async () => {
    current = ReactTestRenderer.create(
      <QueryClientProvider client={queries}>
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>{screen}</ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  await flush();
  return current!;
}

const renderHome = () => render(<Home navigation={navigation} route={{} as any} />);
const renderCases = () => render(<Cases navigation={navigation} route={{} as any} />);

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

const button = (r: Renderer, name: string): Instance =>
  r.root.findAll(
    n =>
      n.props.accessibilityRole === 'button' &&
      typeof n.props.onPress === 'function' &&
      (n.props.accessibilityLabel?.includes(name) || textOf(n).includes(name)),
  )[0];

const press = async (node: Instance) => {
  await act(async () => node.props.onPress());
  await flush();
};

beforeAll(() => notifyManager.setScheduler(queueMicrotask));

beforeEach(() => {
  queries = new QueryClient({defaultOptions: {queries: {retryDelay: 0}}});
  mockCases.mockReset();
  mockSubscribe.mockReset();
  navigation.navigate.mockReset();
});

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
  queries.clear();
});

test('Home lists each case that asks something, with what to do and by when', async () => {
  listed([
    card({role: 'juror', your_move: 'rule', move_by: DUE}),
    card({case_id: 'bb', role: 'payee', your_move: 'answer', move_by: DUE}),
    card({case_id: 'cc', your_move: 'appeal', move_by: DUE, stage: 'ruled'}),
    card({case_id: 'dd', your_move: 'ask_community', move_by: DUE}),
    card({case_id: 'ee', role: 'voter', your_move: 'vote', move_by: DUE, stage: 'community'}),
    card({case_id: 'ff', kind: 'equivocation', role: 'juror', your_move: 'rule', move_by: DUE}),
  ]);
  const r = await renderHome();

  expect(hasText(r, 'Waiting for you')).toBe(true);
  for (const line of [
    `Rule by ${DUE_LABEL}`,
    `Give your side by ${DUE_LABEL}`,
    `Appeal by ${DUE_LABEL} if you disagree`,
    `Ask the community by ${DUE_LABEL}`,
    `Vote by ${DUE_LABEL}`,
    'Equivocation case · you are a juror',
  ]) {
    expect(hasText(r, line)).toBe(true);
  }
});

test('a row opens the screen where the member can act', async () => {
  listed([
    card({role: 'juror', your_move: 'rule', move_by: DUE}),
    card({case_id: 'ff', kind: 'equivocation', role: 'juror', your_move: 'rule', move_by: DUE}),
  ]);
  const r = await renderHome();

  await press(button(r, 'Contested payment · you are a juror'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('DisputeDetail', {txId: 'aa'});
  await press(button(r, 'Equivocation case · you are a juror'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('EquivocationCase', {caseId: 'ff'});
});

test('a case that asks nothing is one tap from Home, not on it', async () => {
  listed([card({stage: 'closed', outcome: 'cancelled'})]);
  const r = await renderHome();

  expect(hasText(r, 'Waiting for you')).toBe(false);
  expect(hasText(r, 'Contested payment')).toBe(false);
  await press(button(r, 'Your cases'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('Cases');
});

test('the list says how each closed case ended', async () => {
  listed([
    card({stage: 'closed', outcome: 'cancelled'}),
    card({case_id: 'bb', role: 'payee', stage: 'closed', outcome: 'stood'}),
    card({case_id: 'cc', kind: 'equivocation', role: 'accused', stage: 'closed', outcome: 'overturned'}),
    card({case_id: 'dd', kind: 'equivocation', role: 'accused', stage: 'closed', outcome: 'lapsed'}),
    card({case_id: 'ee', stage: 'answering'}),
  ]);
  const r = await renderCases();

  expect(hasText(r, 'The payment was cancelled')).toBe(true);
  expect(hasText(r, 'The payment stood')).toBe(true);
  expect(hasText(r, 'The penalty was lifted')).toBe(true);
  expect(hasText(r, 'No jury ruled in time. The penalty stands')).toBe(true);
  expect(hasText(r, 'Waiting for an answer')).toBe(true);
});

test('says that there are more cases than are listed', async () => {
  listed([card({your_move: 'vote', move_by: DUE})], 3);
  const r = await renderHome();
  expect(hasText(r, '3 more are not listed')).toBe(true);
});

test('an older station shows nothing about cases', async () => {
  answeredWith(-32601);
  const r = await renderHome();
  expect(hasText(r, 'Waiting for you')).toBe(false);
  expect(hasText(r, 'Your cases')).toBe(false);
  expect(hasText(r, 'Couldn’t load')).toBe(false);
  expect(mockCases).toHaveBeenCalledTimes(1);
});

test('a replica says to connect to the community’s main station', async () => {
  answeredWith(-32010);
  const r = await renderHome();
  expect(hasText(r, 'Connect to your community’s main station.')).toBe(true);
});

test('a failed read is said, and what was listed before is not left up', async () => {
  listed([card({your_move: 'vote', move_by: DUE})]);
  const r = await renderHome();
  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(true);

  mockCases.mockRejectedValue(new StationClientError('unreachable', 'timeout'));
  await act(async () => {
    await queries.invalidateQueries();
  });
  await flush();
  await flush();

  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(false);
  expect(hasText(r, 'Can’t reach your station')).toBe(true);
});

test('pull to refresh reads the cases again', async () => {
  listed([]);
  const r = await renderHome();
  listed([card({your_move: 'vote', move_by: DUE})]);

  const control = r.root.findAll(n => typeof n.props.onRefresh === 'function')[0];
  await act(async () => control.props.onRefresh());
  await flush();

  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(true);
});

test('each subscribe reply reads the cases again, with or without events', async () => {
  listed([]);
  let reply!: () => void;
  mockSubscribe.mockImplementation(
    () =>
      new Promise(resolve => {
        reply = () => resolve({lastSeenEventId: 0, events: []});
      }),
  );
  const r = await render(
    <>
      <StationSubscription />
      <Home navigation={navigation} route={{} as any} />
    </>,
  );
  const before = mockCases.mock.calls.length;

  listed([card({your_move: 'vote', move_by: DUE})]);
  await act(async () => reply());
  await flush();

  expect(mockCases.mock.calls.length).toBe(before + 1);
  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(true);
});

test('a station slow to list cases holds up nothing else', async () => {
  mockCases.mockReturnValue(new Promise(() => {}));
  let enqueue!: ReturnType<typeof useEnqueueTransaction>;
  function Sender() {
    enqueue = useEnqueueTransaction();
    return null;
  }
  const r = await render(
    <>
      <Sender />
      <Home navigation={navigation} route={{} as any} />
    </>,
  );

  let sent = false;
  await act(async () => {
    enqueue('rrn1station', {
      id: 'cc',
      counterparty: 'mill',
      counterpartyAddress: 'rrn1qmill',
      direction: 'out',
      amountCenti: -100,
      state: 'pending',
      timestamp: 1_700_000_000,
    }).then(() => {
      sent = true;
    });
  });
  const control = r.root.findAll(n => typeof n.props.onRefresh === 'function')[0];
  await act(async () => control.props.onRefresh());
  await flush();

  expect(sent).toBe(true);
  expect(r.root.findAll(n => n.props.refreshing === true)).toHaveLength(0);
});

test('a party’s row does not say which way the money went', async () => {
  // On a payment request the station's `payer` is the side that is paid.
  listed([card({role: 'payer', your_move: 'answer', move_by: DUE})]);
  const r = await renderHome();
  expect(hasText(r, 'Your contested payment')).toBe(true);
  expect(hasText(r, 'you made')).toBe(false);
});

test('a row says how much the contested payment was', async () => {
  listed([card({your_move: 'answer', move_by: DUE})]);
  const r = await renderHome();
  const row = r.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      String(n.props.accessibilityLabel).startsWith('Your contested payment'),
  );
  expect(row.props.accessibilityLabel).toContain('minus 12.50 Commons');
});

test('a proof the jury agreed with is not worded as upheld', async () => {
  listed([
    card({kind: 'equivocation', role: 'accused', stage: 'closed', outcome: 'confirmed'}),
  ]);
  const r = await renderCases();
  expect(hasText(r, 'The penalty was confirmed')).toBe(true);
});

test('asking a replica again does not blank what it said', async () => {
  answeredWith(-32010);
  const r = await renderHome();

  mockCases.mockReturnValue(new Promise(() => {}));
  await act(async () => {
    queries.invalidateQueries().catch(() => {});
  });
  await flush();

  expect(hasText(r, 'Connect to your community’s main station.')).toBe(true);
});

const asking = (case_id: string) => card({case_id, your_move: 'vote', move_by: DUE});
const decided = (case_id: string, outcome: CaseCard['outcome']) =>
  card({case_id, stage: 'closed', outcome});

const paged = (replies: Record<number, MyCases | Error>) =>
  mockCases.mockImplementation(async opts => {
    const reply = replies[opts?.skip ?? 0];
    if (reply === undefined || reply instanceof Error) {
      throw reply ?? new Error(`no reply for skip ${opts?.skip}`);
    }
    return reply;
  });

const refresh = async () => {
  await act(async () => {
    await queries.invalidateQueries();
  });
  await flush();
};

const skips = () => mockCases.mock.calls.map(([opts]) => opts?.skip ?? 0);
const rows = (r: Renderer, text: string) =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n) === text).length;

test('Your cases loads the rest when the member asks', async () => {
  paged({
    0: {cards: [asking('aa'), decided('bb', 'stood')], more: 1},
    2: {cards: [decided('cc', 'cancelled')], more: 0},
  });
  const r = await renderCases();
  expect(hasText(r, 'The payment was cancelled')).toBe(false);
  expect(skips()).toEqual([0]);

  await press(button(r, 'Show more'));

  expect(hasText(r, 'The payment was cancelled')).toBe(true);
  expect(hasText(r, 'The payment stood')).toBe(true);
  expect(button(r, 'Show more')).toBeUndefined();
});

test('Home reads on until every case that asks is listed', async () => {
  paged({
    0: {cards: [asking('aa')], more: 2},
    1: {cards: [card({case_id: 'bb', your_move: 'answer', move_by: DUE})], more: 1},
    2: {cards: [decided('cc', 'stood')], more: 0},
  });
  const r = await renderHome();

  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(true);
  expect(hasText(r, `Give your side by ${DUE_LABEL}`)).toBe(true);
  expect(hasText(r, '2 waiting')).toBe(true);
  expect(skips()).toEqual([0, 1, 2]);
});

test('Home says there is more and stops once nothing more asks', async () => {
  paged({0: {cards: [asking('aa'), decided('bb', 'stood')], more: 3}});
  const r = await renderHome();

  expect(hasText(r, '3 more are not listed')).toBe(true);
  expect(button(r, 'Your cases')).toBeDefined();
  expect(skips()).toEqual([0]);
});

test('a station that ignores skip is not asked for more than once', async () => {
  listed([asking('aa'), decided('bb', 'stood')], 2);
  const r = await renderCases();

  await press(button(r, 'Show more'));

  expect(skips()).toEqual([0, 0, 2]);
  expect(rows(r, `Vote by ${DUE_LABEL}`)).toBe(1);
  expect(hasText(r, '2 more are not listed')).toBe(true);
  expect(button(r, 'Show more')).toBeUndefined();
});

test('a case that moved between two replies is dropped only at the second miss', async () => {
  paged({
    0: {cards: [asking('aa')], more: 1},
    1: {cards: [card({case_id: 'bb', your_move: 'answer', move_by: DUE})], more: 0},
  });
  const r = await renderHome();
  paged({
    0: {cards: [asking('aa')], more: 1},
    1: {cards: [card({case_id: 'cc', your_move: 'appeal', move_by: DUE})], more: 0},
  });

  await refresh();
  expect(hasText(r, `Give your side by ${DUE_LABEL}`)).toBe(true);

  await refresh();
  expect(hasText(r, `Give your side by ${DUE_LABEL}`)).toBe(false);
});

test('a case missing from a single reply is gone at once', async () => {
  listed([asking('aa'), card({case_id: 'bb', your_move: 'answer', move_by: DUE})]);
  const r = await renderHome();

  listed([asking('aa')]);
  await refresh();

  expect(hasText(r, `Give your side by ${DUE_LABEL}`)).toBe(false);
});

test('when a later case that asks cannot be read, the older list is not left up', async () => {
  paged({
    0: {cards: [asking('aa')], more: 1},
    1: {cards: [card({case_id: 'bb', your_move: 'answer', move_by: DUE})], more: 0},
  });
  const r = await renderHome();
  paged({
    0: {cards: [asking('aa')], more: 1},
    1: new StationClientError('unreachable', 'timeout'),
  });

  await refresh();
  await refresh();

  expect(hasText(r, `Vote by ${DUE_LABEL}`)).toBe(false);
  expect(hasText(r, 'Can’t reach your station')).toBe(true);
});

test('when more cases cannot be read, those just read stay and the member can try again', async () => {
  paged({
    0: {cards: [asking('aa'), decided('bb', 'stood')], more: 1},
    2: new StationClientError('unreachable', 'timeout'),
  });
  const r = await renderCases();

  await press(button(r, 'Show more'));
  expect(hasText(r, 'The payment stood')).toBe(true);
  expect(hasText(r, 'Can’t reach your station')).toBe(true);

  paged({
    0: {cards: [asking('aa'), decided('bb', 'stood')], more: 1},
    2: {cards: [decided('cc', 'cancelled')], more: 0},
  });
  await press(button(r, 'Show more'));
  expect(hasText(r, 'The payment was cancelled')).toBe(true);
  expect(hasText(r, 'Can’t reach your station')).toBe(false);
});

test('asking again after Show more failed does not bring the old list back', async () => {
  listed([asking('aa'), decided('bb', 'stood')], 1);
  const r = await renderCases();
  answeredWith(-32010);
  await press(button(r, 'Show more'));
  expect(hasText(r, 'Connect to your community’s main station.')).toBe(true);

  mockCases.mockReturnValue(new Promise(() => {}));
  await act(async () => {
    queries.invalidateQueries().catch(() => {});
  });
  await flush();

  expect(hasText(r, 'The payment stood')).toBe(false);
  expect(hasText(r, 'Connect to your community’s main station.')).toBe(true);
});

test('a case that moves while more are asked for is kept, however long the first read was', async () => {
  const appealed = card({case_id: 'bb', your_move: 'appeal', move_by: DUE});
  paged({
    0: {cards: [asking('aa')], more: 2},
    1: {cards: [appealed, decided('cc', 'stood')], more: 1},
  });
  const r = await renderCases();
  paged({
    0: {cards: [asking('aa')], more: 2},
    1: {cards: [decided('cc', 'stood')], more: 1},
    2: {cards: [decided('dd', 'cancelled')], more: 0},
  });

  await press(button(r, 'Show more'));

  expect(hasText(r, 'The payment was cancelled')).toBe(true);
  expect(hasText(r, `Appeal by ${DUE_LABEL}`)).toBe(true);
});

test('a Show more that failed on an earlier visit does not blank the list on the next', async () => {
  listed([asking('aa'), decided('bb', 'stood')], 1);
  const first = await renderCases();
  answeredWith(-32010);
  await press(button(first, 'Show more'));
  act(() => first.unmount());

  listed([asking('aa'), decided('bb', 'stood')], 1);
  const r = await renderCases();
  mockCases.mockReturnValue(new Promise(() => {}));
  await press(button(r, 'Show more'));

  expect(hasText(r, 'The payment stood')).toBe(true);
});
