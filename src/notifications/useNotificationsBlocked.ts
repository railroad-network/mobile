import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

import {getNotifier} from './Notifications';
import {notifiesInBackground, type NotificationPrefs} from './notificationPrefs';

export function useNotificationsBlocked(prefs: NotificationPrefs | null | undefined): boolean {
  const asked = prefs !== null && prefs !== undefined && notifiesInBackground(prefs);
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
