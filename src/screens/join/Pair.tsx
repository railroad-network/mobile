/**
 * Pair with a station, step two of joining a community.
 *
 * The station chosen on {@link Find} (or typed by hand) arrives here as a route
 * param; nothing about it is trusted yet.
 *
 * Signing needs the wallet secret, so — as in Send — the wallet is re-opened
 * here with the passphrase (the OS biometric prompt fires on the keychain read).
 * When this flow was reached from onboarding (`origin === 'onboarding'`) the app
 * is not unlocked yet, so the wallet opened here is also what enters the app:
 * the final step adopts it, mirroring the recovery flow's hand-off.
 */
import {useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import {
  Banner,
  Button,
  Card,
  Field,
  Heading,
  ScreenHeader,
  StationAvatar,
  Text,
} from '../../components';
import {shortAddress} from '../../ledger';
import {useTheme} from '../../theme';
import type {JoinScreenProps, MainStackParamList} from '../../navigation/types';
import {requestPairing, type PairingFailure} from '../../network/Pairing';
import {refusalSentence} from '../../errors/copy';
import {quoteMemberText} from '../../text/memberText';
import {advertisedName} from '../../network/Discovery';
import {addPairedStation, type PairedStation} from '../../network/pairedStation';
import {useRefreshActiveStation, useSetActiveStation} from '../../network/useStation';
import {phoneRefusalMessage} from '../../wallet/lockWarning';
import {loadWallet, type Wallet} from '../../wallet/Wallet';
import {useWalletSession} from '../../wallet/WalletSession';

type Step = 'unlock' | 'confirm' | 'paired';

/** What a station's typed rejection means for the user, in plain language. */
function failureMessage(failure: PairingFailure): string {
  switch (failure.error) {
    case 'network':
      return 'Couldn’t reach the station. Check that you’re on the same Wi‑Fi and that it’s switched on, then try again.';
    case 'rejected':
      return refusalSentence(failure.status, failure.refusal);
    case 'malformed':
      return 'That address answered, but not like a Railroad station. Double‑check you picked the right one.';
    case 'unverified':
      // Security-relevant: something answered that cannot prove its identity.
      return 'Couldn’t verify that station — its reply didn’t prove it holds its identity key. Don’t pair with it.';
    case 'invalid-host':
      return 'That station address isn’t valid. Go back and choose the station again.';
    case 'station-mismatch':
      return 'A different station answered than the one you chose. Don’t pair — check the network and try again.';
    case 'station-outdated':
      return 'This station needs updating before it can pair with this app.';
  }
}

export function Pair({navigation, route}: JoinScreenProps<'Pair'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {station, origin} = route.params;
  const {adopt, refresh} = useWalletSession();
  const refreshActive = useRefreshActiveStation();
  const setActive = useSetActiveStation();

  const [step, setStep] = useState<Step>('unlock');
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Set once the handshake succeeds; drives the confirm step.
  const [code, setCode] = useState('');
  const [stationAddress, setStationAddress] = useState('');
  // Held across the confirm step so an onboarding pair can adopt it into the app
  // without a second unlock. Discarded on unmount; the app already holds the
  // wallet for the whole session once adopted.
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [stillActive, setStillActive] = useState<PairedStation | null>(null);

  const onboarding = origin === 'onboarding';

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  async function unlockAndPair() {
    if (passphrase.length === 0 || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const opened = await loadWallet(passphrase);
      if (opened === null) {
        setError('No wallet found on this device.');
        return;
      }
      const result = await requestPairing(station, opened);
      if (!result.ok) {
        setError(failureMessage(result));
        return;
      }
      setWallet(opened);
      setCode(result.code);
      setStationAddress(result.stationAddress);
      setPassphrase('');
      setStep('confirm');
    } catch (e) {
      setError(
        phoneRefusalMessage(e) ??
          'That didn’t unlock your wallet. Enter your wallet passphrase — the one you unlock this app with, not the station’s.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmPairing() {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await addPairedStation({
        address: stationAddress,
        host: station.host,
        port: station.port,
        pairedAt: Math.floor(Date.now() / 1000),
        // Cosmetic label for the paired list — the address is the identity.
        name: station.name,
      });
    } catch {
      setError('Couldn’t save the pairing. Please try again.');
      setBusy(false);
      return;
    }
    const active = await refreshActive();
    setStillActive(
      active.kind === 'chosen' && active.station.address !== stationAddress ? active.station : null,
    );
    setStep('paired');
    setBusy(false);
  }

  // Leave the flow once paired. From onboarding this is the app hand-off:
  // adopting the wallet flips the root navigator to the unlocked app (the
  // onboarding stack unmounts, so no navigation is needed). From settings the
  // app is already unlocked — return to the tabs.
  function finish() {
    if (onboarding) {
      if (wallet !== null) {
        adopt(wallet);
      } else {
        // The wallet was opened during the unlock step, so this fallback is only
        // for a lost handle; the lock screen then asks for the passphrase.
        refresh();
      }
      return;
    }
    navigation
      .getParent<NativeStackNavigationProp<MainStackParamList>>()
      ?.navigate('Tabs', {screen: 'Settings'});
  }

  async function switchAndFinish() {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setActive(stationAddress);
    } catch {
      setError('Couldn’t switch to this station. You can choose it later in Paired stations.');
      return;
    } finally {
      setBusy(false);
    }
    finish();
  }

  // Step: unlock -------------------------------------------------------------
  if (step === 'unlock') {
    return (
      <ScrollView
        style={{backgroundColor: theme.colors.bg}}
        contentContainerStyle={contentPad}
        keyboardShouldPersistTaps="handled">
        <ScreenHeader
          title="Pair with station"
          subtitle="Confirm it’s you to pair with this station."
          onBack={() => navigation.goBack()}
        />
        <Card style={styles.stationHeader}>
          <StationAvatar size={44} radius={12} />
          <View style={styles.stationText}>
            <Text variant="label" color={theme.colors.textSecondary}>
              Station
            </Text>
            <Text variant="body" color={theme.colors.text} numberOfLines={1}>
              {quoteMemberText(advertisedName(station))}
            </Text>
            <Text
              variant="caption"
              color={theme.colors.textMuted}
              numberOfLines={1}
              ellipsizeMode="middle">
              {station.host}:{station.port}
            </Text>
          </View>
        </Card>
        {error !== null ? (
          <Banner variant="warning" title="Couldn’t pair">
            {error}
          </Banner>
        ) : null}
        <Field
          label="Your wallet passphrase"
          hint="The one you unlock this app with — not the station’s."
          value={passphrase}
          onChangeText={t => {
            setPassphrase(t);
            if (error !== null) setError(null);
          }}
          secureTextEntry={!showPass}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          textContentType="none"
          importantForAutofill="no"
          onSubmitEditing={unlockAndPair}
          returnKeyType="go"
          suffix={
            <Text
              variant="label"
              color={theme.colors.primary}
              onPress={() => setShowPass(s => !s)}
              accessibilityRole="button"
              accessibilityLabel={showPass ? 'Hide passphrase' : 'Show passphrase'}>
              {showPass ? 'Hide' : 'Show'}
            </Text>
          }
        />
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          disabled={passphrase.length === 0}
          onPress={unlockAndPair}>
          Contact station
        </Button>
      </ScrollView>
    );
  }

  // Step: confirm the code ---------------------------------------------------
  if (step === 'confirm') {
    const mobileAddress = wallet?.address ?? '';
    return (
      <ScrollView
        style={{backgroundColor: theme.colors.bg}}
        contentContainerStyle={contentPad}
        keyboardShouldPersistTaps="handled">
        <ScreenHeader title="Check the code" />
        <Text variant="body" color={theme.colors.textSecondary}>
          On the station, the operator runs{' '}
          <Text variant="mono" color={theme.colors.text}>
            station pair-mobile
          </Text>
          . Show the operator this code and your phone’s address. They find your
          address in the station’s list and type the code; the station checks it
          against its own.
        </Text>
        <Card style={styles.codeCard}>
          <Text
            variant="mono"
            color={theme.colors.text}
            style={styles.code}
            accessibilityLabel={`Confirmation code ${code.replace('-', '').split('').join(' ')}`}>
            {code}
          </Text>
          <View style={styles.phone}>
            <Text variant="label" color={theme.colors.textSecondary}>
              Your phone
            </Text>
            <Text variant="mono" color={theme.colors.text} style={styles.phoneShort}>
              {shortAddress(mobileAddress)}
            </Text>
            <Text variant="caption" color={theme.colors.textMuted} selectable>
              {mobileAddress}
            </Text>
          </View>
        </Card>
        {error !== null ? (
          <Banner variant="warning" title="Couldn’t save">
            {error}
          </Banner>
        ) : null}
        <Banner variant="info" title="Only pair if they match">
          If the codes are different, someone else may be answering. Don’t pair —
          go back and try again on a network you trust.
        </Banner>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          onPress={confirmPairing}>
          Codes match — pair
        </Button>
        <Button
          variant="ghost"
          size="lg"
          fullWidth
          disabled={busy}
          onPress={() => navigation.goBack()}>
          They don’t match
        </Button>
      </ScrollView>
    );
  }

  // Step: paired -------------------------------------------------------------
  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={contentPad}
      keyboardShouldPersistTaps="handled">
      <View style={{alignItems: 'center', gap: theme.spacing.md, marginTop: theme.spacing.lg}}>
        <Heading level="headingLarge">{onboarding ? 'You’re all set' : 'Paired'}</Heading>
        <Text variant="body" color={theme.colors.textSecondary} style={styles.centered}>
          {onboarding
            ? 'You’re connected to this station. Your community is ready — you can send, vouch, and take part from here.'
            : 'Your phone and this station now recognise each other.'}
        </Text>
      </View>
      <StationLine label="This station" name={advertisedName(station)} address={stationAddress} />
      {error !== null ? (
        <Banner variant="warning" title="Couldn’t switch">
          {error}
        </Banner>
      ) : null}
      {stillActive !== null && !onboarding ? (
        <>
          <StationLine
            label="The other station, in use now"
            name={advertisedName(stillActive)}
            address={stillActive.address}
          />
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            onPress={switchAndFinish}>
            Use this station now
          </Button>
          <Button variant="ghost" size="lg" fullWidth disabled={busy} onPress={finish}>
            Keep using the other station
          </Button>
        </>
      ) : (
        <Button variant="primary" size="lg" fullWidth onPress={finish}>
          {onboarding ? 'Enter Railroad' : 'Done'}
        </Button>
      )}
    </ScrollView>
  );
}

function StationLine({label, name, address}: {label: string; name: string; address: string}) {
  const theme = useTheme();
  return (
    <Card style={styles.stationLine}>
      <Text variant="label" color={theme.colors.textSecondary}>
        {label}
      </Text>
      <Text variant="body" color={theme.colors.text} numberOfLines={1}>
        {quoteMemberText(name)}
      </Text>
      <Text variant="mono" color={theme.colors.text}>
        {address}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  stationHeader: {flexDirection: 'row', alignItems: 'center', gap: 12},
  stationText: {flex: 1, minWidth: 0, gap: 2},
  stationLine: {gap: 2},
  codeCard: {alignItems: 'center', paddingVertical: 28, gap: 20},
  code: {fontSize: 32, letterSpacing: 4, fontWeight: '600'},
  phone: {alignItems: 'center', gap: 4},
  phoneShort: {fontSize: 22, fontWeight: '600'},
  centered: {textAlign: 'center'},
});
