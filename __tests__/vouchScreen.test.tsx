/**
 * @format
 *
 * Vouch flow (T1.4.1). Drives the real Vouch screen over mocked ledger hooks and
 * wallet session, asserting the acceptance behaviours: an invalid address
 * blocks; vouching for yourself blocks; both QR payload forms are accepted and a
 * QR-carried nickname pre-fills (but is editable); and the happy path submits
 * the vouch with the entered statement and lands on the success screen.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do); the RN
 * testing libraries don't render cleanly against React 19 here.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {Vouch} from '../src/screens/main/Vouch';
import {clearDrafts} from '../src/ledger/drafts';
import {appFailure} from '../src/errors/failure';
import {shortAddress} from '../src/ledger';
import {asWriteError} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';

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
let mockOffline = false;
// The submit hook is the seam under test at the screen level: assert the screen
// calls it with the right args and reacts to its typed result.
const mockSubmitVouch = jest.fn();
// The success screen's truthful "vouching chain" counts (T1.4.4). Controllable
// per test so we can exercise the loaded / errored states.
let mockVouchCounts: {
  data?: {given: number; received: number};
  isError: boolean;
} = {data: {given: 1, received: 0}, isError: false};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => mockIdentity,
  useConnectivity: () => ({level: 'mesh', isOffline: mockOffline}),
  useSubmitVouch: () => mockSubmitVouch,
  useVouchCounts: () => mockVouchCounts,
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
  return {navigate: jest.fn(), goBack: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderVouch(navigation = nav()): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <Vouch navigation={navigation} route={{} as any} />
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

/** Advances from the subject step through review with the given inputs. */
async function toReview(
  r: Renderer,
  {address = 'rrn1subject', statement = 'I know them'} = {},
): Promise<void> {
  await type(field(r, 'Vouch for'), address);
  await press(button(r, 'Continue'));
  await type(field(r, 'Your statement'), statement);
  await press(button(r, 'Review vouch'));
}

beforeEach(() => {
  clearDrafts();
  jest.clearAllMocks();
  mockIsValid.mockReturnValue(true);
  mockIdentity.data = {address: 'rrn1qme'};
  mockOffline = false;
  mockVouchCounts = {data: {given: 1, received: 0}, isError: false};
  mockSubmitVouch.mockResolvedValue({
    ok: true,
    vouchId: 'ab'.repeat(32),
    community: 'rrn-phase0',
  });
});

// --- Tests ------------------------------------------------------------------

test('an invalid address blocks continuing', async () => {
  mockIsValid.mockReturnValue(false);
  const r = await renderVouch();
  await type(field(r, 'Vouch for'), 'garbage');
  await press(button(r, 'Continue'));
  expect(hasText(r, 'valid rrn1')).toBe(true);
  // Still on the subject step.
  expect(button(r, 'Continue')).toBeTruthy();
});

test('vouching for your own address is blocked', async () => {
  const r = await renderVouch();
  await type(field(r, 'Vouch for'), 'rrn1qme');
  await press(button(r, 'Continue'));
  expect(hasText(r, 'your own address')).toBe(true);
});

const NAME_FIELD = 'Their name (kept on your phone)';

async function scanned(r: Renderer, code: string): Promise<void> {
  await type(field(r, 'Vouch for'), code);
  await press(button(r, 'Continue'));
}

test('a name carried by the code is offered, quoted, and not filled in', async () => {
  const r = await renderVouch();
  await scanned(r, 'rrn:address?addr=rrn1subject&n=Maria%E2%80%AE');
  expect(field(r, NAME_FIELD).props.value).toBe('');
  expect(hasText(r, 'call themselves “\u2068Maria\u2069”')).toBe(true);

  await press(button(r, 'Review vouch'));
  await press(button(r, 'Sign & vouch'));
  expect(mockSubmitVouch).toHaveBeenCalledWith('rrn1subject', '', '');
});

test('one tap takes the offered name while the keyboard is open', async () => {
  const r = await renderVouch();
  await scanned(r, 'rrn:address?addr=rrn1subject&n=Maria');
  expect(
    r.root.findAll(n => n.props.keyboardShouldPersistTaps === 'handled').length,
  ).toBeGreaterThan(0);
});

test('the offered name is saved only when the member takes it', async () => {
  const r = await renderVouch();
  await scanned(r, 'rrn:address?addr=rrn1subject&n=Maria');
  await press(button(r, 'Use that name'));
  expect(field(r, NAME_FIELD).props.value).toBe('Maria');
  await press(button(r, 'Review vouch'));
  await press(button(r, 'Sign & vouch'));
  expect(mockSubmitVouch).toHaveBeenCalledWith('rrn1subject', '', 'Maria');
});

