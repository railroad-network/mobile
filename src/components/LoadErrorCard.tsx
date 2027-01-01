/**
 * Why a screen's one record did not load. "Not here" is said only when the
 * station answered that it has nothing under that id; anything else is said as
 * what it was.
 */
import {StyleSheet, View} from 'react-native';

import {isUnknownId, readFailure} from '../errors/failure';
import {StationClientError} from '../network/StationClient';
import {useTheme} from '../theme';
import {Card} from './Card';
import {CommonMark} from './CommonMark';
import {FailureNotice} from './FailureNotice';
import {Text} from './Text';

export function LoadErrorCard({
  error,
  what,
  missing,
  offline,
}: {
  error: Error | null;
  /** The thing being loaded, as the title names it. */
  what: string;
  missing: {title: string; detail: string};
  offline: string;
}) {
  const theme = useTheme();
  const notFound = isUnknownId(error);
  const unreachable =
    error instanceof StationClientError &&
    error.kind === 'unreachable' &&
    error.status === undefined;
  const title = notFound
    ? missing.title
    : unreachable
      ? 'Can’t reach your station'
      : `Couldn’t load this ${what}`;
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
          {notFound ? missing.detail : offline}
        </Text>
      ) : (
        <FailureNotice failure={readFailure(error)} action="load" />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: {flexDirection: 'row', alignItems: 'center', gap: 8},
});
