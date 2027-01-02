/**
 * Settings (T1.2.8) — account management: identity, security, connection,
 * display, advanced, and about. The theme choice and biometric toggle take
 * effect immediately; changing the passphrase, exporting the wallet, and factory
 * reset are their own passphrase/confirm screens. Recovery + held-shards entry
 * points (T1.2.3) live under Security.
 *
 * Identity (address, community) is read from the ledger identity hook (mocked in
 * M1.2, real in M1.3); the nickname is editable here and persisted locally, and
 * the edit is reflected app-wide via the ledger identity query. Connection shows
 * whether this phone is paired with a station (T1.3.3) and opens the paired-list
 * / unpair screen, or the discovery flow when nothing is paired yet.
 */
import {useCallback, useState} from 'react';
import {Linking, Pressable, ScrollView, StyleSheet, Switch, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Badge, Button, Card, Field, Heading, Identicon, StarMark, Text} from '../../components';
import {shortAddress, useIdentity, useRefreshIdentity} from '../../ledger';
import {loadHeldShards} from '../../wallet/heldShards';
import {quoteMemberText} from '../../text/memberText';
import {advertisedName} from '../../network/Discovery';
import {loadPairedStations, type PairedStation} from '../../network/pairedStation';
import {useActiveStation} from '../../network/useStation';
import {loadProfile, saveProfile} from '../../wallet/profile';
import {loadRecoveryConfig, type RecoveryConfig} from '../../wallet/recoveryConfig';
import {getPrefs, type NotificationPrefs} from '../../notifications/notificationPrefs';
import {notificationCopy} from '../../notifications/notificationCopy';
import {useNotificationBarrier} from '../../notifications/useNotificationBarrier';
import {loadCrashLog} from '../../diagnostics/crashLog';
import {APP_VERSION} from '../../diagnostics/crashReport';
import {isBiometricUnlockOn, setBiometricUnlock} from '../../wallet/Wallet';
import {SCREEN_LOCK_WARNING} from '../../wallet/lockWarning';
import {useTheme, useThemeMode, type Theme, type ThemeMode} from '../../theme';
import type {MainStackParamList} from '../../navigation/types';

const STATION_COMPAT = 'Station 0.9 (Phase 1)';
const REPO_URL = 'https://github.com/railroad-network/mobile';

const THEME_OPTIONS: {mode: ThemeMode; label: string}[] = [
  {mode: 'light', label: 'Light'},
  {mode: 'dark', label: 'Dark'},
  {mode: 'system', label: 'System'},
];

