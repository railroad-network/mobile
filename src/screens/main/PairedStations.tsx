/**
 * The stations this device is paired with, and unpairing them (T1.3.3).
 *
 * Reached from Settings → Connection. Lists what {@link pairedStation} has
 * persisted and lets the user forget a station. Unpairing here is only the
 * mobile's half: it removes this device's record so the app stops trusting and
 * talking to that station, along with what it kept for it (see
 * {@link network/unpair}). The operator revokes independently on the station
 * (`station unpair`), so this screen says so rather than implying the station is
 * told — under ADR-0008 either side can drop the pairing on its own.
 *
 * A station is shown by its captured label and host, but identified by its
 * address — the only trusted field — so removal always targets the address.
 */
import {useCallback, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  Badge,
  Banner,
  Button,
  Card,
  ScreenHeader,
  StationAvatar,
  Text,
} from '../../components';
import {shortAddress} from '../../ledger';
import {useTheme, type Theme} from '../../theme';
import type {MainStackScreenProps} from '../../navigation/types';
import {loadPairedStations, type PairedStation} from '../../network/pairedStation';
import {unpairStation} from '../../network/unpair';
import {
  useActiveStation,
  useRefreshActiveStation,
  useSetActiveStation,
} from '../../network/useStation';
import {quoteMemberText, spokenLabel} from '../../text/memberText';
import {advertisedName} from '../../network/Discovery';

const failureCopy = {
  unpair: {title: 'Couldn’t unpair', body: 'Couldn’t unpair the station. Please try again.'},
  switch: {title: 'Couldn’t switch', body: 'Couldn’t switch stations. Please try again.'},
};

export function PairedStations({navigation}: MainStackScreenProps<'PairedStations'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const [stations, setStations] = useState<PairedStation[] | null>(null);
  // The address whose row is showing its "remove this pairing?" confirmation.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<keyof typeof failureCopy | null>(null);
  const [syncTurnedOff, setSyncTurnedOff] = useState(false);
  const {station: activeStation} = useActiveStation();
  const setActive = useSetActiveStation();
  const refreshActive = useRefreshActiveStation();

  const reload = useCallback(async (): Promise<PairedStation[]> => {
    const next = await loadPairedStations().catch(() => []);
    setStations(next);
    return next;
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadPairedStations()
        .then(s => active && setStations(s))
        .catch(() => active && setStations([]));
      return () => {
        active = false;
      };
    }, []),
  );

  async function unpair(address: string) {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailure(null);
    await unpairStation(address, () => setSyncTurnedOff(true)).catch(() => {});
    setConfirming(null);
    await refreshActive();
    const remaining = await reload();
    if (remaining.some(s => s.address === address)) {
      setFailure('unpair');
    }
    setBusy(false);
  }

  async function choose(address: string) {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await setActive(address);
    } catch {
      setFailure('switch');
      await reload();
    } finally {
      setBusy(false);
    }
  }

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={contentPad}
      keyboardShouldPersistTaps="handled">
      <ScreenHeader
        title="Paired stations"
        subtitle={
          'Stations that recognise this phone. Pairing is what lets you send and ' +
          'receive through a station.'
        }
        onBack={() => navigation.goBack()}
      />

      {failure !== null ? (
        <Banner variant="warning" title={failureCopy[failure].title}>
          {failureCopy[failure].body}
        </Banner>
      ) : null}

      {syncTurnedOff ? (
        <Banner variant="info" title="Background sync is off">
          Unpairing your last station turned it off, and this phone deleted its
          second copy of your signing key. Turn it on again after you pair.
        </Banner>
      ) : null}

      {stations !== null && stations.length === 0 ? (
        <Banner variant="info" title="Not paired yet">
          You haven’t paired with a station. Find one on your network to start
          sending and receiving.
        </Banner>
      ) : null}

      {stations !== null && stations.length > 0 ? (
        <View style={{gap: theme.spacing.sm}}>
          {stations.map(station => (
            <StationRow
              key={station.address}
              theme={theme}
              station={station}
              isActive={activeStation?.address === station.address}
              confirming={confirming === station.address}
              busy={busy}
              onUse={() => choose(station.address)}
              onAskRemove={() => setConfirming(station.address)}
              onCancelRemove={() => setConfirming(null)}
              onConfirmRemove={() => unpair(station.address)}
            />
          ))}
        </View>
      ) : null}

      <Button
        variant={stations !== null && stations.length > 0 ? 'secondary' : 'primary'}
        size="lg"
        fullWidth
        onPress={() => navigation.navigate('Join', {origin: 'settings'})}>
        {stations !== null && stations.length > 0
          ? 'Pair with another station'
          : 'Find a station'}
      </Button>
    </ScrollView>
  );
}

function StationRow({
  theme,
  station,
  isActive,
  confirming,
  busy,
  onUse,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  theme: Theme;
  station: PairedStation;
  isActive: boolean;
  confirming: boolean;
  busy: boolean;
  onUse: () => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  const name = advertisedName(station);

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <View style={styles.rowHeader}>
        <StationAvatar size={40} radius={11} />
        <View style={styles.rowText}>
          <Text variant="label" color={theme.colors.text} numberOfLines={1}>
            {quoteMemberText(name) ?? shortAddress(station.address)}
          </Text>
          <Text
            variant="caption"
            color={theme.colors.textSecondary}
            numberOfLines={1}
            ellipsizeMode="middle">
            {station.host}:{station.port}
          </Text>
          <Text
            variant="caption"
            color={theme.colors.textMuted}
            numberOfLines={1}
            ellipsizeMode="middle">
            {station.address}
          </Text>
        </View>
        {isActive ? <Badge variant="success">Active</Badge> : null}
      </View>

      {isActive ? null : (
        <Button
          variant="secondary"
          size="md"
          fullWidth
          disabled={busy}
          accessibilityLabel={spokenLabel(
            [`Use the station at ${shortAddress(station.address)}`],
            'which calls itself',
            name,
          )}
          onPress={onUse}>
          Use this station
        </Button>
      )}

      {confirming ? (
        <View style={{gap: theme.spacing.xs}}>
          <Text variant="caption" color={theme.colors.textSecondary}>
            Forget this station? Your phone will stop trusting it. The station’s
            operator removes it on their side separately.
          </Text>
          <View style={styles.confirmButtons}>
            <Button
              variant="ghost"
              size="md"
              disabled={busy}
              onPress={onCancelRemove}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="md"
              loading={busy}
              onPress={onConfirmRemove}>
              Unpair
            </Button>
          </View>
        </View>
      ) : (
        <Button variant="danger" size="md" fullWidth onPress={onAskRemove}>
          Unpair
        </Button>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  rowHeader: {flexDirection: 'row', alignItems: 'center', gap: 12},
  rowText: {flex: 1, minWidth: 0, gap: 2},
  confirmButtons: {flexDirection: 'row', justifyContent: 'flex-end', gap: 8},
});
