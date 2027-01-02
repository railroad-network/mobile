/**
 * @format
 *
 * Factory reset (T1.2.8): the erase is gated behind typing the exact nickname,
 * and once confirmed it clears the store and refreshes the wallet session (which
 * returns the app to onboarding).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {FactoryReset} from '../src/screens/main/FactoryReset';

const mockReset = jest.fn(async () => {});
jest.mock('../src/wallet/Wallet', () => ({factoryReset: () => mockReset()}));

const mockForget = jest.fn(async () => {
  expect(mockReset).not.toHaveBeenCalled();
});
jest.mock('../src/notifications/inquiryNotification', () => ({
  forgetInquiries: () => mockForget(),
}));

const mockRefresh = jest.fn(async () => {});
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({hasWallet: true, refresh: mockRefresh}),
}));

const metrics = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 47, left: 0, right: 0, bottom: 34}};

function nav() {
  return {goBack: jest.fn()} as any;
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function render(nickname = 'asa_wren'): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <FactoryReset navigation={nav()} route={{params: {nickname}} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const button = (r: Renderer, name: string): Instance =>
  r.root.find(n => n.props.accessibilityRole === 'button' && (n.props.accessibilityLabel === name || textOf(n).includes(name)));
const field = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function');
async function press(node: Instance): Promise<void> {
  await act(async () => node.props.onPress?.());
}
async function type(node: Instance, t: string): Promise<void> {
  await act(async () => node.props.onChangeText?.(t));
}

beforeEach(() => jest.clearAllMocks());

test('the erase is blocked until the nickname matches', async () => {
  const r = await render();
  await type(field(r, 'Nickname'), 'wrong');
  await press(button(r, 'Erase this wallet'));
  expect(mockReset).not.toHaveBeenCalled();
});

test('a nickname cannot reorder the instruction, and is typed as it reads', async () => {
  const r = await render('asa\u202E_wren ');
  expect(textOf(r.root)).toContain('\u2068asa_wren\u2069');
  expect(textOf(r.root)).not.toContain('\u202E');
  await type(field(r, 'Nickname'), 'asa_wren');
  await press(button(r, 'Erase this wallet'));
  expect(mockReset).toHaveBeenCalled();
});

test('a nickname that draws as nothing does not open the gate by itself', async () => {
  const r = await render('\u3164');
  await press(button(r, 'Erase this wallet'));
  expect(button(r, 'Erase this wallet').props.accessibilityState?.disabled).toBe(true);
});

// The route can carry no nickname at all while the identity is still loading.
test.each(['', ' '])('nothing typed never opens the gate for %j', async nickname => {
  const r = await render(nickname);
  await press(button(r, 'Erase this wallet'));
  await type(field(r, 'Nickname'), '  ');
  await press(button(r, 'Erase this wallet'));
  expect(button(r, 'Erase this wallet').props.accessibilityState?.disabled).toBe(true);
  expect(mockReset).not.toHaveBeenCalled();
});

test('a nickname that draws as nothing can still be typed back', async () => {
  const r = await render('\u3164');
  await type(field(r, 'Nickname'), '\u3164');
  await press(button(r, 'Erase this wallet'));
  expect(mockReset).toHaveBeenCalled();
});

test('typing the exact nickname erases and refreshes the session', async () => {
  const r = await render();
  await type(field(r, 'Nickname'), 'asa_wren');
  await press(button(r, 'Erase this wallet'));
  expect(mockReset).toHaveBeenCalled();
  expect(mockRefresh).toHaveBeenCalled();
});

test('the reset takes inquiry notifications down before it forgets which they are', async () => {
  const r = await render();
  await type(field(r, 'Nickname'), 'asa_wren');
  await press(button(r, 'Erase this wallet'));
  expect(mockForget).toHaveBeenCalled();
  expect(mockReset).toHaveBeenCalled();
});

test('says a saved export can undo the erase, as the recovery circle can', async () => {
  const r = await render();
  expect(
    r.root.findAll(
      n =>
        (n.type as unknown as string) === 'Text' &&
        textOf(n).includes('Unless you have a recovery circle, or a wallet export whose passphrase you remember'),
    ),
  ).not.toHaveLength(0);
});
