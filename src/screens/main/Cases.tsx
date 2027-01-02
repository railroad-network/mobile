/**
 * Every case `my_cases` lists for this member, in the station's order: the ones
 * that ask something, the other open ones, and the closed ones with how they
 * ended.
 */
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button, Card, ScreenHeader, Text} from '../../components';
import {useActivity, useMyCases} from '../../ledger';
import type {MainStackScreenProps} from '../../navigation/types';
import {useTheme} from '../../theme';
import {casesCopy as copy} from './caseCopy';
import {CaseRows, CasesError, predatesCases} from './CaseList';

export function Cases({navigation}: MainStackScreenProps<'Cases'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [minReplies, setMinReplies] = useState(1);
  const {data, error, isError, isFetching, isPlaceholderData, refetch} = useMyCases(minReplies);
  const history = useActivity().data;

  const showMore = ({replies, failure}: {replies: number; failure?: Error}) => {
    if (failure === undefined) {
      setMinReplies(replies + 1);
    } else {
      refetch();
    }
  };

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
      }}
      keyboardShouldPersistTaps="handled">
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
          {data.failure !== undefined && (
            <View style={{paddingHorizontal: theme.spacing.lg}}>
              <CasesError error={data.failure} />
            </View>
          )}
          {data.more > 0 &&
            (data.stuck ? (
              note(`${copy.more(data.more)} ${copy.olderStationMore}`)
            ) : (
              <View style={{paddingHorizontal: theme.spacing.lg}}>
                <Button
                  variant="secondary"
                  size="lg"
                  fullWidth
                  loading={isPlaceholderData || (isFetching && data.failure !== undefined)}
                  onPress={() => showMore(data)}>
                  {copy.showMore}
                </Button>
              </View>
            ))}
        </>
      )}
    </ScrollView>
  );
}
