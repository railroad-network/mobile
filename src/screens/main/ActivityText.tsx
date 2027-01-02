/**
 * What an activity row says about a payment, on Home and History: who it is with
 * in the app's words, then the note, quoted, on a line of its own.
 */
import {StyleSheet} from 'react-native';

import {Text} from '../../components';
import {
  paymentCopy,
  paymentRole,
  relativeTime,
  spokenCommons,
  type Transaction,
} from '../../ledger';
import {cleanMemberText, isolateMemberText} from '../../text/memberText';
import {useTheme} from '../../theme';
import type {VouchNicknames} from '../../wallet/vouchNicknames';

function describe(tx: Transaction, nicknames: VouchNicknames) {
  const saved = nicknames[tx.counterpartyAddress];
  const named = saved !== undefined && cleanMemberText(saved) !== '';
  const who = named ? isolateMemberText(saved) : tx.counterparty;
  return {
    title: paymentCopy(paymentRole(tx), who, tx.amountCenti).rowTitle,
    // A saved name never stands in for the address; it is shown beside it.
    address: named ? tx.counterparty : undefined,
    note:
      tx.memo !== undefined && cleanMemberText(tx.memo) !== ''
        ? `“${isolateMemberText(tx.memo)}”`
        : undefined,
  };
}

/** The row's spoken label. The note comes last, after everything the app says. */
export function activityLabel(tx: Transaction, nicknames: VouchNicknames, status: string): string {
  const {title, address, note} = describe(tx, nicknames);
  return [title, spokenCommons(tx.amountCenti), address, status, note && `note ${note}`]
    .filter(Boolean)
    .join(', ');
}

export function ActivityText({tx, nicknames}: {tx: Transaction; nicknames: VouchNicknames}) {
  const theme = useTheme();
  const {title, address, note} = describe(tx, nicknames);
  const time = relativeTime(tx.timestamp);
  return (
    <>
      <Text variant="label" color={theme.colors.text} numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      {note !== undefined && (
        <Text variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
          {note}
        </Text>
      )}
      <Text variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
        {address === undefined ? time : `${address} · ${time}`}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({title: {fontWeight: '700'}});
