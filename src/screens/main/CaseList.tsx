import {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Amount, Text} from '../../components';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import {spokenCommons, type Transaction} from '../../ledger';
import {
  METHOD_NOT_FOUND,
  StationClientError,
  type CaseCard,
} from '../../network/StationClient';
import {useTheme} from '../../theme';
import {caseLine, casesCopy as copy, caseTitle} from './caseCopy';

export function predatesCases(error: Error | null): boolean {
  return error instanceof StationClientError && error.code === METHOD_NOT_FOUND;
}

export function CasesError({error}: {error: Error | null}) {
  return <LoadErrorCard error={error} recordNoun={copy.listNoun} offline={copy.offline} />;
}

type Navigate = {
  navigate(screen: 'DisputeDetail', params: {txId: string}): void;
  navigate(screen: 'EquivocationCase', params: {caseId: string}): void;
};

export function CaseRows({
  cards,
  history,
  navigation,
}: {
  cards: CaseCard[];
  /** The member's own payments: a card carries no amount. */
  history?: Transaction[];
  navigation: Navigate;
}) {
  return (
    <View>
      {cards.map(card => (
        <CaseRow
          key={`${card.kind}:${card.case_id}`}
          card={card}
          payment={history?.find(tx => tx.id === card.case_id)}
          onPress={() =>
            card.kind === 'payment'
              ? navigation.navigate('DisputeDetail', {txId: card.case_id})
              : navigation.navigate('EquivocationCase', {caseId: card.case_id})
          }
        />
      ))}
    </View>
  );
}

function CaseRow({
  card,
  payment,
  onPress,
}: {
  card: CaseCard;
  payment: Transaction | undefined;
  onPress: () => void;
}) {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const title = caseTitle(card);
  const line = caseLine(card);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={[title, line, payment && spokenCommons(payment.amountCenti)]
        .filter(Boolean)
        .join('. ')}
      style={[
        styles.row,
        {
          paddingHorizontal: theme.spacing.lg,
          borderTopColor: theme.colors.border,
          backgroundColor: pressed ? theme.colors.surfaceSunken : 'transparent',
        },
      ]}>
      <View style={styles.main}>
        <Text variant="label" color={theme.colors.text}>
          {title}
        </Text>
        <Text variant="caption" color={theme.colors.textSecondary}>
          {line}
        </Text>
      </View>
      {payment !== undefined && <Amount centi={payment.amountCenti} size="sm" />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1},
  main: {flex: 1, minWidth: 0, gap: 2},
});
