/**
 * @format
 *
 * The adapter over the notification library, with the library's own checks and
 * only its native module stood in for.
 */
import {NativeModules, Platform} from 'react-native';

const native = {
  addListener: jest.fn(),
  removeListeners: jest.fn(),
  createChannel: jest.fn(async () => {}),
  displayNotification: jest.fn(async () => {}),
  getNotificationSettings: jest.fn(async () => ({authorizationStatus: 1})),
  isChannelBlocked: jest.fn(async () => false),
  openNotificationSettings: jest.fn(async () => {}),
  ANDROID_API_LEVEL: 34,
};

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  NativeModules.NotifeeApiModule = native;
});

const content = {id: 'cases', title: 'A case needs you', body: 'Open the app to see it.'};

function notifier(os: 'android' | 'ios') {
  const {Platform: fresh} = require('react-native') as {Platform: typeof Platform};
  fresh.OS = os;
  require('react-native').NativeModules.NotifeeApiModule = native;
  return (
    require('../src/notifications/notifeeNotifier') as typeof import('../src/notifications/notifeeNotifier')
  ).createNotifeeNotifier();
}

test.each(['android', 'ios'] as const)(
  'on %s the library takes both a notification that alerts and a silent one',
  async os => {
    const adapter = notifier(os);
    await adapter.display(content);
    await adapter.display({...content, quiet: true});
    expect(native.displayNotification).toHaveBeenCalledTimes(2);
  },
);

test('on Android a blocked channel counts as not allowed', async () => {
  const adapter = notifier('android');
  expect(await adapter.allowed()).toBe(true);
  native.isChannelBlocked.mockResolvedValueOnce(true);
  expect(await adapter.allowed()).toBe(false);
});

test('the phone’s notification setting opens on Android through the library', async () => {
  await notifier('android').openPhoneSettings();
  expect(native.openNotificationSettings).toHaveBeenCalled();
});

test('on iOS, where the library opens nothing, the app’s settings page opens', async () => {
  const adapter = notifier('ios');
  const {Linking} = require('react-native');
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);

  await adapter.openPhoneSettings();

  expect(open).toHaveBeenCalled();
  expect(native.openNotificationSettings).not.toHaveBeenCalled();
});

test.each([
  [-1, true],
  [0, false],
  [1, false],
])('with authorization %i the phone was never asked: %s', async (authorizationStatus, never) => {
  native.getNotificationSettings.mockResolvedValueOnce({authorizationStatus});
  expect(await notifier('ios').neverAsked()).toBe(never);
});