export function Settings() {
  const theme = useTheme();
  const {mode, setMode} = useThemeMode();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const {data: identity} = useIdentity();
  const refreshIdentity = useRefreshIdentity();
  const {needsChoice} = useActiveStation();

  const [recovery, setRecovery] = useState<RecoveryConfig | null>(null);
  const [heldCount, setHeldCount] = useState(0);
  const [paired, setPaired] = useState<PairedStation[]>([]);
  const [biometric, setBiometric] = useState(false);
  const [lockRefusal, setLockRefusal] = useState<string | null>(null);
  const [nickname, setNickname] = useState('');
  const [savedNickname, setSavedNickname] = useState('');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs | null>(null);
  const [crashCount, setCrashCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadRecoveryConfig()
        .then(c => active && setRecovery(c))
        .catch(() => active && setRecovery(null));
      loadHeldShards()
        .then(m => active && setHeldCount(Object.keys(m).length))
        .catch(() => active && setHeldCount(0));
      loadPairedStations()
        .then(s => active && setPaired(s))
        .catch(() => active && setPaired([]));
      getPrefs()
        .then(p => active && setNotifPrefs(p))
        .catch(() => {});
      loadCrashLog()
        .then(l => active && setCrashCount(l.length))
        .catch(() => active && setCrashCount(0));
      isBiometricUnlockOn()
        .then(on => active && setBiometric(on))
        .catch(() => {});
      loadProfile()
        .then(p => {
          if (!active) return;
          const nick = p.nickname ?? '';
          setNickname(nick);
          setSavedNickname(nick);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, []),
  );

  const address = identity?.address ?? '';
  const displayName = nickname.length > 0 ? nickname : identity?.nickname ?? shortAddress(address);

  async function saveNickname() {
    const next = nickname.trim();
    await saveProfile({nickname: next});
    setSavedNickname(next);
    // Reflect the new name on Home and elsewhere.
    await refreshIdentity();
  }

  async function toggleBiometric(next: boolean) {
    // Optimistic; then the switch shows what is stored, whether or not the
    // change happened.
    setBiometric(next);
    setLockRefusal(null);
    await setBiometricUnlock(next).catch(() =>
      setLockRefusal(
        next
          ? 'Your phone did not turn the lock on. Check that it has a screen lock and a fingerprint or face, and pass the check if asked.'
          : 'Your phone did not turn the lock off. Pass the fingerprint or face check if asked.',
      ),
    );
    setBiometric(await isBiometricUnlockOn().catch(() => false));
  }

  const recoverySubtitle =
    recovery === null
      ? 'Not set up — protect access if you lose this phone'
      : `${recovery.threshold}-of-${recovery.total} circle · ${
          recovery.holders.filter(h => h.delivered).length
        } delivered · tap to refresh`;

  const barrier = useNotificationBarrier(notifPrefs);
  const notificationsSubtitle = barrier !== undefined
    ? notificationCopy.row[barrier]
    : notifPrefs === null
      ? 'Local alerts for ledger activity'
      : !notifPrefs.notificationsEnabled
        ? 'Off'
        : !notifPrefs.backgroundSyncEnabled
          ? 'On'
          : needsChoice
            ? 'On · background sync paused until you choose a station'
            : 'On · background sync';

  const pairedSubtitle =
    paired.length === 0
      ? 'Not paired — find a station on your network'
      : paired.length === 1
        ? [`Paired with ${shortAddress(paired[0].address)}`, quoteMemberText(advertisedName(paired[0]))]
            .filter(Boolean)
            .join(' · ')
        : `Paired with ${paired.length} stations`;

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}
      keyboardShouldPersistTaps="handled">
      <Heading level="headingLarge">Settings</Heading>

      {/* Identity card → address QR + copy */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Your address"
        onPress={() => navigation.navigate('Receive')}>
        <Card style={styles.idCard}>
          <Identicon seed={address || displayName} size={48} />
          <View style={styles.idText}>
            <Text variant="mono" color={theme.colors.text} numberOfLines={1} style={styles.idName}>
              {displayName}
            </Text>
            <Text variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
              {identity?.community ?? 'Show address · QR · copy'}
            </Text>
          </View>
          <Text variant="body" color={theme.colors.textMuted}>
            ›
          </Text>
        </Card>
      </Pressable>

      <Group theme={theme} label="Identity">
        <View style={styles.nickRow}>
          <Field
            label="Local nickname"
            value={nickname}
            onChangeText={setNickname}
            placeholder="Add a nickname"
            autoCapitalize="none"
            autoCorrect={false}
            containerStyle={styles.nickField}
          />
          {nickname.trim() !== savedNickname && (
            <Button variant="secondary" size="md" onPress={saveNickname}>
              Save
            </Button>
          )}
        </View>
      </Group>

      <Group theme={theme} label="Security">
        <NavRow theme={theme} title="Change passphrase" onPress={() => navigation.navigate('ChangePassphrase')} />
        <View>
          <View style={styles.toggleRow}>
            <Text variant="label" color={theme.colors.text}>
              Require biometrics to unlock
            </Text>
            <Switch
              value={biometric}
              onValueChange={toggleBiometric}
              trackColor={{true: theme.colors.primary, false: theme.colors.borderStrong}}
              accessibilityLabel="Require biometrics to unlock"
            />
          </View>
          {lockRefusal !== null && (
            <Text
              variant="caption"
              color={theme.colors.danger}
              accessibilityLiveRegion="polite"
              style={styles.toggleNote}>
              {lockRefusal}
            </Text>
          )}
          <Text variant="caption" color={theme.colors.textSecondary} style={styles.toggleNote}>
            {SCREEN_LOCK_WARNING}
          </Text>
        </View>
        <NavRow
          theme={theme}
          title="Social recovery"
          subtitle={recoverySubtitle}
          right={
            recovery !== null ? (
              <Badge variant="success" size="sm" dot>
                Ready
              </Badge>
            ) : undefined
          }
          onPress={() => navigation.navigate('Recovery', {origin: 'settings'})}
        />
        <NavRow
          theme={theme}
          title="Shards you hold"
          subtitle={heldCount === 0 ? 'Recovery pieces friends entrust to you' : `Holding ${heldCount}`}
          onPress={() => navigation.navigate('HeldShards')}
        />
      </Group>

      <Group theme={theme} label="Connection">
        <NavRow
          theme={theme}
          title="Station pairing"
          subtitle={pairedSubtitle}
          right={
            paired.length > 0 ? (
              <Badge variant="success" size="sm" dot>
                Paired
              </Badge>
            ) : undefined
          }
          onPress={() =>
            paired.length > 0
              ? navigation.navigate('PairedStations')
              : navigation.navigate('Join', {origin: 'settings'})
          }
        />
      </Group>

      <Group theme={theme} label="Notifications">
        <NavRow
          theme={theme}
          title="Notifications"
          subtitle={notificationsSubtitle}
          onPress={() => navigation.navigate('NotificationSettings')}
        />
      </Group>

      <Group theme={theme} label="Display">
        <View style={styles.toggleRow}>
          <Text variant="label" color={theme.colors.text}>
            Theme
          </Text>
          <View style={[styles.segment, {backgroundColor: theme.colors.surfaceSunken}]}>
            {THEME_OPTIONS.map(o => {
              const on = mode === o.mode;
              return (
                <Pressable
                  key={o.mode}
                  onPress={() => setMode(o.mode)}
                  accessibilityRole="button"
                  accessibilityLabel={`Theme: ${o.label}`}
                  accessibilityState={{selected: on}}
                  style={[styles.segmentBtn, on && {backgroundColor: theme.colors.surfaceRaised}]}>
                  <Text variant="label" color={on ? theme.colors.text : theme.colors.textSecondary}>
                    {o.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={styles.toggleRow}>
          <Text variant="label" color={theme.colors.text}>
            Language
          </Text>
          <Text variant="body" color={theme.colors.textSecondary}>
            English
          </Text>
        </View>
      </Group>

      <Group theme={theme} label="Advanced">
        <NavRow theme={theme} title="Export wallet" onPress={() => navigation.navigate('ExportWallet')} />
        <NavRow
          theme={theme}
          title="Diagnostics"
          subtitle={
            crashCount === 0
              ? 'No recent errors'
              : `${crashCount} recent error${crashCount === 1 ? '' : 's'} · tap to view or copy`
          }
          onPress={() => navigation.navigate('Diagnostics')}
        />
        <NavRow
          theme={theme}
          title="Factory reset"
          subtitle="Erase this wallet from the device"
          danger
          onPress={() => navigation.navigate('FactoryReset', {nickname: displayName})}
        />
      </Group>

      <View style={styles.about}>
        <StarMark size={26} color={theme.colors.textMuted} />
        <Text variant="caption" color={theme.colors.textMuted} style={styles.aboutLine}>
          Railroad Network {APP_VERSION} · {STATION_COMPAT}
        </Text>
        <Text variant="caption" color={theme.colors.textMuted} style={styles.aboutLine}>
          Your keys never leave this phone.
        </Text>
        <Text
          variant="label"
          color={theme.colors.textLink}
          onPress={() => Linking.openURL(REPO_URL)}
          accessibilityRole="link"
          accessibilityLabel="Source code">
          Source code
        </Text>
      </View>
    </ScrollView>
  );
}

/** A titled group: a section label above a card of rows. */
function Group({theme, label, children}: {theme: Theme; label: string; children: React.ReactNode}) {
  return (
    <View style={styles.group}>
      <Text variant="label" color={theme.colors.textSecondary}>
        {label}
      </Text>
      <Card padded={false} style={styles.groupCard}>
        {children}
      </Card>
    </View>
  );
}

/** A tappable row inside a {@link Group}: title, optional subtitle, optional right node. */
function NavRow({
  theme,
  title,
  subtitle,
  right,
  danger = false,
  onPress,
}: {
  theme: Theme;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  danger?: boolean;
  onPress?: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={onPress === undefined}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={[
        styles.navRow,
        {backgroundColor: pressed ? theme.colors.surfaceSunken : 'transparent'},
      ]}>
      <View style={styles.navRowText}>
        <Text variant="label" color={danger ? theme.colors.danger : theme.colors.text}>
          {title}
        </Text>
        {subtitle !== undefined && (
          <Text variant="caption" color={theme.colors.textSecondary}>
            {subtitle}
          </Text>
        )}
      </View>
      {right ?? (onPress !== undefined ? <Text variant="body" color={theme.colors.textMuted}>›</Text> : null)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  idCard: {flexDirection: 'row', alignItems: 'center', gap: 14},
  idText: {flex: 1, minWidth: 0, gap: 2},
  idName: {fontWeight: '600', fontSize: 16},
  group: {gap: 8},
  groupCard: {overflow: 'hidden'},
  nickRow: {flexDirection: 'row', alignItems: 'flex-end', gap: 12, padding: 14},
  nickField: {flex: 1},
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  toggleNote: {paddingHorizontal: 14, paddingBottom: 12},
  segment: {flexDirection: 'row', gap: 4, padding: 4, borderRadius: 10},
  segmentBtn: {paddingHorizontal: 12, paddingVertical: 6, borderRadius: 7},
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  navRowText: {flex: 1, minWidth: 0, gap: 2},
  about: {alignItems: 'center', gap: 6, paddingTop: 8},
  aboutLine: {textAlign: 'center'},
});