test('a name taken for one person does not follow to the next', async () => {
  const r = await renderVouch();
  await scanned(r, 'rrn:address?addr=rrn1subject&n=Maria');
  await press(button(r, 'Use that name'));
  await press(button(r, 'Back'));
  await scanned(r, 'rrn1another');
  expect(field(r, NAME_FIELD).props.value).toBe('');
  expect(hasText(r, 'call themselves')).toBe(false);
});

test('a named subject is shown with the address before the vouch is signed', async () => {
  const subject = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
  const r = await renderVouch();
  await scanned(r, subject);
  await type(field(r, NAME_FIELD), 'Maria');
  await press(button(r, 'Review vouch'));
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  expect(hasText(r, shortAddress(subject))).toBe(true);
});

const WARNING =
  'Vouch only for someone you know to be a real, separate person. If the operator ends their key as a fake, you lose what this vouch earned you and 0.50 of attestation accuracy besides.';

test('the form asks for no stake, and the review says what a fake would cost', async () => {
  const r = await renderVouch();
  await type(field(r, 'Vouch for'), 'rrn1subject');
  await press(button(r, 'Continue'));
  expect(r.root.findAll(n => n.props.accessibilityLabel === 'Reputation to stake')).toHaveLength(0);
  expect(hasText(r, 'points you put behind your word')).toBe(false);

  await press(button(r, 'Review vouch'));

  expect(hasText(r, WARNING)).toBe(true);
  expect(hasText(r, 'points')).toBe(false);
  expect(hasText(r, 'your stake behind it')).toBe(false);
});

test.each([
  [50, '0.50'],
  [125, '1.25'],
])('after vouching, the station’s figure of %i is what is said', async (fakeCostCenti, shown) => {
  mockSubmitVouch.mockResolvedValue({ok: true, vouchId: 'ab', community: 'c', fakeCostCenti});
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));

  expect(
    hasText(r, `you lose what this vouch earned you and ${shown} of attestation accuracy besides.`),
  ).toBe(true);
  expect(hasText(r, 'staked')).toBe(false);
});

test.each([0, undefined])('with a figure of %s no cost is claimed afterwards', async fakeCostCenti => {
  mockSubmitVouch.mockResolvedValue({ok: true, vouchId: 'ab', community: 'c', fakeCostCenti});
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));

  expect(hasText(r, 'Vouch recorded')).toBe(true);
  expect(hasText(r, 'attestation accuracy')).toBe(false);
});

test('the happy path submits the vouch and shows success with the community', async () => {
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));
  expect(mockSubmitVouch).toHaveBeenCalledWith('rrn1subject', 'I know them', '');
  expect(hasText(r, 'Vouch recorded')).toBe(true);
  expect(hasText(r, 'rrn-phase0')).toBe(true);
});

test('a typed nickname is forwarded to the vouch submit (T1.4.5)', async () => {
  const r = await renderVouch();
  await type(field(r, 'Vouch for'), 'rrn1subject');
  await press(button(r, 'Continue'));
  await type(field(r, 'Their name (kept on your phone)'), 'Maria');
  await type(field(r, 'Your statement'), 'I know them');
  await press(button(r, 'Review vouch'));
  await press(button(r, 'Sign & vouch'));
  // The nickname rides along so the vouching browser can label the subject.
  expect(mockSubmitVouch).toHaveBeenCalledWith('rrn1subject', 'I know them', 'Maria');
});

test('the success screen shows the truthful vouching-chain counts', async () => {
  mockVouchCounts = {data: {given: 3, received: 1}, isError: false};
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));
  expect(hasText(r, 'Your vouching chain')).toBe(true);
  // Given uses the plural; received (1) uses the singular.
  expect(hasText(r, '3 people')).toBe(true);
  expect(hasText(r, '1 person')).toBe(true);
});

test('a singular given count is not pluralised', async () => {
  mockVouchCounts = {data: {given: 1, received: 0}, isError: false};
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));
  expect(hasText(r, '1 person')).toBe(true);
  expect(hasText(r, '0 people')).toBe(true);
});

test('a failed counts read hides the chain line rather than faking a number', async () => {
  mockVouchCounts = {isError: true};
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));
  // The vouch still succeeded — the celebratory screen shows — but no chain line.
  expect(hasText(r, 'Vouch recorded')).toBe(true);
  expect(hasText(r, 'Your vouching chain')).toBe(false);
});

