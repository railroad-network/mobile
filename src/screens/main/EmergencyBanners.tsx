import {View, type StyleProp, type ViewStyle} from 'react-native';

import {Banner, Button, Text} from '../../components';
import {deadlineLabel, useEmergencies} from '../../ledger';
import type {StationEmergency} from '../../network/StationClient';
import {useTheme} from '../../theme';
import {DeclarationWords, stillInForce} from './emergencyDisplay';

export function EmergencyBanners({
  onOpen,
  style,
}: {
  onOpen: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const {data, error} = useEmergencies();
  const inForce = stillInForce(data);
  if (inForce.length === 0) {
    return null;
  }
  return (
    <View style={[{gap: theme.spacing.sm}, style]}>
      {inForce.map(e => (
        <InForceBanner key={e.declaration_hash} emergency={e} />
      ))}
      {inForce.length > 1 && (
        <Text variant="body" color={theme.colors.text}>
          More than one emergency is in force. Ending one leaves the{' '}
          {inForce.length === 2 ? 'other' : 'others'} in force.
        </Text>
      )}
      {error !== null && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          This couldn’t be read again just now, so it may be out of date.
        </Text>
      )}
      <Button variant="ghost" size="sm" onPress={onOpen}>
        See emergencies
      </Button>
    </View>
  );
}

function InForceBanner({emergency}: {emergency: StationEmergency}) {
  const theme = useTheme();
  return (
    <Banner variant="danger" title="Emergency in force">
      <View style={{gap: theme.spacing.xs}}>
        <DeclarationWords id={emergency.declaration_hash} />
        <Text variant="body" color={theme.colors.text}>
          Ends {deadlineLabel(emergency.scheduled_expiry)} unless ended sooner. The charter is frozen
          while it lasts.
        </Text>
      </View>
    </Banner>
  );
}
