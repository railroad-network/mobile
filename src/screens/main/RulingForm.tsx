import {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import type {UseQueryResult} from '@tanstack/react-query';

import {Button, Card, Text} from '../../components';
import {dayLabel, formatCommons, shortAddress} from '../../ledger';
import {useListingDetail} from '../../marketplace/useMarketplace';
import {quoteMemberText} from '../../text/memberText';
import type {Theme} from '../../theme';
import type {VerifiedProposal} from '../../wallet/verifiedRecord';
import {CHOICE, disputeCopy as copy, type Ruling} from './disputeCopy';
import {paymentEnds} from './disputeRules';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';

export function RulingForm({
  theme,
  newRules,
  verified,
  busy,
  pickLabel,
  onCast,
}: {
  theme: Theme;
  newRules: boolean;
  verified: UseQueryResult<VerifiedProposal>;
  busy: boolean;
  pickLabel: string;
  onCast: (v: VerifiedProposal, choice: Ruling) => void;
}) {
  const [choice, setChoice] = useState<Ruling | null>(null);
  const v = verified.data;
  const effect: Record<Ruling, string | undefined> = {
    uphold: newRules ? `${copy.noMove} ${copy.standing}` : copy.noMove,
    reject: v && copy.goesToPayee(formatCommons(Math.abs(v.amountCenti))),
  };
  return (
    <>
      <DisputeSubject theme={theme} verified={verified} />
      {!verified.isError && (
        <>
          {(['uphold', 'reject'] as const).map(option => (
            <View key={option} style={styles.choice}>
              <Button
                variant={choice === option ? 'primary' : 'secondary'}
                size="md"
                fullWidth
                onPress={() => setChoice(option)}>
                {CHOICE[option]}
              </Button>
              <Text variant="caption" color={theme.colors.textMuted}>
                {effect[option]}
              </Text>
            </View>
          ))}
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={choice === null || verified.data === undefined}
            onPress={() =>
              verified.data !== undefined && choice !== null && onCast(verified.data, choice)
            }>
            {choice === null ? pickLabel : copy.cast(CHOICE[choice])}
          </Button>
        </>
      )}
    </>
  );
}

export function DisputeSubject({
  theme,
  verified,
}: {
  theme: Theme;
  verified: UseQueryResult<VerifiedProposal>;
}) {
  if (verified.isError) {
    return <UnverifiedRecordBanner error={verified.error} />;
  }
  const v = verified.data;
  if (v === undefined) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.checkingPayment}
        </Text>
      </Card>
    );
  }
  const [payer, payee] = paymentEnds(v);
  const rows: [string, string][] = [
    [copy.amount, formatCommons(Math.abs(v.amountCenti))],
    [copy.payer, shortAddress(payer)],
    [copy.payee, shortAddress(payee)],
    [copy.date, dayLabel(v.proposedAt)],
    [copy.forWhat, quoteMemberText(v.memo ?? '') ?? '—'],
  ];
  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        {copy.subject}
      </Text>
      {rows.map(([label, value]) => (
        <SubjectRow key={label} theme={theme} label={label} value={value} />
      ))}
      {v.listingId !== undefined && <ListingRow theme={theme} listingId={v.listingId} />}
    </Card>
  );
}

function SubjectRow({theme, label, value}: {theme: Theme; label: string; value: string}) {
  return (
    <View style={styles.row}>
      <Text variant="body" color={theme.colors.textSecondary}>
        {label}
      </Text>
      <Text variant="body" color={theme.colors.text} style={styles.value}>
        {value}
      </Text>
    </View>
  );
}

function ListingRow({theme, listingId}: {theme: Theme; listingId: string}) {
  const title = quoteMemberText(useListingDetail(listingId).data?.title ?? '');
  return title === undefined ? null : (
    <SubjectRow theme={theme} label={copy.listing} value={title} />
  );
}

const styles = StyleSheet.create({
  choice: {gap: 4},
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  value: {flexShrink: 1, textAlign: 'right'},
});
