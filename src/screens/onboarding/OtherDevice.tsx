/**
 * Asked before a key comes back: a station pairs by key, so whoever can open the
 * device that last held it is accepted too.
 */
import {View} from 'react-native';

import {Button, Heading, Text} from '../../components';
import {useTheme} from '../../theme';
import {recoveryAdviceCopy as copy} from './recoveryAdviceCopy';

export type OtherDeviceAnswer = 'nobody' | 'somebody';

export function OtherDeviceQuestion({onAnswer}: {onAnswer: (answer: OtherDeviceAnswer) => void}) {
  const theme = useTheme();
  return (
    <View style={{gap: theme.spacing.md}}>
      <Heading level="headingSmall">{copy.question}</Heading>
      <Text variant="body" color={theme.colors.textSecondary}>
        {copy.stolen}
      </Text>
      <Text variant="body" color={theme.colors.textSecondary}>
        {copy.countsAsYes}
      </Text>
      <Button variant="secondary" size="lg" fullWidth onPress={() => onAnswer('nobody')}>
        {copy.nobody}
      </Button>
      <Button variant="secondary" size="lg" fullWidth onPress={() => onAnswer('somebody')}>
        {copy.somebody}
      </Button>
    </View>
  );
}

export function OtherDeviceAdvice({onBack}: {onBack: () => void}) {
  const theme = useTheme();
  return (
    <View style={{gap: theme.spacing.md}}>
      <Heading level="headingSmall">{copy.doNot}</Heading>
      {[copy.whyNot, copy.whatToDo, copy.whatStays].map(sentence => (
        <Text key={sentence} variant="body" color={theme.colors.textSecondary}>
          {sentence}
        </Text>
      ))}
      <Button variant="ghost" size="md" fullWidth onPress={onBack}>
        {copy.back}
      </Button>
    </View>
  );
}
