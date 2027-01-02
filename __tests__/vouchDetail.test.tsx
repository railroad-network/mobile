/**
 * @format
 *
 * A saved name on the vouch detail screen: shown with the address, editable,
 * and removable. Drives the real screen over a mocked nickname store.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {shortAddress} from '../src/ledger';
import {VouchDetail} from '../src/screens/main/VouchDetail';
import {ThemeProvider} from '../src/theme';

const SUBJECT =
  'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';
const FIELD = 'Their name (kept on your phone)';

let mockNames: Record<string, string>;
let mockLoad: () => Promise<Record<string, string>>;
const mockSave = jest.fn(async (address: string, name: string) => {
  if (name.trim() === '') {
    delete mockNames[address];
  } else {
    mockNames[address] = name.trim();
  }
});
jest.mock('../src/wallet/vouchNicknames', () => ({
  loadVouchNicknames: () => mockLoad(),
  NICKNAME_MAX: 200,
  saveVouchNickname: (address: string, name: string) => mockSave(address, name),
}));

const vouch = {
  vouch_id: 'ab'.repeat(32),
  voucher_address: 'rrn1voucher',
  subject_address: SUBJECT,
  statement: 'I know them',
  community: 'rrn-phase0',
  issued_at: 1_700_000_000,
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function render(
  mode: 'given' | 'received' = 'given',
  effect?: 'waiting',
): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: {x: 0, y: 0, width: 390, height: 844},
          insets: {top: 47, left: 0, right: 0, bottom: 34},
        }}>
        <ThemeProvider>
          <VouchDetail
            navigation={{goBack: jest.fn()} as never}
            route={{params: {vouch: {...vouch, effect}, mode}} as never}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

const textOf = (node: Instance): string =>
  node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text),
  ).length > 0;
const fields = (r: Renderer) =>
  r.root.findAll(
    n => n.props.accessibilityLabel === FIELD && n.props.onChangeText,
  );
const buttons = (r: Renderer, name: string) =>
  r.root.findAll(
    n => n.props.accessibilityRole === 'button' && textOf(n) === name,
  );
const press = (r: Renderer, name: string) =>
  act(async () => {
    buttons(r, name)[0].props.onPress();
  });
const type = (r: Renderer, value: string) =>
  act(async () => {
    fields(r)[0].props.onChangeText(value);
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockNames = {[SUBJECT]: 'Maria'};
  mockLoad = async () => ({...mockNames});
});

test('a saved name is drawn isolated, with the address', async () => {
  mockNames = {[SUBJECT]: 'Maria\u202e'};
  const r = await render();
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
  expect(hasText(r, shortAddress(SUBJECT))).toBe(true);
});

test('a saved name can be edited', async () => {
  const r = await render();
  expect(fields(r)[0].props.value).toBe('Maria');
  expect(buttons(r, 'Save name')).toHaveLength(0);
  await type(r, 'Maria from the mill');
  await press(r, 'Save name');
  expect(mockSave).toHaveBeenCalledWith(SUBJECT, 'Maria from the mill');
  expect(hasText(r, '\u2068Maria from the mill\u2069')).toBe(true);
  expect(buttons(r, 'Save name')).toHaveLength(0);
});

test('a saved name can be removed', async () => {
  const r = await render();
  await press(r, 'Remove name');
  expect(mockSave).toHaveBeenCalledWith(SUBJECT, '');
  expect(fields(r)[0].props.value).toBe('');
  expect(hasText(r, 'Maria')).toBe(false);
  expect(buttons(r, 'Remove name')).toHaveLength(0);
});

test('a name that could not be saved says so and keeps what was typed', async () => {
  mockSave.mockRejectedValueOnce(new Error('keystore write failed'));
  const r = await render();
  await type(r, 'Mary');
  await press(r, 'Save name');
  expect(hasText(r, 'Couldn’t save the name')).toBe(true);
  expect(fields(r)[0].props.value).toBe('Mary');
  expect(hasText(r, '\u2068Maria\u2069')).toBe(true);
});

test('the editor waits for the saved name, so nothing typed is overwritten', async () => {
  mockLoad = () => new Promise(() => {});
  const r = await render();
  expect(fields(r)).toHaveLength(0);
});

test('nothing can be typed or pressed while a name is being saved', async () => {
  let finish!: () => void;
  mockSave.mockImplementationOnce(
    () => new Promise<void>(resolve => (finish = resolve)),
  );
  const r = await render();
  await type(r, 'Mary');
  await press(r, 'Save name');

  expect(fields(r)[0].props.editable).toBe(false);
  expect(buttons(r, 'Save name')[0].props.accessibilityState.disabled).toBe(true);
  expect(buttons(r, 'Remove name')[0].props.accessibilityState.disabled).toBe(true);
  await act(async () => finish());
  expect(fields(r)[0].props.editable).toBe(true);
});

test('a saved name that cannot be read says so', async () => {
  mockLoad = () => Promise.reject(new Error('keystore read failed'));
  const r = await render();
  expect(hasText(r, 'Couldn’t read the saved name')).toBe(true);
  expect(fields(r)).toHaveLength(0);
});

test('one tap saves while the keyboard is open', async () => {
  const r = await render();
  expect(
    r.root.findAll(n => n.props.keyboardShouldPersistTaps === 'handled').length,
  ).toBeGreaterThan(0);
});

test('someone who vouched for you has no name to edit', async () => {
  const r = await render('received');
  expect(fields(r)).toHaveLength(0);
});

test('a vouch the member made says why it does not count yet, and what to do', async () => {
  const r = await render('given', 'waiting');
  expect(hasText(r, 'This vouch doesn’t count yet')).toBe(true);
  expect(hasText(r, 'your standing reaches 2.0')).toBe(true);
});

test('a vouch received says nothing of its effect', async () => {
  const r = await render('received', 'waiting');
  expect(hasText(r, 'This vouch doesn’t count yet')).toBe(false);
});

test('the detail has no stake line', async () => {
  const r = await render('given');
  expect(hasText(r, 'Reputation staked')).toBe(false);
});
