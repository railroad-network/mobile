/**
 * A whole address, for two people to compare. Each group of four is its own text
 * run in a wrapping row, so a line breaks only between groups and nothing is cut
 * by an ellipsis. The groups run left to right on a right-to-left phone too.
 */
import {StyleSheet, View} from 'react-native';

import {Text} from './Text';
import {useTheme} from '../theme';

const GROUP = /.{1,4}/g;

export function AddressBlock({address}: {address: string}) {
  const theme = useTheme();
  const groups = address.match(GROUP) ?? [];
  return (
    <View
      accessible
      accessibilityLabel={`Address: ${groups.map(g => g.split('').join(' ')).join(', ')}`}
      testID="address-block"
      style={styles.row}>
      {groups.map((group, i) => (
        <Text key={i} variant="mono" color={theme.colors.text}>
          {group}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 10,
    rowGap: 4,
    direction: 'ltr',
  },
});
