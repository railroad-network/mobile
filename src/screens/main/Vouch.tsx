/**
 * Vouch flow (T1.4.1).
 *
 * A four-step full-screen flow (from the Community tab): identify the subject
 * (scan their address QR in person, or paste the address) → add a statement and
 * an optional reputation stake → review → sign and submit. The vouch is a real
 * voucher-signed attestation built on-device ({@link createSignedVouch} via
 * {@link useSubmitVouch}) and transmitted over the authenticated channel; the
 * community it is stamped into comes from the station's `whoami` at vouch time.
 *
 * The QR accepts both payload forms of `station/docs/spec/qr-payloads.md` §1 —
 * bare bech32 and the `rrn:address?addr=…&n=…` envelope. A carried nickname is
 * what that person calls themselves: it is offered, quoted, and saved only if
 * the voucher takes it. It never enters the signed vouch.
 *
 * Edge cases: an invalid address blocks; vouching for your own address blocks;
 * a zero stake is allowed (Phase 0 records but does not enforce stakes) but the
 * review step says what staking means. Online-only like Send: if the station is
 * unreachable nothing is queued — the user retries when connected.
 */
import {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  Banner,
  Button,
  Card,
  Field,
  Heading,
  Identicon,
  QRScanner,
  ScreenHeader,
  StarMark,
  Text,
} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import {appFailure, type Failure} from '../../errors/failure';
import {
  formatCommons,
  parseAddressQr,
  parseCommons,
  shortAddress,
  useConnectivity,
  useIdentity,
  useSubmitVouch,
  useVouchCounts,
} from '../../ledger';
import {cleanMemberText, isolateMemberText} from '../../text/memberText';
import {NICKNAME_MAX} from '../../wallet/vouchNicknames';
import {useWalletSession} from '../../wallet/WalletSession';
import {useTheme, type Theme} from '../../theme';
import type {MainStackScreenProps} from '../../navigation/types';
import type {StationVouchEffect} from '../../network/StationClient';
import {VouchEffectCard} from './VouchEffectCard';

/** Statement length cap (plain text), matching the memo cap elsewhere. */
const STATEMENT_MAX = 200;

type Step = 'subject' | 'details' | 'review' | 'success';

