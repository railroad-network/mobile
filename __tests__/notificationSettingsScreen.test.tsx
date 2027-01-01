/**
 * @format
 *
 * The Notification settings screen (T1.3.6). Drives the real screen with prefs,
 * the notifier seam, the background credential, and the wallet session mocked.
 * Asserts: the master + per-kind toggles reflect and persist prefs; enabling
 * background sync requests permission and provisions the credential; disabling it
 * removes the credential; the screen says what the credential is; and a locked wallet disables the background-sync toggle.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import {Platform} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {NotificationSettings} from '../src/screens/main/NotificationSettings';
import {
  getPrefs,
  setKindEnabled,
  setNotificationsEnabled,
  type NotificationPrefs,
} from '../src/notifications/notificationPrefs';
import {getNotifier} from '../src/notifications/Notifications';
import {
  disableBackgroundSync,
  enableBackgroundSync,
} from '../src/network/backgroundCredential';
import {requestBatteryExemption} from '../src/notifications/batteryOptimization';
import {loadPairedStations} from '../src/network/pairedStation';
import {useWalletSession} from '../src/wallet/WalletSession';

jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, [])};
});

jest.mock('../src/notifications/notificationPrefs', () => {
  const actual = jest.requireActual('../src/notifications/notificationPrefs');
  return {
    ...actual,
    getPrefs: jest.fn(),
    setNotificationsEnabled: jest.fn(),
    setKindEnabled: jest.fn(),
  };
});

jest.mock('../src/notifications/Notifications', () => ({getNotifier: jest.fn()}));

jest.mock('../src/network/backgroundCredential', () => ({
  enableBackgroundSync: jest.fn(),
  disableBackgroundSync: jest.fn(),
}));

jest.mock('../src/wallet/WalletSession', () => ({useWalletSession: jest.fn()}));

jest.mock('../src/network/pairedStation', () => ({loadPairedStations: jest.fn()}));

jest.mock('../src/notifications/batteryOptimization', () => ({
  requestBatteryExemption: jest.fn().mockResolvedValue(true),
}));

const mockGetPrefs = getPrefs as jest.Mock;
const mockSetMaster = setNotificationsEnabled as jest.Mock;
const mockSetKind = setKindEnabled as jest.Mock;
const mockGetNotifier = getNotifier as jest.Mock;
const mockEnable = enableBackgroundSync as jest.Mock;
const mockDisable = disableBackgroundSync as jest.Mock;
const mockSession = useWalletSession as jest.Mock;
const mockStations = loadPairedStations as jest.Mock;

const PREFS: NotificationPrefs = {
  notificationsEnabled: true,
  backgroundSyncEnabled: false,
  kinds: {},
};

const requestPermission = jest.fn().mockResolvedValue(true);
const fakeWallet = {address: 'rrn1self'} as never;
const mockNav = {navigate: jest.fn(), goBack: jest.fn()};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetPrefs.mockResolvedValue(PREFS);
  mockSetMaster.mockImplementation(async (v: boolean) => ({...PREFS, notificationsEnabled: v}));
  mockSetKind.mockImplementation(async () => PREFS);
  mockGetNotifier.mockReturnValue({
    requestPermission,
    ensureChannel: jest.fn(),
    display: jest.fn(),
    allowed: async () => true,
    neverAsked: async () => false,
  });
  mockEnable.mockResolvedValue({...PREFS, backgroundSyncEnabled: true});
  mockDisable.mockResolvedValue(PREFS);
  mockSession.mockReturnValue({wallet: fakeWallet});
  mockStations.mockResolvedValue([{address: 'rrn1station'}]);
});

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: {x: 0, y: 0, width: 390, height: 844},
          insets: {top: 47, left: 0, right: 0, bottom: 34},
        }}>
        <ThemeProvider>
          <NotificationSettings
            navigation={mockNav as never}
            route={{key: 'NotificationSettings', name: 'NotificationSettings'} as never}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return tree;
}

function switchFor(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  return tree.root.find(
    node =>
      node.props.accessibilityLabel === label && typeof node.props.onValueChange === 'function',
  );
}

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAll(node => typeof node.type === 'string' && node.children.length > 0)
    .flatMap(node => node.children)
    .filter((c): c is string => typeof c === 'string')
    .join(' ');
}

async function toggle(tree: ReactTestRenderer.ReactTestRenderer, label: string, next: boolean) {
  await act(async () => {
    await switchFor(tree, label).props.onValueChange(next);
  });
}

describe('Notification settings screen', () => {
  it('renders the master and per-kind toggles', async () => {
    const tree = await render();
    expect(switchFor(tree, 'Local notifications')).toBeTruthy();
    expect(switchFor(tree, 'Incoming payments')).toBeTruthy();
    expect(switchFor(tree, 'Payments settled')).toBeTruthy();
  });

  it('turning the master on requests permission and persists', async () => {
    mockGetPrefs.mockResolvedValue({...PREFS, notificationsEnabled: false});
    const tree = await render();
    await toggle(tree, 'Local notifications', true);
    expect(requestPermission).toHaveBeenCalled();
    expect(mockSetMaster).toHaveBeenCalledWith(true);
  });

  it('toggling a kind persists that kind', async () => {
    const tree = await render();
    await toggle(tree, 'Payments confirmed', true);
    expect(mockSetKind).toHaveBeenCalledWith('confirmation_received', true);
  });

  it('enabling background sync stores the credential and requests battery exemption', async () => {
    const tree = await render();
    await toggle(tree, 'Sync while the app is closed', true);
    expect(mockEnable).toHaveBeenCalledWith(fakeWallet);
    expect(switchFor(tree, 'Sync while the app is closed').props.value).toBe(true);
    expect(requestBatteryExemption as jest.Mock).toHaveBeenCalled();
    expect(mockDisable).not.toHaveBeenCalled();
  });

  it('disabling background sync removes the credential and shows it off', async () => {
    mockGetPrefs.mockResolvedValue({...PREFS, backgroundSyncEnabled: true});
    const tree = await render();
    await toggle(tree, 'Sync while the app is closed', false);
    expect(mockDisable).toHaveBeenCalled();
    expect(mockEnable).not.toHaveBeenCalled();
    expect(switchFor(tree, 'Sync while the app is closed').props.value).toBe(false);
  });

  it.each([
    ['android', 'even while the phone is locked'],
    ['ios', 'whenever the phone is unlocked'],
  ] as const)('says on %s what the second copy of the key is, before it is on', async (os, when) => {
    Object.defineProperty(Platform, 'OS', {value: os, configurable: true});
    const tree = await render();
    const text = textOf(tree);
    expect(switchFor(tree, 'Sync while the app is closed').props.value).toBe(false);
    expect(text).toContain('second copy of your signing key');
    expect(text).toContain(`without your passphrase or fingerprint`);
    expect(text).toContain(when);
  });

  it('with no station paired background sync cannot be turned on, and says why', async () => {
    mockStations.mockResolvedValue([]);
    const tree = await render();
    expect(switchFor(tree, 'Sync while the app is closed').props.disabled).toBe(true);
    expect(textOf(tree)).toContain('Pair with a station first');
  });

  it('with no station paired background sync that is on can still be turned off', async () => {
    mockStations.mockResolvedValue([]);
    mockGetPrefs.mockResolvedValue({...PREFS, backgroundSyncEnabled: true});
    const tree = await render();
    expect(switchFor(tree, 'Sync while the app is closed').props.disabled).toBe(false);
  });

  it('a locked wallet disables background sync and shows the unlock hint', async () => {
    mockSession.mockReturnValue({wallet: null});
    const tree = await render();
    expect(switchFor(tree, 'Sync while the app is closed').props.disabled).toBe(true);
    expect(textOf(tree)).toContain('Unlock to change this');
  });
});

const BLOCKED = 'Your phone is blocking notifications';
const openPhoneSettings = jest.fn(async () => {});

function phoneAllows(allowed: boolean, prefs: Partial<NotificationPrefs> = {}) {
  mockGetPrefs.mockResolvedValue({...PREFS, backgroundSyncEnabled: true, ...prefs});
  mockGetNotifier.mockReturnValue({
    requestPermission,
    allowed: async () => allowed,
    neverAsked: async () => false,
    openPhoneSettings,
  });
}

test('says that the phone is blocking, with a way to its setting', async () => {
  phoneAllows(false);
  const tree = await render();
  expect(textOf(tree)).toContain(BLOCKED);

  await act(async () => {
    tree.root
      .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
      .find(n => n.findAll(c => c.children.includes('Open phone settings')).length > 0)!
      .props.onPress();
  });
  expect(openPhoneSettings).toHaveBeenCalled();
});

test.each([
  ['the phone allows them', () => phoneAllows(true)],
  ['notifications are off', () => phoneAllows(false, {notificationsEnabled: false})],
  ['nothing syncs while the app is closed', () => phoneAllows(false, {backgroundSyncEnabled: false})],
])('says nothing of blocking when %s', async (_, set) => {
  set();
  const tree = await render();
  expect(textOf(tree)).not.toContain(BLOCKED);
});

const button = (tree: ReactTestRenderer.ReactTestRenderer, words: string) =>
  tree.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
    .find(n => n.findAll(c => c.children.includes(words)).length > 0);

test('a phone never asked is not called blocking, and the button asks it', async () => {
  phoneAllows(false);
  mockGetNotifier.mockReturnValue({
    requestPermission,
    allowed: async () => false,
    neverAsked: async () => true,
    openPhoneSettings,
  });
  const tree = await render();
  expect(textOf(tree)).toContain('Notifications aren’t allowed yet');
  expect(textOf(tree)).not.toContain(BLOCKED);

  await act(async () => button(tree, 'Allow notifications')!.props.onPress());

  expect(requestPermission).toHaveBeenCalled();
  expect(openPhoneSettings).not.toHaveBeenCalled();
});

test('nothing is said of blocking while the phone is still being asked', async () => {
  let allowed = false;
  let answer!: () => void;
  mockGetPrefs.mockResolvedValue(PREFS);
  mockGetNotifier.mockReturnValue({
    requestPermission: () =>
      new Promise<boolean>(resolve => {
        answer = () => {
          allowed = true;
          resolve(true);
        };
      }),
    allowed: async () => allowed,
    neverAsked: async () => false,
    openPhoneSettings,
  });
  const tree = await render();

  await act(async () => {
    switchFor(tree, 'Sync while the app is closed').props.onValueChange(true);
  });
  expect(textOf(tree)).not.toContain(BLOCKED);

  await act(async () => answer());
  expect(textOf(tree)).not.toContain(BLOCKED);
});
