import {Card, Text} from '../../components';
import type {StationVouchEffect} from '../../network/StationClient';
import {useTheme} from '../../theme';
import {vouchEffectWords} from './vouchCopy';

export function VouchEffectCard({effect}: {effect: StationVouchEffect | undefined}) {
  const theme = useTheme();
  const notice = vouchEffectWords(effect);
  if (notice === undefined) {
    return null;
  }
  return (
    <Card style={{gap: theme.spacing.xs}}>
      <Text variant="label" color={theme.colors.text}>
        {notice.title}
      </Text>
      <Text variant="body" color={theme.colors.textSecondary}>
        {notice.detail}
      </Text>
    </Card>
  );
}
