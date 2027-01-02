/**
 * Confirm received payment (T1.2.6).
 *
 * Opened from the Home inbox for one incoming proposal. The receiver reviews who
 * is paying, how much, the memo, and how long until the proposal expires, then
 * either **confirms** — which signs a real `TransactionConfirmation` with the
 * unlocked session wallet and transmits it to the station over the authenticated
 * channel ({@link useConfirmProposal}), moving the transaction into its
 * settlement window — or presses **Reject**. The app cannot send a refusal yet,
 * so the screen asks first and says so: nothing is signed or sent, and this phone
 * stops asking until the app restarts. An expired proposal can no longer be
 * confirmed.
 *
 * A proposal with a negative amount is a **payment request**: confirming it
 * debits the member (ADR-0018). The screen branches on {@link paymentRole}, so a
 * request reads as one — "asking you to pay", a red amount, a warning, and
 * **Pay** / **Decline** — never as an incoming payment. The signing call is the
 * same either way: a confirmation is a confirmation.
 *
 * The confirmed state shows immediately via the local overlay; the balance change
 * follows when the settlement window elapses on the station.
 */
import {useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  Amount,
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  Countdown,
  Heading,
  Identicon,
  Text,
} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle, signedSentence} from '../../errors/copy';
import {UNANSWERED_CONFIRMATION, type Failure} from '../../errors/failure';
import {
  deadlineLabel,
  isConfirmationUnanswered,
  isExpired,
  paymentCopy,
  paymentRole,
  settlementAt,
  shortAddress,
  tierBadge,
  useActivity,
  useConfirmProposal,
  useRecordDecision,
  useVerifiedProposal,
} from '../../ledger';
import {cleanMemberText, isolateMemberText} from '../../text/memberText';
import {useTheme} from '../../theme';
import {useWalletSession} from '../../wallet/WalletSession';
import {
  confirmRefusal,
  RecordUnverifiedError,
  type VerifiedProposal,
} from '../../wallet/verifiedRecord';
import type {MainStackScreenProps} from '../../navigation/types';
import {PaymentParty} from './PaymentParty';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';

type Step =
  | {kind: 'detail'}
  | {kind: 'confirmed'; v: VerifiedProposal; at: number}
  | {kind: 'leaving'};

function describe(v: VerifiedProposal) {
  const counterparty = shortAddress(v.sender);
  const role = paymentRole({direction: 'in', amountCenti: v.amountCenti});
  return {
    counterparty,
    isRequest: role === 'requesting_from_you',
    copy: paymentCopy(role, counterparty, v.amountCenti),
  };
}

