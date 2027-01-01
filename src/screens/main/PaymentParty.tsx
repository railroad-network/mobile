/**
 * The other party to a payment, above the button that signs: the name the member
 * saved for them, if there is one, and always the whole address.
 */
import {StyleSheet, View} from 'react-native';

import {AddressBlock, Identicon, Text} from '../../components';
import {cleanMemberText, isolateMemberText} from '../../text/memberText';
import {useTheme} from '../../theme';
import {useVouchNicknames} from '../../wallet/useVouchNicknames';

export function PaymentParty({label, address}: {label: string; address: string}) {
  const theme = useTheme();
  const saved = useVouchNicknames()[address] ?? '';
  return (
    <View style={{gap: theme.spacing.sm}}>
      <View style={styles.who}>
        <Identicon seed={address} size={28} />
        <View style={styles.words}>
          <Text variant="body" color={theme.colors.textSecondary}>
            {label}
          </Text>
          {cleanMemberText(saved) !== '' && (
            <>
              <Text variant="label" color={theme.colors.text}>
                {isolateMemberText(saved)}
              </Text>
              <Text variant="caption" color={theme.colors.textMuted}>
                Your name for them, kept on this phone
              </Text>
            </>
          )}
        </View>
      </View>
      <AddressBlock address={address} />
    </View>
  );
}

const styles = StyleSheet.create({
  who: {flexDirection: 'row', alignItems: 'center', gap: 10},
  words: {flex: 1, minWidth: 0, gap: 2},
});