test('a vouch that cannot reach the station surfaces a failure and stays on review', async () => {
  mockSubmitVouch.mockResolvedValue(
    asWriteError(new StationClientError('unreachable', 'ECONNREFUSED')),
  );
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));
  expect(hasText(r, 'Vouch not sent')).toBe(true);
  expect(hasText(r, 'Couldn’t reach your station')).toBe(true);
  // Still on the review step (not the success screen).
  expect(hasText(r, 'Vouch recorded')).toBe(false);
});

const TITLES = [
  'This vouch counts',
  'This vouch doesn’t count yet',
  'This vouch isn’t counting',
  'This vouch never counts',
];

test.each([
  ['counts', 'This vouch counts', 'It counts toward their standing.'],
  ['waiting', 'This vouch doesn’t count yet', 'You don’t need to vouch again.'],
  ['not_enrolled', 'This vouch isn’t counting', 'If either key has been retired, don’t bring it back for this.'],
  ['never', 'This vouch never counts', 'removing a member voids the vouches made before it'],
])('after vouching the member is told the effect: %s', async (effect, title, detail) => {
  mockSubmitVouch.mockResolvedValue({ok: true, vouchId: 'ab', community: 'c', effect});
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));

  expect(hasText(r, title)).toBe(true);
  expect(hasText(r, detail)).toBe(true);
});

test('a station that says nothing leaves the success screen without a claim', async () => {
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));

  expect(hasText(r, 'Vouch recorded')).toBe(true);
  expect(TITLES.filter(title => hasText(r, title))).toEqual([]);
});

test('a founder, whom nobody need vouch for, is not sent looking for a vouch', async () => {
  mockSubmitVouch.mockResolvedValue({ok: true, vouchId: 'ab', community: 'c', effect: 'waiting'});
  const r = await renderVouch();
  await toReview(r);
  await press(button(r, 'Sign & vouch'));

  expect(hasText(r, 'Unless you’re a founder whose key has never been retired, an established member has to vouch for you first.')).toBe(true);
});

test('the first step speaks of no stake', async () => {
  const r = await renderVouch();
  expect(hasText(r, 'give your word that they’re real')).toBe(true);
  expect(hasText(r, 'stake')).toBe(false);
});

test('a statement being written is there when the screen is opened again', async () => {
  const first = await renderVouch();
  await type(field(first, 'Vouch for'), 'rrn1neighbour');
  await press(button(first, 'Continue'));
  await type(field(first, 'Your statement'), 'Known for years');
  act(() => first.unmount());

  const again = await renderVouch();
  expect(field(again, 'Vouch for').props.value).toBe('rrn1neighbour');
  await press(button(again, 'Continue'));
  expect(field(again, 'Your statement').props.value).toBe('Known for years');
});

test('a statement written about one person does not follow to the next', async () => {
  const r = await renderVouch();
  await type(field(r, 'Vouch for'), 'rrn1maria');
  await press(button(r, 'Continue'));
  await type(field(r, 'Your statement'), 'My neighbour for ten years');
  act(() => r.unmount());

  const again = await renderVouch();
  await type(field(again, 'Vouch for'), 'rrn1tom');
  await press(button(again, 'Continue'));
  expect(field(again, 'Your statement').props.value).toBe('');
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
  const first = await renderVouch();
  await press(button(first, 'Scan their QR code'));
  await press(first.root.findAll(n => n.props.accessibilityLabel === 'scan')[0]);
  act(() => first.unmount());

  const again = await renderVouch();
  expect(field(again, 'Vouch for').props.value).toBe('');
});

test.each([
  ['is still on its way', undefined],
  ['has gone', {ok: true, vouchId: 'ab', community: 'c'}],
])('a failed vouch does not come back over a later one that %s', async (_, later) => {
  const answers: ((result: unknown) => void)[] = [];
  mockSubmitVouch.mockImplementation(() => new Promise(resolve => answers.push(resolve)));
  const first = await renderVouch();
  await toReview(first, {address: 'rrn1maria', statement: 'about maria'});
  await press(button(first, 'Sign & vouch'));
  act(() => first.unmount());

  const second = await renderVouch();
  await toReview(second, {address: 'rrn1tom', statement: 'about tom'});
  await press(button(second, 'Sign & vouch'));
  if (later !== undefined) {
    await act(async () => answers[1](later));
  }
  await act(async () => answers[0]({ok: false, failure: appFailure('not-sent', 'locked')}));

  expect(hasText(second, 'about maria')).toBe(false);
  act(() => second.unmount());
  const third = await renderVouch();
  expect(field(third, 'Vouch for').props.value).toBe('');
});
