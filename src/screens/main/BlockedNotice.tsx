import {useCallback, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';

import {Banner, Button} from '../../components';
import {useMyCases} from '../../ledger';
import {getNotifier} from '../../notifications/Notifications';
import {notificationCopy as copy} from '../../notifications/notificationCopy';
import {
  getPrefs,
  setBlockedNoticeDismissed,
  type NotificationPrefs,
} from '../../notifications/notificationPrefs';
import {useNotificationsBlocked} from '../../notifications/useNotificationsBlocked';
import {useTheme} from '../../theme';

export function BlockedNotice({paymentWaits}: {paymentWaits: boolean}) {
  const theme = useTheme();
  const [prefs, setPrefs] = useState<NotificationPrefs>();
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getPrefs()
        .then(p => active && setPrefs(p))
        .catch(() => {});
      return () => {
        active = false;
      };
    }, []),
  );
  const blocked = useNotificationsBlocked(prefs);
  const cases = useMyCases();
  const caseWaits =
    !cases.isError && cases.data?.cards.some(card => card.your_move !== null) === true;

  if (!blocked || prefs?.blockedNoticeDismissed || !(paymentWaits || caseWaits)) {
    return null;
  }
  return (
    <View style={{paddingHorizontal: theme.spacing.lg}}>
      <Banner
        variant="warning"
        title={copy.blockedTitle}
        action={
          <View style={styles.actions}>
            <Button variant="primary" size="sm" onPress={() => getNotifier()?.openPhoneSettings()}>
              {copy.openPhoneSettings}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setBlockedNoticeDismissed()
                  .then(setPrefs)
                  .catch(() => {});
              }}>
              {copy.gotIt}
            </Button>
          </View>
        }>
        {copy.blockedWhereWaiting}
      </Banner>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: {flexDirection: 'row', alignItems: 'center', gap: 8},
});
