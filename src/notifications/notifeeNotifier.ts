/**
 * The {@link @notifee/react-native}-backed {@link Notifier} (T1.3.6).
 *
 * The only file that imports notifee. Registered in `index.js` via
 * {@link registerNotifier} so the rest of the app talks to the seam, not the
 * native module — which keeps notifee out of the Jest environment (it has no
 * mock there) and confines all platform detail to this file.
 *
 * Notifications go through a single Android channel; iOS has no channel concept.
 * Permission is requested lazily (when the user enables notifications), not at
 * launch.
 */
import {Linking, Platform} from 'react-native';
import notifee, {
  AndroidImportance,
  AndroidVisibility,
  AuthorizationStatus,
} from '@notifee/react-native';

import type {NotificationContent, Notifier} from './Notifications';

/** The Android channel all local notifications post to. */
const CHANNEL_ID = 'rrn-ledger';
const CHANNEL_NAME = 'Payments';

function isAuthorized({
  authorizationStatus,
}: {
  authorizationStatus: AuthorizationStatus;
}): boolean {
  return (
    authorizationStatus === AuthorizationStatus.AUTHORIZED ||
    authorizationStatus === AuthorizationStatus.PROVISIONAL
  );
}

class NotifeeNotifier implements Notifier {
  private channelReady = false;

  async requestPermission(): Promise<boolean> {
    return isAuthorized(await notifee.requestPermission());
  }

  async allowed(): Promise<boolean> {
    // The settings speak for the whole app; a member can also block the channel.
    return (
      isAuthorized(await notifee.getNotificationSettings()) &&
      !(await notifee.isChannelBlocked(CHANNEL_ID))
    );
  }

  async neverAsked(): Promise<boolean> {
    const {authorizationStatus} = await notifee.getNotificationSettings();
    return authorizationStatus === AuthorizationStatus.NOT_DETERMINED;
  }

  async ensureChannel(): Promise<void> {
    if (this.channelReady) {
      return;
    }
    // Idempotent on Android; a no-op that resolves on iOS.
    await notifee.createChannel({
      id: CHANNEL_ID,
      name: CHANNEL_NAME,
      importance: AndroidImportance.HIGH,
    });
    this.channelReady = true;
  }

  async display(content: NotificationContent): Promise<void> {
    await this.ensureChannel();
    await notifee.displayNotification({
      id: content.id,
      title: content.title,
      body: content.body,
      android: {
        channelId: CHANNEL_ID,
        // A phone set to hide sensitive notifications hides the amount and the
        // address on its lock screen.
        visibility: AndroidVisibility.PRIVATE,
        pressAction: {id: 'default'},
        smallIcon: 'ic_launcher',
        onlyAlertOnce: content.quiet === true,
      },
      ios: content.quiet ? {interruptionLevel: 'passive'} : undefined,
    });
  }

  async shown(id: string): Promise<{title?: string; body?: string} | undefined> {
    const all = await notifee.getDisplayedNotifications();
    return all.find(displayed => displayed.id === id)?.notification;
  }

  async withdraw(id: string): Promise<void> {
    await notifee.cancelNotification(id);
  }

  async openPhoneSettings(): Promise<void> {
    // The library opens nothing on iOS.
    if (Platform.OS === 'android') {
      await notifee.openNotificationSettings();
    } else {
      await Linking.openSettings();
    }
  }
}

/** Builds the notifee-backed notifier for registration in `index.js`. */
export function createNotifeeNotifier(): Notifier {
  return new NotifeeNotifier();
}
