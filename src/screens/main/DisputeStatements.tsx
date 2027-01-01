/**
 * Each side's words in a dispute, shown only once checked against the signed
 * payment (ADR-0044 §3).
 */
import {StyleSheet, View} from 'react-native';
import type {UseQueryResult} from '@tanstack/react-query';

import {Card, Text} from '../../components';
import {relativeTime} from '../../ledger';
import type {DisputeDetail} from '../../network/StationClient';
import {quoteMemberText} from '../../text/memberText';
import type {Theme} from '../../theme';
import {
  openDisputeStatements,
  type CheckedStatement,
  type VerifiedProposal,
} from '../../wallet/verifiedRecord';
import {disputeCopy as copy} from './disputeCopy';
import {paymentEnds} from './disputeRules';

/** Each side's words as checked. `undefined` is one that could not be. */
export interface Sides {
  grievance: CheckedStatement | undefined;
  responses: (CheckedStatement | undefined)[];
}

/**
 * Nothing is checked without the checked payment `v`. A response the station
 * lists and sends unsigned still has its entry.
 */
export function openSides(
  dispute: DisputeDetail,
  v: VerifiedProposal | undefined,
): Sides {
  const signed = dispute.statements ?? [];
  const [grievance, ...responses] =
    v === undefined ? [] : openDisputeStatements(signed, dispute.tx_id, v);
  const count = Math.max(signed.length - 1, dispute.responses.length);
  return {
    grievance,
    responses: Array.from({length: count}, (_, i) => responses[i]),
  };
}

export function Statements({
  theme,
  dispute,
  verified,
  sides,
  ownAddress,
}: {
  theme: Theme;
  dispute: DisputeDetail;
  verified: UseQueryResult<VerifiedProposal>;
  sides: Sides;
  ownAddress: string | undefined;
}) {
  const v = verified.data;
  if (v === undefined && !verified.isError) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.checkingWords}
        </Text>
      </Card>
    );
  }
  const {grievance, responses} = sides;
  const payer = v === undefined ? undefined : paymentEnds(v)[0];
  const answered = dispute.responses.some(r => r.responder !== dispute.raiser);

  const words = (checked: CheckedStatement | undefined, empty: string) => {
    if (checked === undefined) {
      return (
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.notChecked}
        </Text>
      );
    }
    const wrote =
      checked.author === ownAddress
        ? copy.youWrote
        : checked.author === payer
          ? copy.payerWrote
          : copy.payeeWrote;
    return (
      <>
        <Text variant="caption" color={theme.colors.textMuted}>
          {wrote} · {relativeTime(checked.signedAt)}
        </Text>
        <Text variant="body" color={theme.colors.text}>
          {quoteMemberText(checked.statement) ?? empty}
        </Text>
      </>
    );
  };

  function notAnsweredLine(): string {
    const other = dispute.raiser === dispute.sender ? dispute.receiver : dispute.sender;
    const who =
      other === ownAddress
        ? 'You'
        : payer === undefined
          ? 'The other side'
          : other === payer
            ? 'The payer'
            : 'The payee';
    if (dispute.closed_at !== undefined) {
      return copy.didNotAnswer(who);
    }
    return copy.notAnswered(who === 'You' ? 'You have' : `${who} has`);
  }

  return (
    <>
      <Card style={{gap: theme.spacing.xs}}>
        <Text variant="label" color={theme.colors.text}>
          {copy.grievance}
        </Text>
        {words(grievance, copy.noReason)}
      </Card>

      {responses.length > 0 && (
        <Card style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.responses}
          </Text>
          {responses.map((response, i) => (
            <View key={i} style={styles.responseRow}>
              {words(response, copy.noWords)}
            </View>
          ))}
        </Card>
      )}

      {!answered && (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            {notAnsweredLine()}
          </Text>
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  responseRow: {gap: 2},
});
