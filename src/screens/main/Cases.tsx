/**
 * Every case `my_cases` lists for this member, in the station's order: the ones
 * that ask something, the other open ones, and the closed ones with how they
 * ended.
 */
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Card, ScreenHeader, Text} from '../../components';
import {useActivity, useMyCases} from '../../ledger';
import type {MainStackScreenProps} from '../../navigation/types';
import {useTheme} from '../../theme';
import {casesCopy as copy} from './caseCopy';
import {CaseRows, CasesError, predatesCases} from './CaseList';

export function Cases({navigation}: MainStackScreenProps<'Cases'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {data, error, isError} = useMyCases();
  const history = useActivity().data;

  const note = (text: string) => (
    <View style={{paddingHorizontal: theme.spacing.lg}}>
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          {text}
        </Text>
      </Card>
    </View>
  );

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}>
      <View style={{paddingHorizontal: theme.spacing.lg}}>
        <ScreenHeader title={copy.yourCases} onBack={() => navigation.goBack()} />
      </View>

      {isError ? (
        predatesCases(error) ? (
          note(copy.olderStation)
        ) : (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <CasesError error={error} />
          </View>
        )
      ) : data === undefined ? (
        note(copy.reading)
      ) : data.cards.length === 0 && data.more === 0 ? (
        note(copy.none)
      ) : (
        <>
          <CaseRows cards={data.cards} history={history} navigation={navigation} />
          {data.more > 0 && note(copy.more(data.more))}
        </>
      )}
    </ScrollView>
  );
}