export function ConfirmReceived({route, navigation}: MainStackScreenProps<'ConfirmReceived'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {data} = useActivity();
  const verified = useVerifiedProposal(route.params.id);
  const {wallet} = useWalletSession();
  const recordDecision = useRecordDecision();
  const confirmProposal = useConfirmProposal();
  const tx = data?.find(t => t.id === route.params.id);

  const [step, setStep] = useState<Step>({kind: 'detail'});
  const [failure, setFailure] = useState<Failure | null>(() =>
    isConfirmationUnanswered(route.params.id) ? UNANSWERED_CONFIRMATION : null,
  );
  const [busy, setBusy] = useState(false);

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  function back(label = 'Back', onPress = () => navigation.goBack()) {
    return <BackLink label={label} onPress={onPress} />;
  }

  if (tx === undefined) {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        {back()}
        <Text variant="body" color={theme.colors.textSecondary}>
          This proposal isn’t available.
        </Text>
      </ScrollView>
    );
  }

  const v = verified.data;
  // Only the station knows how long a certificate-backed payment has, and its row
  // is all there is before the signed record is read.
  const deadline = v === undefined || v.certId !== undefined ? tx.expiresAt : v.expiresAt;
  const unanswered = failure?.outcome === 'unknown';
  const noAnswerBanner = unanswered && (
    <Banner variant="warning" title={failureTitle('unknown', 'confirm')}>
      <FailureNotice failure={failure} action="confirm" />
    </Banner>
  );

  function askToLeave() {
    setStep({kind: 'leaving'});
  }

  async function setAside() {
    if (tx === undefined) return;
    await recordDecision(tx.id, {state: 'set-aside'});
    navigation.goBack();
  }

  async function confirmReceipt(proposal: VerifiedProposal) {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailure(f => (f?.outcome === 'unknown' ? f : null));
    // The wallet is already unlocked for the session (lock screen), so this signs
    // and transmits the confirmation with no further prompt. The hook records the
    // local `confirmed` overlay on success.
    const when = Math.floor(Date.now() / 1000);
    const result = await confirmProposal(proposal);
    setBusy(false);
    if (result.ok) {
      setStep({kind: 'confirmed', v: proposal, at: when});
      return;
    }
    setFailure(result.failure);
  }

  // Step: confirmed (success) ------------------------------------------------
  if (step.kind === 'confirmed') {
    const {counterparty, isRequest, copy} = describe(step.v);
    // The status block reads the *live* transaction (`useActivity` is refreshed by
    // the station subscribe channel), so if the payment is disputed, voided, or
    // simply settles while this screen is still open, we show its real state
    // instead of counting down to a settlement that may never happen.
    const settleAt = settlementAt({
      ...tx,
      confirmedAt: step.at,
      oracleTier: step.v.effectiveTier,
    });
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <View style={styles.center}>
          <Heading level="headingLarge">
            {isRequest ? 'You agreed to pay' : 'You confirmed receipt'}
          </Heading>
          <Text variant="body" color={theme.colors.textSecondary} style={styles.centerText}>
            {signedSentence(isRequest, copy.magnitude, counterparty)}
          </Text>
          {cleanMemberText(step.v.memo ?? '') !== '' && (
            <Text variant="body" color={theme.colors.textSecondary} style={styles.centerText}>
              “{isolateMemberText(step.v.memo ?? '')}”
            </Text>
          )}
        </View>
        {tx.state === 'disputed' ? (
          <>
            <Banner variant="warning" title="This payment is being disputed">
              Settlement is frozen while a jury of three weighs it. Your confirmation stands unless
              the dispute is upheld.
            </Banner>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              onPress={() => navigation.navigate('DisputeDetail', {txId: tx.id})}>
              View dispute
            </Button>
          </>
        ) : tx.state === 'cancelled' ? (
          <Banner variant="danger" title="This payment was reversed">
            A dispute against it was upheld, so the transfer was voided — it no longer counts.
          </Banner>
        ) : tx.state === 'settled' ? (
          <Banner variant="success" title="Settled">
            The settlement window passed — this payment is complete.
          </Banner>
        ) : (
          <Card style={styles.settleCard}>
            <Text variant="label" color={theme.colors.accent} style={styles.settleLabel}>
              WILL SETTLE IN
            </Text>
            <Countdown until={settleAt ?? 0} color={theme.colors.text} style={styles.settleClock} />
            <Text variant="caption" color={theme.colors.textSecondary}>
              Settlement window
            </Text>
          </Card>
        )}
        <Button variant="primary" size="lg" fullWidth onPress={() => navigation.goBack()}>
          Back to inbox
        </Button>
      </ScrollView>
    );
  }

  // Step: asking before leaving it unconfirmed -------------------------------
  if (step.kind === 'leaving') {
    // Leaving is offered before the signed record is read, so the row may be all there is.
    const {counterparty, isRequest} =
      v === undefined
        ? {counterparty: tx.counterparty, isRequest: paymentRole(tx) === 'requesting_from_you'}
        : describe(v);
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <View style={styles.center}>
          <Heading level="headingLarge">
            {isRequest ? 'Leave this request unpaid?' : 'Leave this payment unconfirmed?'}
          </Heading>
          <Text variant="body" color={theme.colors.textSecondary} style={styles.centerText}>
            Nothing is sent, so {counterparty} is not told.{' '}
            {isRequest ? 'The request' : 'The payment'} ends by itself: after{' '}
            {deadline === undefined ? 'its time runs out' : deadlineLabel(deadline)} it can no longer
            be confirmed. This phone stops asking you about it until the app restarts.
          </Text>
        </View>
        <Button variant="primary" size="lg" fullWidth onPress={setAside}>
          Yes, leave it
        </Button>
        <Button variant="ghost" size="lg" fullWidth onPress={() => setStep({kind: 'detail'})}>
          Go back
        </Button>
      </ScrollView>
    );
  }

  // Step: detail -------------------------------------------------------------
  if (v === undefined) {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        {back()}
        {verified.isError ? (
          <UnverifiedRecordBanner error={verified.error} />
        ) : (
          <>
            <Card>
              <Text variant="body" color={theme.colors.textSecondary}>
                Checking the signed proposal…
              </Text>
            </Card>
            <Button variant="primary" size="lg" fullWidth disabled onPress={() => {}}>
              Checking…
            </Button>
          </>
        )}
        {unanswered ? (
          noAnswerBanner
        ) : (
          <Button variant="ghost" size="lg" fullWidth onPress={askToLeave}>
            Reject
          </Button>
        )}
      </ScrollView>
    );
  }

  const {counterparty, isRequest, copy} = describe(v);
  const refusal =
    (wallet === null ? undefined : confirmRefusal(v, wallet.address, Date.now() / 1000)) ??
    (v.certId !== undefined && isExpired(tx) ? 'expired' : undefined);
  const badge = tierBadge(v.effectiveTier);

  return (
    <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
      {back()}
      <View style={styles.center}>
        <Identicon seed={v.sender} size={56} />
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.heading}
        </Text>
        <Amount centi={v.amountCenti} size="xl" />
        {badge !== null && <Badge variant={badge.variant}>{badge.label}</Badge>}
      </View>
      <Card style={{gap: theme.spacing.md}}>
        <Row theme={theme} label="For">
          <Text variant="body" color={theme.colors.text}>
            {v.memo !== undefined && v.memo.length > 0 ? v.memo : '—'}
          </Text>
        </Row>
        {isRequest ? (
          <PaymentParty label="Pay to" address={v.sender} />
        ) : (
          <Row theme={theme} label="From">
            <Text variant="mono" color={theme.colors.text}>
              {counterparty}
            </Text>
          </Row>
        )}
        {deadline !== undefined && (
          <Row theme={theme} label={refusal === 'expired' ? 'Expired' : 'Expires in'}>
            {refusal === 'expired' ? (
              <Text variant="body" color={theme.colors.danger}>
                Expired
              </Text>
            ) : (
              <Countdown until={deadline} color={theme.colors.text} />
            )}
          </Row>
        )}
      </Card>

      {refusal === 'expired' && !unanswered ? (
        <Banner variant="warning" title="This proposal expired">
          It passed its confirmation deadline and can no longer be confirmed. Ask {counterparty}{' '}
          to propose it again.
        </Banner>
      ) : refusal === 'not-addressed-to-you' ? (
        <>
          <UnverifiedRecordBanner error={new RecordUnverifiedError('not-addressed-to-you')} />
          <Button variant="ghost" size="lg" fullWidth onPress={askToLeave}>
            Reject
          </Button>
        </>
      ) : (
        <>
          {isRequest ? (
            <Banner variant="warning" title="This is a request for you to pay">
              Confirming signs a debit of {copy.magnitude} from your balance to {counterparty}. Only
              pay requests you agreed to.
            </Banner>
          ) : (
            <Banner variant="info" title="Only confirm what’s true">
              Tapping “All good” signs your name to “I received this.” If you didn’t, reject it — your
              word is part of the ledger.
            </Banner>
          )}
          {v.effectiveTier === 2 && (
            <Banner variant="warning" title="This one stakes your reputation">
              {isRequest
                ? 'At this amount, confirming puts your standing behind the payment (Tier 2). Only confirm it if you truly agreed to pay.'
                : 'At this amount, confirming puts your standing behind the payment (Tier 2). Only vouch for it if you truly received it.'}
            </Banner>
          )}
          {unanswered ? (
            noAnswerBanner
          ) : failure !== null ? (
            <Banner variant="danger" title={failureTitle(failure.outcome, 'confirm')}>
              <FailureNotice failure={failure} action="confirm" />
            </Banner>
          ) : null}
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={wallet === null}
            onPress={() => confirmReceipt(v)}>
            {unanswered
              ? 'Check again'
              : isRequest
                ? `Pay ${copy.magnitude}`
                : 'All good — I received this'}
          </Button>
          {!unanswered && (
            <Button variant="ghost" size="lg" fullWidth disabled={busy} onPress={askToLeave}>
              {isRequest ? 'Decline' : 'Reject'}
            </Button>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** A label / value row inside a card. */
function Row({
  theme,
  label,
  children,
}: {
  theme: ReturnType<typeof useTheme>;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.row}>
      <Text variant="body" color={theme.colors.textSecondary}>
        {label}
      </Text>
      <View style={styles.rowValue}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {alignItems: 'center', gap: 10},
  centerText: {textAlign: 'center'},
  row: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12},
  rowValue: {flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1},
  settleCard: {alignItems: 'center', gap: 8, paddingVertical: 24},
  settleLabel: {letterSpacing: 1, fontWeight: '700'},
  settleClock: {fontSize: 36, lineHeight: 44, fontWeight: '700'},
});
