import {useCallback, useState} from 'react';
import {View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';

import {Button} from '../../components';
import {useMyCases} from '../../ledger';
import {notificationCopy as copy} from '../../notifications/notificationCopy';
import {
  getPrefs,
  setBlockedNoticeDismissed,
  shouldNotify,
  type NotificationPrefs,
} from '../../notifications/notificationPrefs';
import {useNotificationBarrier} from '../../notifications/useNotificationBarrier';
import {useTheme} from '../../theme';
import {NotificationBarrierBanner} from './NotificationBarrierBanner';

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
  const barrier = useNotificationBarrier(prefs);
  const cases = useMyCases();
  const caseWaits =
    !cases.isError && cases.data?.cards.some(card => card.your_move !== null) === true;

  if (barrier === undefined || prefs === undefined || prefs.blockedNoticeDismissed) {
    return null;
  }
  if (!caseWaits && !(paymentWaits && shouldNotify(prefs, 'proposal_received'))) {
    return null;
  }
  return (
    <View style={{paddingHorizontal: theme.spacing.lg}}>
      <NotificationBarrierBanner
        barrier={barrier}
        onAsked={() => setPrefs({...prefs})}
        extra={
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
        }>
        {copy.whereWaiting[barrier]}
      </NotificationBarrierBanner>
    </View>
  );
}
