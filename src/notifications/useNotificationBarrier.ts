import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

import {getNotifier} from './Notifications';
import {notifiesInBackground, type NotificationPrefs} from './notificationPrefs';

/** `unasked` is a phone whose permission prompt was never shown. */
export type NotificationBarrier = 'blocked' | 'unasked';

/** What keeps the notifications the member has asked for from showing. */
export function useNotificationBarrier(
  prefs: NotificationPrefs | null | undefined,
): NotificationBarrier | undefined {
  const asked = prefs !== null && prefs !== undefined && notifiesInBackground(prefs);
  const [barrier, setBarrier] = useState<NotificationBarrier>();

  useEffect(() => {
    let active = true;
    const check = async () => {
      const notifier = getNotifier();
      if (notifier === null) {
        return;
      }
      const found = (await notifier.allowed())
        ? undefined
        : (await notifier.neverAsked())
          ? 'unasked'
          : 'blocked';
      if (active) {
        setBarrier(found);
      }
    };
    const recheck = () => {
      check().catch(() => {});
    };
    recheck();
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        recheck();
      }
    });
    return () => {
      active = false;
      appState.remove();
    };
  }, [prefs]);

  return asked ? barrier : undefined;
}
