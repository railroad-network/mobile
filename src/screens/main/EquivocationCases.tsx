/**
 * Every equivocation case the station knows (ADR-0025): members recorded as
 * signing two conflicting commitments, with each case's round and where it
 * stands. A row opens the case, where a seated juror rules and any other
 * member can re-seat a lapsed case.
 *
 * The rows are the station's view; the case screen shows the signed record
 * before the member signs anything.
 */
import {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Badge, Card, ScreenHeader, Text} from '../../components';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import {shortAddress, useEquivocationCases, useIdentity} from '../../ledger';
import type {EquivocationCaseView} from '../../network/StationClient';
import type {MainStackScreenProps} from '../../navigation/types';
import {useTheme, type Theme} from '../../theme';
import {BASIS_LABEL, equivocationCopy, RESOLUTION_BADGE} from './equivocationDisplay';

export function EquivocationCases({navigation}: MainStackScreenProps<'EquivocationCases'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {data: cases, error, isLoading, isError} = useEquivocationCases();
  const ownAddress = useIdentity().data?.address;

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}
      keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Equivocation cases" onBack={() => navigation.goBack()} />

      {cases === undefined && isError ? (
        <LoadErrorCard error={error} recordNoun="list" offline={equivocationCopy.offline} />
      ) : cases === undefined ? (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            {isLoading ? 'Reading cases from the station…' : 'Pair with a station to see its cases.'}
          </Text>
        </Card>
      ) : cases.length === 0 ? (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            No one in this community has been recorded signing two conflicting
            commitments.
          </Text>
        </Card>
      ) : (
        <Card padded={false} style={styles.list}>
          {cases.map((c, i) => (
            <CaseRow
              key={c.case_id}
              theme={theme}
              view={c}
              first={i === 0}
              ownAddress={ownAddress}
              onPress={() => navigation.navigate('EquivocationCase', {caseId: c.case_id})}
            />
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

function CaseRow({
  theme,
  view,
  first,
  ownAddress,
  onPress,
}: {
  theme: Theme;
  view: EquivocationCaseView;
  first: boolean;
  ownAddress: string | undefined;
  onPress: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  const resolution = RESOLUTION_BADGE[view.resolution];
  // A silent juror keeps the seat after the round is over (ADR-0043).
  const awaitingYou =
    view.resolution === 'pending' &&
    view.panel.some(s => s.juror === ownAddress && s.verdict === 'awaiting');
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={`Case about ${shortAddress(view.subject)}`}
      style={[
        styles.row,
        !first && [styles.divider, {borderTopColor: theme.colors.border}],
        pressed && {backgroundColor: theme.colors.surfaceSunken},
      ]}>
      <View style={styles.rowText}>
        <View style={styles.badges}>
          <Badge variant={resolution.variant} size="sm">
            {resolution.label}
          </Badge>
          <Text variant="caption" color={theme.colors.textMuted}>
            round {view.round}
          </Text>
        </View>
        <Text variant="mono" color={theme.colors.text}>
          {shortAddress(view.subject)}
        </Text>
        <Text variant="caption" color={theme.colors.textSecondary}>
          {BASIS_LABEL[view.basis]}
        </Text>
        {awaitingYou && (
          <Text variant="label" color={theme.colors.text}>
            Your ballot is awaited
          </Text>
        )}
      </View>
      <Text variant="body" color={theme.colors.textMuted}>
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: {overflow: 'hidden'},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  divider: {borderTopWidth: 1},
  rowText: {flex: 1, minWidth: 0, gap: 4},
  badges: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center'},
});
