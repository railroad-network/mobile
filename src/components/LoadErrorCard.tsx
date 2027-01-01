import {StyleSheet, View} from 'react-native';

import {isUnknownId, unrecordedFailure} from '../errors/failure';
import {StationClientError} from '../network/StationClient';
import {useTheme} from '../theme';
import {Card} from './Card';
import {CommonMark} from './CommonMark';
import {FailureNotice} from './FailureNotice';
import {Text} from './Text';

export function LoadErrorCard({
  error,
  recordNoun,
  missing,
  offline,
}: {
  error: Error | null;
  recordNoun: string;
  missing?: {title: string; detail: string};
  offline: string;
}) {
  const theme = useTheme();
  const notFound = isUnknownId(error) ? missing : undefined;
  const unreachable =
    error instanceof StationClientError &&
    error.kind === 'unreachable' &&
    error.status === undefined;
  const title = notFound
    ? notFound.title
    : unreachable
      ? 'Can’t reach your station'
      : `Couldn’t load this ${recordNoun}`;
  return (
    <Card style={{gap: theme.spacing.xs}}>
      <View style={styles.head}>
        <CommonMark size={18} color={theme.colors.textMuted} />
        <Text variant="label" color={theme.colors.text}>
          {title}
        </Text>
      </View>
      {notFound || unreachable ? (
        <Text variant="body" color={theme.colors.textSecondary}>
          {notFound ? notFound.detail : offline}
        </Text>
      ) : (
        <FailureNotice failure={unrecordedFailure(error)} action="load" />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: {flexDirection: 'row', alignItems: 'center', gap: 8},
});
