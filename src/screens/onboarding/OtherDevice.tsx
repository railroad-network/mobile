import {useState} from 'react';
import {View} from 'react-native';

import {Button, Heading, Text} from '../../components';
import {useTheme} from '../../theme';
import {recoveryAdviceCopy as copy} from './recoveryAdviceCopy';

export type OtherDeviceAnswer = 'nobody' | 'somebody';

export function OtherDeviceQuestion({
  onAnswer,
  warning,
}: {
  onAnswer: (answer: OtherDeviceAnswer) => void;
  /** Said above the answers, where nothing comes after them to say it. */
  warning?: string;
}) {
  const theme = useTheme();
  const [more, setMore] = useState(false);
  return (
    <View style={{gap: theme.spacing.md}}>
      <Heading level="headingSmall">{copy.question}</Heading>
      {warning !== undefined && (
        <Text variant="body" color={theme.colors.textSecondary}>
          {warning}
        </Text>
      )}
      <Text variant="body" color={theme.colors.textSecondary}>
        {copy.countsAsYes}
      </Text>
      <Button variant="secondary" size="lg" fullWidth onPress={() => onAnswer('nobody')}>
        {copy.nobody}
      </Button>
      <Button variant="secondary" size="lg" fullWidth onPress={() => onAnswer('somebody')}>
        {copy.somebody}
      </Button>
      <Button variant="secondary" size="lg" fullWidth onPress={() => onAnswer('somebody')}>
        {copy.notSure}
      </Button>
      <Button variant="ghost" size="md" fullWidth onPress={() => setMore(shown => !shown)}>
        {copy.more}
      </Button>
      {more &&
        [copy.alsoCounts, copy.stolen].map(sentence => (
          <Text key={sentence} variant="body" color={theme.colors.textSecondary}>
            {sentence}
          </Text>
        ))}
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
