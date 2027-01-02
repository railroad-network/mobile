import type {ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';

import {Banner, Button} from '../../components';
import {getNotifier} from '../../notifications/Notifications';
import {notificationCopy as copy} from '../../notifications/notificationCopy';
import type {NotificationBarrier} from '../../notifications/useNotificationBarrier';

/** The warning that notifications won't show, with the way to change that. */
export function NotificationBarrierBanner({
  barrier,
  children,
  extra,
  onAsked,
}: {
  barrier: NotificationBarrier;
  children: ReactNode;
  extra?: ReactNode;
  /** The permission prompt has been answered. */
  onAsked: () => void;
}) {
  const fix = async () => {
    if (barrier === 'blocked') {
      await getNotifier()?.openPhoneSettings();
    } else {
      await getNotifier()?.requestPermission();
      onAsked();
    }
  };
  return (
    <Banner
      variant="warning"
      title={copy.title[barrier]}
      action={
        <View style={styles.actions}>
          <Button
            variant="primary"
            size="sm"
            onPress={() => {
              fix().catch(() => {});
            }}>
            {copy.fix[barrier]}
          </Button>
          {extra}
        </View>
      }>
      {children}
    </Banner>
  );
}

const styles = StyleSheet.create({
  actions: {flexDirection: 'row', alignItems: 'center', gap: 8},
});