export function Vouch({navigation}: MainStackScreenProps<'Vouch'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const {data: identity} = useIdentity();
  const {isOffline} = useConnectivity();
  const {wallet} = useWalletSession();
  const submitVouch = useSubmitVouch();

  const [step, setStep] = useState<Step>('subject');
  const [subjectInput, setSubjectInput] = useState('');
  const [subject, setSubject] = useState('');
  const [scanning, setScanning] = useState(false);
  const [nickname, setNickname] = useState('');
  const [offeredName, setOfferedName] = useState('');
  const [statement, setStatement] = useState('');
  const [stake, setStake] = useState('');
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [stakeError, setStakeError] = useState<string | null>(null);

  // Submit step.
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);

  // Result of a completed vouch, for the success screen.
  const [vouchId, setVouchId] = useState('');
  const [community, setCommunity] = useState('');
  const [effect, setEffect] = useState<StationVouchEffect>();

  // The stake field is optional: empty means 0 (recorded, not enforced in Phase 0).
  const parsedStake = stake.trim().length === 0 ? {centi: 0} : parseCommons(stake);
  const stakeCenti = 'centi' in parsedStake ? parsedStake.centi : 0;
  const typedName = cleanMemberText(nickname) === '' ? undefined : isolateMemberText(nickname);

  // --- Step transitions -----------------------------------------------------

  /** Validates a candidate subject (typed or scanned); advances on success. */
  function acceptSubject(raw: string) {
    const scanned = parseAddressQr(raw);
    if (scanned === null) {
      setSubjectError('That doesn’t look like a valid rrn1… address.');
      return;
    }
    if (identity?.address !== undefined && scanned.address === identity.address) {
      setSubjectError('That’s your own address — you can’t vouch for yourself.');
      return;
    }
    if (scanned.address !== subject) {
      setNickname('');
    }
    setSubject(scanned.address);
    setOfferedName(cleanMemberText(scanned.nickname ?? ''));
    setSubjectError(null);
    setStep('details');
  }

  function confirmDetails() {
    if ('error' in parsedStake) {
      setStakeError(parsedStake.error);
      return;
    }
    setStakeError(null);
    setStep('review');
  }

  async function submit() {
    if (busy) {
      return;
    }
    // Authoritative self-vouch guard against the *real* wallet address (the
    // subject step only knows the displayed identity).
    if (wallet !== null && wallet.address === subject) {
      setFailure(appFailure('not-sent', 'own-address'));
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await submitVouch(subject, statement.trim(), stakeCenti, nickname.trim());
    setBusy(false);
    if (result.ok) {
      setVouchId(result.vouchId);
      setCommunity(result.community);
      setEffect(result.effect);
      setStep('success');
      return;
    }
    setFailure(result.failure);
  }

  // --- Rendering ------------------------------------------------------------

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  // Step: subject ------------------------------------------------------------
  if (step === 'subject') {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <ScreenHeader
          title="Vouch for someone"
          subtitle={
            'In person: they show their address QR, you scan it and stake your ' +
            'word that they’re real.'
          }
          onBack={() => navigation.goBack()}
        />
        {scanning ? (
          <View style={{gap: theme.spacing.md}}>
            <QRScanner
              onScan={value => {
                setScanning(false);
                setSubjectInput(value.trim());
                acceptSubject(value);
              }}
              style={styles.scanner}
            />
            <Button variant="secondary" size="lg" fullWidth onPress={() => setScanning(false)}>
              Cancel scan
            </Button>
          </View>
        ) : (
          <View style={{gap: theme.spacing.md}}>
            <Field
              label="Vouch for"
              value={subjectInput}
              onChangeText={t => {
                setSubjectInput(t);
                if (subjectError !== null) setSubjectError(null);
              }}
              error={subjectError ?? undefined}
              placeholder="rrn1…"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
            />
            <Button variant="accent" size="lg" fullWidth onPress={() => setScanning(true)}>
              Scan their QR code
            </Button>
          </View>
        )}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={subjectInput.trim().length === 0}
          onPress={() => acceptSubject(subjectInput)}>
          Continue
        </Button>
      </ScrollView>
    );
  }

  // Step: statement + stake --------------------------------------------------
  if (step === 'details') {
    return (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{backgroundColor: theme.colors.bg}}
        contentContainerStyle={contentPad}>
        <ScreenHeader title="About them" onBack={() => setStep('subject')} />
        <Card style={styles.subjectCard}>
          <Identicon seed={subject} size={40} />
          <View style={styles.subjectText}>
            <Text variant="mono" color={theme.colors.text} numberOfLines={1}>
              {shortAddress(subject)}
            </Text>
            <Text variant="caption" color={theme.colors.textSecondary}>
              The person you’re vouching for
            </Text>
          </View>
        </Card>
        <Field
          label="Their name (kept on your phone)"
          value={nickname}
          onChangeText={setNickname}
          placeholder="e.g. Maria from the mill"
          maxLength={NICKNAME_MAX}
          hint="Optional — a note to yourself, never sent"
        />
        {offeredName !== '' && offeredName !== nickname && (
          <View style={{gap: theme.spacing.xs}}>
            <Text variant="caption" color={theme.colors.textSecondary}>
              Their code says they call themselves “{isolateMemberText(offeredName)}”.
            </Text>
            <Button variant="secondary" size="md" onPress={() => setNickname(offeredName)}>
              Use that name
            </Button>
          </View>
        )}
        <Field
          label="Your statement"
          value={statement}
          onChangeText={setStatement}
          placeholder="e.g. I’ve known them for years"
          maxLength={STATEMENT_MAX}
          hint="Optional — recorded with the vouch for the community to see"
        />
        <Field
          label="Reputation to stake"
          value={stake}
          onChangeText={t => {
            setStake(t);
            if (stakeError !== null) setStakeError(null);
          }}
          error={stakeError ?? undefined}
          placeholder="0.00"
          keyboardType="decimal-pad"
          autoCorrect={false}
          hint="Optional — points you put behind your word"
        />
        <Button variant="primary" size="lg" fullWidth onPress={confirmDetails}>
          Review vouch
        </Button>
      </ScrollView>
    );
  }

  // Step: review -------------------------------------------------------------
  if (step === 'review') {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <ScreenHeader title="Review vouch" onBack={() => setStep('details')} />
        <Card style={{gap: theme.spacing.md}}>
          <Row theme={theme} label="For">
            <Identicon seed={subject} size={28} />
            <View style={styles.rowSubject}>
              {typedName !== undefined && (
                <Text variant="body" color={theme.colors.text} numberOfLines={1}>
                  {typedName}
                </Text>
              )}
              <Text variant="mono" color={theme.colors.text} numberOfLines={1}>
                {shortAddress(subject)}
              </Text>
            </View>
          </Row>
          <Row theme={theme} label="Statement">
            <Text variant="body" color={theme.colors.text}>
              {statement.trim().length > 0 ? statement.trim() : '—'}
            </Text>
          </Row>
          <Row theme={theme} label="Stake">
            <Text variant="body" color={theme.colors.text}>
              {formatCommons(stakeCenti)} points
            </Text>
          </Row>
        </Card>
        <Banner variant="warning" title="This is your word">
          A vouch tells the community this person is real and known to you. It’s recorded
          permanently under your name{stakeCenti > 0 ? ', with your stake behind it' : ''}.
        </Banner>
        {isOffline && (
          <Banner variant="warning" title="You’re offline">
            Connect to your station to submit this vouch.
          </Banner>
        )}
        {failure !== null && (
          <Banner variant="danger" title={failureTitle(failure.outcome, 'vouch')}>
            <FailureNotice failure={failure} action="vouch" />
          </Banner>
        )}
        <Button variant="primary" size="lg" fullWidth loading={busy} onPress={submit}>
          Sign &amp; vouch
        </Button>
      </ScrollView>
    );
  }

  // Step: success ------------------------------------------------------------
  return (
    <VouchSuccess
      theme={theme}
      contentPad={contentPad}
      selfSeed={identity?.address ?? wallet?.address ?? ''}
      subjectSeed={subject}
      typedName={typedName}
      statement={statement.trim()}
      stakeCenti={stakeCenti}
      community={community}
      vouchId={vouchId}
      effect={effect}
      onDone={() => navigation.goBack()}
    />
  );
}

