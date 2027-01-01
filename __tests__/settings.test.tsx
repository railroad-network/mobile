/**
 * @format
 *
 * Settings (T1.2.8). Drives the real Settings screen over mocked identity /
 * profile / recovery / wallet seams, asserting: the sections render, the nickname
 * edit persists (and refreshes identity), the biometric toggle calls through, the
 * theme buttons are selectable, and the rows navigate to their sub-flows.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {Settings} from '../src/screens/main/Settings';
import {SCREEN_LOCK_WARNING} from '../src/wallet/lockWarning';

const mockNav = {navigate: jest.fn()};
jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {
    useNavigation: () => mockNav,
    useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, []),
  };
});

const IDENTITY = {address: 'rrn1qme', nickname: 'asa_wren', community: 'Blue Ridge Collective'};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => ({data: IDENTITY}),
  useRefreshIdentity: () => async () => {},
}));

let mockProfile: {nickname?: string};
let mockLocked: boolean | Error;
const mockSaveProfile = jest.fn(async (_patch: unknown) => {});
jest.mock('../src/wallet/profile', () => ({
  loadProfile: () => Promise.resolve(mockProfile),
  saveProfile: (patch: unknown) => mockSaveProfile(patch),
}));

jest.mock('../src/wallet/recoveryConfig', () => ({loadRecoveryConfig: () => Promise.resolve(null)}));
jest.mock('../src/wallet/heldShards', () => ({loadHeldShards: () => Promise.resolve({})}));

let mockPaired: Array<{address: string; host: string; port: number; pairedAt: number; name?: string}>;
jest.mock('../src/network/pairedStation', () => ({
  loadPairedStations: () => Promise.resolve(mockPaired),
}));

const mockActive = {station: null, isLoading: false, needsChoice: false};
jest.mock('../src/network/useStation', () => ({
  useActiveStation: () => mockActive,
}));

let mockPrefs: {notificationsEnabled: boolean; backgroundSyncEnabled: boolean} | null;
jest.mock('../src/notifications/notificationPrefs', () => ({
  ...jest.requireActual('../src/notifications/notificationPrefs'),
  getPrefs: () => (mockPrefs === null ? new Promise(() => {}) : Promise.resolve(mockPrefs)),
}));

let mockAllowed = true;
jest.mock('../src/notifications/Notifications', () => ({
  getNotifier: () => ({allowed: async () => mockAllowed, neverAsked: async () => false}),
}));

const mockSetBiometric = jest.fn(async (_enabled: boolean) => {});
jest.mock('../src/wallet/Wallet', () => ({
  isBiometricUnlockOn: () =>
    mockLocked instanceof Error ? Promise.reject(mockLocked) : Promise.resolve(mockLocked),
  setBiometricUnlock: (v: boolean) => mockSetBiometric(v),
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderSettings(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <QueryClientProvider client={new QueryClient()}>
          <ThemeProvider>
            <Settings />
          </ThemeProvider>
        </QueryClientProvider>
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
const control = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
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

beforeEach(() => {
  jest.clearAllMocks();
  mockProfile = {nickname: 'asa_wren'};
  mockLocked = true;
  mockPaired = [];
  mockActive.needsChoice = false;
  mockPrefs = null;
});

test('renders the settings sections', async () => {
  const r = await renderSettings();
  expect(hasText(r, 'Settings')).toBe(true);
  expect(hasText(r, 'Change passphrase')).toBe(true);
  expect(hasText(r, 'Social recovery')).toBe(true);
  expect(hasText(r, 'Theme')).toBe(true);
  expect(hasText(r, 'English')).toBe(true);
  expect(hasText(r, 'Factory reset')).toBe(true);
  expect(hasText(r, 'Export wallet')).toBe(true);
});

test('the security and advanced rows navigate to their flows', async () => {
  const r = await renderSettings();
  await press(control(r, 'Change passphrase'));
  expect(mockNav.navigate).toHaveBeenCalledWith('ChangePassphrase');
  await press(control(r, 'Export wallet'));
  expect(mockNav.navigate).toHaveBeenCalledWith('ExportWallet');
  await press(control(r, 'Factory reset'));
  expect(mockNav.navigate).toHaveBeenCalledWith('FactoryReset', {nickname: 'asa_wren'});
});

test('editing and saving the nickname persists it', async () => {
  const r = await renderSettings();
  await type(field(r, 'Local nickname'), 'river_fox');
  await press(control(r, 'Save'));
  expect(mockSaveProfile).toHaveBeenCalledWith({nickname: 'river_fox'});
});

const lockSwitch = (r: Renderer): Instance =>
  r.root.find(
    n => n.props.accessibilityLabel === 'Require biometrics to unlock' && typeof n.props.onValueChange === 'function',
  );

test('toggling biometrics calls through', async () => {
  const r = await renderSettings();
  await act(async () => {
    lockSwitch(r).props.onValueChange(false);
  });
  expect(mockSetBiometric).toHaveBeenCalledWith(false);
});

test('the screen-lock warning is beside the switch before it is turned on', async () => {
  mockLocked = false;
  const r = await renderSettings();
  expect(lockSwitch(r).props.value).toBe(false);
  expect(hasText(r, SCREEN_LOCK_WARNING)).toBe(true);
});

test('the switch does not claim a lock when what is stored cannot be read back', async () => {
  const r = await renderSettings();
  mockLocked = new Error('storage read failed');
  await act(async () => {
    lockSwitch(r).props.onValueChange(false);
  });
  expect(lockSwitch(r).props.value).toBe(false);
});

test('the switch shows what is stored after a change that was refused', async () => {
  mockLocked = false;
  mockSetBiometric.mockRejectedValueOnce(new Error('refused'));
  const r = await renderSettings();
  await act(async () => {
    lockSwitch(r).props.onValueChange(true);
  });
  expect(lockSwitch(r).props.value).toBe(false);
  expect(hasText(r, 'Your phone did not turn the lock on.')).toBe(true);
});

test('the theme options are selectable', async () => {
  const r = await renderSettings();
  await press(control(r, 'Theme: Dark'));
  await press(control(r, 'Theme: System'));
  // No throw; the theme buttons are wired to setMode.
  expect(control(r, 'Theme: Light')).toBeTruthy();
});

test('with no paired station, the pairing row opens discovery', async () => {
  const r = await renderSettings();
  expect(hasText(r, 'Not paired — find a station on your network')).toBe(true);
  await press(control(r, 'Station pairing'));
  expect(mockNav.navigate).toHaveBeenCalledWith('Join', {origin: 'settings'});
});

test('when paired, the pairing row summarises and opens the paired list', async () => {
  mockPaired = [
    {address: 'rrn1evening', host: 'evening.local', port: 7500, pairedAt: 1000, name: 'Evening Ridge'},
  ];
  const r = await renderSettings();
  expect(hasText(r, 'Paired with rrn1evening · “\u2068Evening Ridge\u2069”')).toBe(true);
  await press(control(r, 'Station pairing'));
  expect(mockNav.navigate).toHaveBeenCalledWith('PairedStations');
});

test('a typed host is not quoted as the station’s name', async () => {
  mockPaired = [
    {address: 'rrn1evening', host: 'evening.local', port: 7500, pairedAt: 1000, name: 'evening.local'},
  ];
  const r = await renderSettings();
  expect(hasText(r, 'Paired with rrn1evening')).toBe(true);
  expect(hasText(r, '“')).toBe(false);
});

test('multiple paired stations are counted', async () => {
  mockPaired = [
    {address: 'rrn1a', host: 'a.local', port: 7500, pairedAt: 1000},
    {address: 'rrn1b', host: 'b.local', port: 7500, pairedAt: 2000},
  ];
  const r = await renderSettings();
  expect(hasText(r, 'Paired with 2 stations')).toBe(true);
});

test('background sync reads as on when it has a station to sync', async () => {
  mockPrefs = {notificationsEnabled: true, backgroundSyncEnabled: true};
  const r = await renderSettings();
  expect(hasText(r, 'On · background sync')).toBe(true);
  expect(hasText(r, 'paused')).toBe(false);
});

test('background sync reads as paused while a station has to be chosen', async () => {
  mockPrefs = {notificationsEnabled: true, backgroundSyncEnabled: true};
  mockActive.needsChoice = true;
  const r = await renderSettings();
  expect(hasText(r, 'On · background sync paused until you choose a station')).toBe(true);
});

test('the notifications row says when the phone is blocking them', async () => {
  mockPrefs = {notificationsEnabled: true, backgroundSyncEnabled: true};
  mockAllowed = false;
  const r = await renderSettings();
  expect(
    r.root.findAll(n => (n.type as unknown as string) === 'Text' && n.children.includes('Blocked by your phone')),
  ).not.toHaveLength(0);
  mockAllowed = true;
});
