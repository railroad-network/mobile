import {useState} from 'react';
import {Pressable, View} from 'react-native';

import {DETAILS_LABELS, type Action} from '../errors/copy';
import {describeFailure, failureDetails} from '../errors/describe';
import type {Failure} from '../errors/failure';
import {isolateMemberText} from '../text/memberText';
import {useTheme} from '../theme';
import {Text} from './Text';

export function FailureNotice({
  failure,
  action,
  color,
}: {
  failure: Failure;
  action: Action;
  color?: string;
}) {
  const {colors, spacing} = useTheme();
  const [open, setOpen] = useState(false);
  const details = failureDetails(failure);

  return (
    <View style={{gap: spacing.xs}}>
      <Text variant="caption" color={color ?? colors.textSecondary}>
        {describeFailure(failure, action)}
      </Text>
      {details !== undefined && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{expanded: open}}
            onPress={() => setOpen(!open)}
          >
            <Text variant="caption" color={colors.accent}>
              {open ? DETAILS_LABELS.hide : DETAILS_LABELS.show}
            </Text>
          </Pressable>
          {open && (
            <View>
              {details.code !== undefined && (
                <Text variant="mono" color={colors.textSecondary}>
                  {DETAILS_LABELS.code}: {details.code}
                </Text>
              )}
              {details.number !== undefined && (
                <Text variant="mono" color={colors.textSecondary}>
                  {DETAILS_LABELS.number}: {details.number}
                </Text>
              )}
              <Text variant="mono" color={colors.textSecondary} selectable>
                {DETAILS_LABELS.text}: {isolateMemberText(details.text)}
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}