/**
 * The vouch success screen (T1.4.4): a subtle one-shot reveal of the brand mark,
 * the voucher→subject pair, the statement and stake, and the member's truthful
 * "vouching chain" counts. The counts come from {@link useVouchCounts}, fetched
 * fresh now that the vouch is recorded; if that read fails the chain line is
 * hidden rather than showing a fabricated number.
 */
function VouchSuccess({
  theme,
  contentPad,
  selfSeed,
  subjectSeed,
  typedName,
  statement,
  stakeCenti,
  community,
  vouchId,
  effect,
  onDone,
}: {
  theme: Theme;
  contentPad: object;
  selfSeed: string;
  subjectSeed: string;
  typedName: string | undefined;
  statement: string;
  stakeCenti: number;
  community: string;
  vouchId: string;
  effect: StationVouchEffect | undefined;
  onDone: () => void;
}) {
  const counts = useVouchCounts(true);

  // One-shot reveal: a 0→1 progress drives the mark's scale/opacity and the
  // summary's fade/rise. Respect reduced-motion by jumping to the final state.
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(reduced => {
        if (cancelled) {
          return;
        }
        if (reduced) {
          progress.setValue(1);
          return;
        }
        Animated.timing(progress, {
          toValue: 1,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      })
      .catch(() => progress.setValue(1));
    return () => {
      cancelled = true;
    };
  }, [progress]);

  const rise = progress.interpolate({inputRange: [0, 1], outputRange: [8, 0]});
  const markScale = progress.interpolate({inputRange: [0, 1], outputRange: [0.9, 1]});

  return (
    <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
      <View style={{alignItems: 'center', gap: theme.spacing.md, marginTop: theme.spacing.lg}}>
        <Animated.View style={{opacity: progress, transform: [{scale: markScale}]}}>
          <StarMark size={56} color={theme.colors.primary} />
        </Animated.View>
        <Heading level="headingLarge">Vouch recorded</Heading>
      </View>

      <Animated.View
        style={{gap: theme.spacing.lg, opacity: progress, transform: [{translateY: rise}]}}>
        <View style={styles.chain}>
          <View style={styles.party}>
            <Identicon seed={selfSeed} size={52} />
            <Text variant="body" color={theme.colors.text}>
              You
            </Text>
          </View>
          <Text variant="caption" color={theme.colors.textSecondary}>
            vouched for
          </Text>
          <View style={styles.party}>
            <Identicon seed={subjectSeed} size={52} />
            {typedName !== undefined && (
              <Text
                variant="body"
                color={theme.colors.text}
                numberOfLines={1}
                style={styles.partyLabel}>
                {typedName}
              </Text>
            )}
            <Text
              variant="mono"
              color={theme.colors.text}
              numberOfLines={1}
              style={styles.partyLabel}>
              {shortAddress(subjectSeed)}
            </Text>
          </View>
        </View>

        {statement.length > 0 && (
          <Text variant="body" color={theme.colors.textSecondary} style={styles.centered}>
            “{isolateMemberText(statement)}”
          </Text>
        )}

        <VouchEffectCard effect={effect} />

        {!counts.isError && (
          <Card style={{gap: theme.spacing.sm}}>
            <Text variant="label" color={theme.colors.textSecondary}>
              Your vouching chain
            </Text>
            {counts.data !== undefined ? (
              <>
                <Row theme={theme} label="You’ve vouched for">
                  <Text variant="body" color={theme.colors.text}>
                    {peopleCount(counts.data.given)}
                  </Text>
                </Row>
                <Row theme={theme} label="Vouched for you">
                  <Text variant="body" color={theme.colors.text}>
                    {peopleCount(counts.data.received)}
                  </Text>
                </Row>
              </>
            ) : (
              <Text variant="body" color={theme.colors.textMuted}>
                Counting…
              </Text>
            )}
          </Card>
        )}

        <View style={{gap: theme.spacing.xs, alignItems: 'center'}}>
          <Text variant="caption" color={theme.colors.textMuted} style={styles.centered}>
            On the {isolateMemberText(community)} record
          </Text>
          {stakeCenti > 0 && (
            <Text variant="caption" color={theme.colors.textMuted} style={styles.centered}>
              {formatCommons(stakeCenti)} staked
            </Text>
          )}
          {vouchId.length > 0 && (
            <Text variant="caption" color={theme.colors.textMuted} style={styles.centered}>
              Vouch {shortId(vouchId)}
            </Text>
          )}
        </View>
      </Animated.View>

      <Button variant="primary" size="lg" fullWidth onPress={onDone}>
        Done
      </Button>
    </ScrollView>
  );
}

/** "N person" / "N people" — the human count for the vouching-chain line. */
function peopleCount(n: number): string {
  return `${n} ${n === 1 ? 'person' : 'people'}`;
}


/** A label / value row inside the review card. */
function Row({theme, label, children}: {theme: Theme; label: string; children: React.ReactNode}) {
  return (
    <View style={styles.row}>
      <Text variant="body" color={theme.colors.textSecondary}>
        {label}
      </Text>
      <View style={styles.rowValue}>{children}</View>
    </View>
  );
}

/** A short, human handle for a vouch id (hex) on the success screen. */
function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`;
}

const styles = StyleSheet.create({
  scanner: {height: 280, borderRadius: 16, overflow: 'hidden'},
  subjectCard: {flexDirection: 'row', alignItems: 'center', gap: 14},
  subjectText: {flex: 1, minWidth: 0, gap: 2},
  row: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12},
  rowValue: {flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1},
  rowSubject: {flexShrink: 1, gap: 2},
  centered: {textAlign: 'center'},
  chain: {alignItems: 'center', gap: 10},
  party: {alignItems: 'center', gap: 8},
  partyLabel: {maxWidth: 240, textAlign: 'center'},
});
