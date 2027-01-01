/**
 * Rebuild a key from the recovery circle (ADR-0016), on the member's own new
 * device — never the station (ADR-0006).
 *
 * Three in-screen steps drive the {@link RecoverySession} (the requester side of
 * the ceremony; the crypto lives in Rust):
 *   1. `address` — the member enters (or scans) the identity they are recovering.
 *      That mints an ephemeral recovery key and opens a session.
 *   2. `request` — this device shows a `rrnrecover-req:` QR and, in large type,
 *      the ceremony fingerprint. Every holder must see this *same* fingerprint
 *      before they contribute — it is how two holders notice they were shown
 *      different ceremonies. Progress tracks the pieces gathered so far (the
 *      requester cannot know the circle's real threshold, so the count is a hint,
 *      not a hard target).
 *   3. `scan` — the member scans each holder's `rrnrecover-resp:` QR. A response
 *      for a different ceremony is refused, not mixed in. A piece that doesn't
 *      fit does not stop the others: once enough fit the target address, the
 *      recovered identity is carried into the shared onboarding tail (set a
 *      device passphrase → biometrics → join).
 *
 * The ephemeral secret stays in Rust and is zeroized when the session is dropped.
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Alert, StyleSheet, View} from 'react-native';
import {useIsFocused, usePreventRemove} from '@react-navigation/native';
import QRCode from 'react-native-qrcode-svg';

import {
  Banner,
  Button,
  Card,
  CeremonyFingerprint,
  Field,
  Heading,
  QRScanner,
  Text,
} from '../../components';
import {isValidAddress} from '../../crypto/address';
import {parseAddressQr} from '../../ledger/addressQr';
import {useTheme} from '../../theme';
import type {OnboardingScreenProps} from '../../navigation/types';
import {maxResponses, RecoverySession} from '../../wallet/recoveryRequester';
import type {Wallet} from '../../wallet/Wallet';
import {useOnboarding} from './OnboardingContext';
import {RECOVERY_THRESHOLD} from '../recovery/RecoveryContext';
import {OnboardingScaffold} from './OnboardingScaffold';

const QR_SIZE = 200;

type Step = 'address' | 'request' | 'scan' | 'checking' | 'fault';

interface Notice {
  variant: 'warning' | 'info';
  title: string;
  body: string;
}

export function RecoverFromCircle({
  navigation,
}: OnboardingScreenProps<'RecoverFromCircle'>) {
  const theme = useTheme();
  const {setRecoveredWallet} = useOnboarding();
  // Pauses the camera when this screen is not the focused route — the onboarding
  // stack keeps it mounted underneath the passphrase → ready tail after a
  // successful rebuild, and a still-live scanner there would keep the camera on
  // and could fire a stale scan into an unmounted flow.
  const isFocused = useIsFocused();

  const [step, setStep] = useState<Step>('address');
  const [session, setSession] = useState<RecoverySession | null>(null);
  const [addressInput, setAddressInput] = useState('');
  const [addressError, setAddressError] = useState<string | null>(null);
  const [scanningAddress, setScanningAddress] = useState(false);
  const [responses, setResponses] = useState(0);
  // A synchronous mirror of the gathered count, so two camera events in the same
  // React batch dedupe against the true running total rather than a stale render.
  const responsesRef = useRef(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Set once a rebuild has been carried into the shared tail.
  const [committed, setCommitted] = useState(false);
  const [rebuiltWallet, setRebuiltWallet] = useState<Wallet | null>(null);
  const [askingToLeave, setAskingToLeave] = useState(false);

  // Guard against silently losing a partly-gathered circle. Once at least one
  // holder's piece is in, any exit from the ceremony — the Cancel button, the
  // Android system back, the iOS swipe-back gesture — confirms first, so an
  // accidental leave doesn't discard shares the holders would have to re-scan.
  // usePreventRemove (rather than a bare beforeRemove listener) also feeds
  // preventNativeDismiss, so the iOS gesture is refused before the native pop
  // instead of snapping the screen back under the alert.
  // Once carried on, only Back from the tail focuses this screen again, and then
  // there is an identity to lose. The tail's own reset removes the screen while
  // it is not focused, so that must go through.
  usePreventRemove(responses > 0 && (!committed || isFocused), ({data}) => {
    setAskingToLeave(true);
    Alert.alert(
      'Cancel recovery?',
      "You've gathered pieces from your circle. Leaving now discards them, and your holders would have to scan a fresh request.",
      [
        {
          text: 'Keep going',
          style: 'cancel',
          onPress: () => setAskingToLeave(false),
        },
        {
          text: 'Discard and leave',
          style: 'destructive',
          onPress: () => navigation.dispatch(data.action),
        },
      ],
    );
  });

  const carryOn = useCallback(
    (wallet: Wallet) => {
      setCommitted(true);
      setRecoveredWallet(wallet);
      navigation.navigate('Passphrase');
    },
    [navigation, setRecoveredWallet],
  );

  useEffect(() => {
    if (step !== 'checking' || session === null || askingToLeave) return;
    let current = true;
    session.reconstruct().then(result => {
      if (!current) return;
      if (result.kind === 'fault') {
        setStep('fault');
        return;
      }
      setStep('request');
      if (result.kind === 'recovered') {
        if (result.leftOut) {
          setRebuiltWallet(result.wallet);
        } else {
          carryOn(result.wallet);
        }
        return;
      }
      if (responses >= RECOVERY_THRESHOLD && responses < maxResponses()) {
        setNotice({
          variant: 'info',
          title: 'Still rebuilding',
          body: "Scan another holder — a piece that doesn't fit won't stop the others. If you've scanned everyone in your circle and it still won't rebuild, holders from an earlier circle of yours can help too: enough of their pieces also bring you back.",
        });
      }
    });
    return () => {
      current = false;
    };
  }, [step, session, responses, askingToLeave, carryOn]);

  function begin() {
    const address = addressInput.trim();
    if (!isValidAddress(address)) {
      setAddressError('That is not a valid address.');
      return;
    }
    try {
      setSession(RecoverySession.begin(address));
      responsesRef.current = 0;
      setResponses(0);
      setCommitted(false);
      setNotice(null);
      setStep('request');
    } catch {
      setAddressError('That is not a valid address.');
    }
  }

  // A new ephemeral key, so holders must scan the new request.
  function startOver() {
    if (session === null) return;
    setSession(RecoverySession.begin(addressInput.trim()));
    responsesRef.current = 0;
    setResponses(0);
    setCommitted(false);
    setNotice(null);
    setStep('request');
  }

  function onScanAddress(value: string) {
    // Accept the plain `rrn1…` a credential card shows and the `rrn:…?addr=` QR
    // envelope alike (the same parser the vouch flow uses); anything else is
    // called out, not silently dropped.
    const scanned = parseAddressQr(value);
    if (scanned === null) {
      setNotice({
        variant: 'warning',
        title: "That isn't an address",
        body: 'Scan the address QR from a credential card or a friend’s saved contact.',
      });
      return;
    }
    setAddressInput(scanned.address);
    setAddressError(null);
    setNotice(null);
    setScanningAddress(false);
  }

  function onScanResponse(value: string) {
    if (session === null) return;
    const result = session.addResponseQr(value);
    if (result.kind === 'not-a-response') {
      setNotice({
        variant: 'warning',
        title: "That isn't a recovery response",
        body: 'Scan the response your holder is showing — a request or address QR won’t work here.',
      });
      return;
    }
    if (result.kind === 'wrong-ceremony') {
      setNotice({
        variant: 'warning',
        title: 'That response is for a different recovery',
        body: 'It was made for another ceremony and can’t be used here. Ask the holder to scan your current request.',
      });
      return;
    }

    if (result.kind === 'fault') {
      setNotice({
        variant: 'warning',
        title: 'Something went wrong on this phone',
        body: 'That response couldn’t be checked. Scan it again.',
      });
      return;
    }

    if (result.kind === 'full') {
      responsesRef.current = maxResponses();
      setResponses(responsesRef.current);
      setNotice(null);
      setStep('request');
      return;
    }

    // Accepted. If the count didn't advance, it was a re-scan of a share already
    // held — say so gently and keep going. Compare against the synchronous mirror
    // so a rapid double-scan can't be misjudged against a stale render.
    if (result.responses === responsesRef.current) {
      setNotice({
        variant: 'info',
        title: 'Already have that one',
        body: 'That holder’s piece is already counted. Scan a different holder next.',
      });
      return;
    }
    responsesRef.current = result.responses;
    setResponses(result.responses);
    setNotice(null);
    setStep('checking');
  }

  // --- step: enter the address being recovered ------------------------------
  if (step === 'address') {
    if (scanningAddress) {
      return (
        <OnboardingScaffold
          onBack={() => navigation.goBack()}
          footer={
            <Button
              variant="ghost"
              size="lg"
              fullWidth
              onPress={() => setScanningAddress(false)}>
              Enter it by hand
            </Button>
          }>
          <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
            Scan your address
          </Heading>
          <Text
            variant="body"
            color={theme.colors.textSecondary}
            style={{marginBottom: theme.spacing.lg}}>
            Point the camera at your address QR — from your credential card, or a
            contact a friend saved for you.
          </Text>
          {notice !== null && (
            <View style={{marginBottom: theme.spacing.md}}>
              <Banner variant={notice.variant} title={notice.title}>
                {notice.body}
              </Banner>
            </View>
          )}
          <Card padded={false} style={styles.scanner}>
            <QRScanner onScan={onScanAddress} isActive={isFocused} />
          </Card>
        </OnboardingScaffold>
      );
    }
    return (
      <OnboardingScaffold
        onBack={() => navigation.goBack()}
        footer={
          <Button
            variant="primary"
            size="lg"
            fullWidth
            disabled={addressInput.trim().length === 0}
            onPress={begin}>
            Start recovery
          </Button>
        }>
        <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
          Which identity are you recovering?
        </Heading>
        <Text
          variant="body"
          color={theme.colors.textSecondary}
          style={{marginBottom: theme.spacing.lg}}>
          Enter your rrn1… address — the one on your credential card, or that a
          friend has saved for you.
        </Text>
        <View style={{gap: theme.spacing.md}}>
          <Field
            label="Your address"
            value={addressInput}
            onChangeText={t => {
              setAddressInput(t);
              if (addressError !== null) setAddressError(null);
            }}
            placeholder="rrn1…"
            error={addressError ?? undefined}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
          />
          <Button
            variant="ghost"
            size="md"
            fullWidth
            onPress={() => setScanningAddress(true)}>
            Scan your address instead
          </Button>
        </View>
      </OnboardingScaffold>
    );
  }

  // The requester doesn't know the circle's real threshold, so state the count
  // and give the common case as a hint rather than a hard target.
  const progress = `${responses} ${responses === 1 ? 'piece' : 'pieces'} gathered · usually ${RECOVERY_THRESHOLD} needed`;

  const startOverButton = (variant: 'primary' | 'ghost') => (
    <Button variant={variant} size="lg" fullWidth onPress={startOver}>
      Start over with a new request
    </Button>
  );
  const cancelButton = (
    <Button
      variant="ghost"
      size="lg"
      fullWidth
      onPress={() => navigation.goBack()}>
      Cancel recovery
    </Button>
  );

  // --- step: try to rebuild from what is gathered ---------------------------
  if (step === 'checking') {
    return (
      <OnboardingScaffold
        center
        footer={
          <>
            {startOverButton('ghost')}
            {cancelButton}
          </>
        }>
        <View style={[styles.centerCol, {gap: theme.spacing.md}]}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Heading level="headingSmall" style={styles.centerText}>
            Checking your pieces…
          </Heading>
          <Text
            variant="body"
            color={theme.colors.textSecondary}
            style={styles.centerText}>
            This can take a moment if some of them don't fit.
          </Text>
        </View>
      </OnboardingScaffold>
    );
  }

  if (step === 'fault') {
    return (
      <OnboardingScaffold
        footer={
          <>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onPress={() => setStep('checking')}>
              Try again
            </Button>
            {startOverButton('ghost')}
            {cancelButton}
          </>
        }>
        <Banner variant="warning" title="Something went wrong on this phone">
          Your pieces couldn't be checked. They are still here: try again, or
          start over with a new request.
        </Banner>
      </OnboardingScaffold>
    );
  }

  if (committed) {
    return (
      <OnboardingScaffold
        footer={
          <>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onPress={() => navigation.navigate('Passphrase')}>
              Continue
            </Button>
            {cancelButton}
          </>
        }>
        <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
          You're back.
        </Heading>
        <Text variant="body" color={theme.colors.textSecondary}>
          Continue to set a passphrase for this phone.
        </Text>
      </OnboardingScaffold>
    );
  }

  if (rebuiltWallet !== null) {
    return (
      <OnboardingScaffold
        footer={
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onPress={() => {
              setRebuiltWallet(null);
              carryOn(rebuiltWallet);
            }}>
            Continue
          </Button>
        }>
        <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
          You're back.
        </Heading>
        <Text variant="body" color={theme.colors.textSecondary}>
          Some pieces you scanned weren't used. A piece from an earlier circle
          looks the same as one that doesn't belong, so this isn't anyone's
          fault. If you've had more than one circle, give your current circle
          fresh pieces.
        </Text>
      </OnboardingScaffold>
    );
  }

  if (step === 'request' && responses >= maxResponses()) {
    return (
      <OnboardingScaffold
        footer={
          <>
            {startOverButton('primary')}
            {cancelButton}
          </>
        }>
        <Banner variant="warning" title="This request is full">
          {`It holds ${maxResponses()} pieces, the most it can, and they still don't rebuild your identity. Start over with a new request and show it only to people in your circle, so every piece is one of theirs. If you have had more than one circle, begin with the people in your latest.`}
        </Banner>
      </OnboardingScaffold>
    );
  }

  // --- step: show the request + fingerprint ---------------------------------
  if (step === 'request' && session !== null) {
    return (
      <OnboardingScaffold
        footer={
          <>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onPress={() => {
                setNotice(null);
                setStep('scan');
              }}>
              Scan a holder's response
            </Button>
            {responses > 0 && startOverButton('ghost')}
            {cancelButton}
          </>
        }>
        {notice !== null && (
          <Banner variant={notice.variant} title={notice.title}>
            {notice.body}
          </Banner>
        )}

        <View style={styles.centerCol}>
          <Heading level="headingSmall" style={styles.centerText}>
            Show this to your holders
          </Heading>
          <Card style={styles.qrCard}>
            <View style={styles.qrFrame}>
              <QRCode
                value={session.requestQr()}
                size={QR_SIZE}
                color="#000000"
                backgroundColor="#FFFFFF"
              />
            </View>
          </Card>

          <Text
            variant="caption"
            color={theme.colors.textSecondary}
            style={styles.centerText}>
            Ceremony fingerprint
          </Text>
          <CeremonyFingerprint
            code={session.fingerprint()}
            fontSize={28}
            style={styles.fingerprint}
          />
          <Text
            variant="body"
            color={theme.colors.textSecondary}
            style={[styles.centerText, {marginBottom: theme.spacing.md}]}>
            Every holder must see this exact code on their own screen, all four
            groups. Read it aloud together — if it doesn't match, stop. Each
            holder scans this request from your screen, in person; a holder who
            gets it as a message reads the code back to you by voice. Never send
            the code with the request.
          </Text>

          <View
            style={[
              styles.progress,
              {
                backgroundColor: theme.colors.surfaceRaised,
                borderColor: theme.colors.border,
              },
            ]}>
            <Text variant="label" color={theme.colors.text}>
              {progress}
            </Text>
          </View>
        </View>
      </OnboardingScaffold>
    );
  }

  // --- step: scan holder responses ------------------------------------------
  return (
    <OnboardingScaffold
      footer={
        <>
          <Button
            variant="ghost"
            size="lg"
            fullWidth
            onPress={() => setStep('request')}>
            Show my request again
          </Button>
          {cancelButton}
        </>
      }>
      {notice !== null && (
        <Banner variant={notice.variant} title={notice.title}>
          {notice.body}
        </Banner>
      )}
      <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
        Scan a holder's response
      </Heading>
      <Text
        variant="body"
        color={theme.colors.textSecondary}
        style={{marginBottom: theme.spacing.md}}>
        Point the camera at the response each holder shows you. {progress}.
      </Text>
      <Card padded={false} style={styles.scanner}>
        <QRScanner onScan={onScanResponse} isActive={step === 'scan' && isFocused} />
      </Card>
    </OnboardingScaffold>
  );
}

const styles = StyleSheet.create({
  scanner: {height: 320, overflow: 'hidden'},
  centerCol: {alignItems: 'center'},
  centerText: {textAlign: 'center'},
  qrCard: {padding: 14, marginTop: 12, marginBottom: 16},
  qrFrame: {backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12},
  fingerprint: {
    marginTop: 2,
    marginBottom: 12,
  },
  progress: {
    borderWidth: 1,
    borderRadius: 9999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
});
