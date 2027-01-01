import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

import {getNotifier} from './Notifications';
import type {NotificationPrefs} from './notificationPrefs';

/**
 * Whether the member has asked to be told of things and the phone won't let the
 * app. Only a sync while the app is closed raises a notification, so asking
 * takes that switch as well as the main one.
 */
export function useNotificationsBlocked(prefs: NotificationPrefs | null | undefined): boolean {
  const asked = prefs?.notificationsEnabled === true && prefs.backgroundSyncEnabled;
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    let active = true;
    const check = () => {
      getNotifier()
        ?.allowed()
        .then(allowed => active && setRefused(!allowed))
        .catch(() => {});
    };
    check();
    // The member comes back from the phone's settings.
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        check();
      }
    });
    return () => {
      active = false;
      appState.remove();
    };
  }, [prefs]);

  return asked && refused;
}
