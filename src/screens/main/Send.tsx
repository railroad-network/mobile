/**
 * Send payment flow (T1.2.5).
 *
 * A four-step flow inside the Send tab: pick a recipient (paste or scan a
 * `rrn1…` address) → enter an amount + optional memo → review → propose. The
 * proposal is a real sender-signed {@link SignedSendProposal} created on-device
 * via the Rust FFI ({@link createSendProposal}) with the session's unlocked
 * wallet. It is sent to the station there and then, and shows as **Pending** in
 * Home / History. Nothing is queued for later.
 *
 * Sign convention: the amount the user types is what they *pay*, so the proposal
 * carries a positive `amountCenti` (station convention: positive = sender pays
 * receiver), while the transaction shown is a debit (negative).
 *
 * Edge cases (per the acceptance): an invalid address blocks; sending to your
 * own address blocks; an amount above the balance is allowed but warns (the
 * mutual-credit ledger permits going into debt).
 */
import {useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  Amount,
  Banner,
  Button,
  Card,
  Field,
  Heading,
  QRScanner,
  ScreenHeader,
  Text,
} from '../../components';
import {
  formatCommons,
  formatSignedCommons,
  parseAddressQr,
  parseCommons,
  shortAddress,
  useActivity,
  useBalance,
  canSpendCenti,
  MAX_PAYMENT_CENTI,
  useConnectivity,
  useIdentity,
  useSendProposal,
  type PaymentHandle,
  useDraft,
} from '../../ledger';
import {FailureNotice} from '../../components/FailureNotice';
import {EARLIER_MAY_GO_THROUGH, failureTitle} from '../../errors/copy';
import {appFailure, type Failure} from '../../errors/failure';
import {useWalletSession} from '../../wallet/WalletSession';
import {useTheme, type Theme} from '../../theme';
import type {MainTabScreenProps} from '../../navigation/types';
import {PaymentParty} from './PaymentParty';

/** Memo length cap (plain text). */
const MEMO_MAX = 200;

type Step = 'recipient' | 'amount' | 'review' | 'success';

const NOTHING_TYPED = {
  recipient: '',
  amount: '',
  memo: '',
  // A payment that failed, or may have gone through, must be checked rather than
  // sent afresh after a lock.
  failure: null as SendFailure | null,
};

interface SendFailure {
  failure: Failure;
  payment: string;
  waitingOn?: PaymentHandle;
}

function paymentKey(receiver: string, amountCenti: number, memo: string): string {
  return JSON.stringify([receiver, amountCenti, memo.trim()]);
}

export function Send({navigation}: MainTabScreenProps<'Send'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const {data: identity} = useIdentity();
  const {data: balance} = useBalance();
  const {data: activity} = useActivity();
  const {isOffline} = useConnectivity();
  const {wallet} = useWalletSession();
  const sendProposal = useSendProposal();

  const [step, setStep] = useState<Step>('recipient');
  const [typed, setTyped, sendDraft] = useDraft('send', NOTHING_TYPED);
  const {recipient, amount, memo, failure} = typed;
  const setRecipient = (next: string) => setTyped(was => ({...was, recipient: next}));
  const setAmount = (next: string) => setTyped(was => ({...was, amount: next}));
  const setMemo = (next: string) => setTyped(was => ({...was, memo: next}));
  const setFailure = (next: SendFailure | null) => setTyped(was => ({...was, failure: next}));
  const [scanning, setScanning] = useState(false);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);

  // Submit step.
  const [busy, setBusy] = useState(false);

  // Result of a completed send, for the success screen.
  const [sentId, setSentId] = useState('');
  const [sentOnRepeat, setSentOnRepeat] = useState(false);

  const parsed = parseCommons(amount);
  const amountCenti = 'centi' in parsed ? parsed.centi : 0;
  const recipientLabel = recipient.trim().length > 0 ? shortAddress(recipient.trim()) : 'this neighbour';
  const unanswered =
    failure?.waitingOn !== undefined ||
    failure?.failure.outcome === 'earlier-unknown' ||
    failure?.failure.outcome === 'other-station';
  const sameAsFailed = failure?.payment === paymentKey(recipient.trim(), amountCenti, memo);
  const checking = sameAsFailed ? failure?.waitingOn : undefined;
  // An edited payment is not the one in doubt.
  const earlierInDoubt = unanswered && !sameAsFailed;

  // The station counts a payment it holds, so one being checked on is left out.
  // Until the list shows it, whether the station's figure holds it is not known.
  const committed = balance?.committedCenti;
  const checked = activity?.find(tx => tx.id === checking?.id);
  const counted = checked !== undefined && checked.state !== 'settled' && checked.state !== 'cancelled';
  const listedWaitingOut =
    committed === undefined || (checking !== undefined && checked === undefined)
      ? undefined
      : Math.max(0, committed - (counted ? amountCenti : 0));
  // A payment in the station's hands can show up as committed, so what else is
  // waiting stays as it was when this one was pressed.
  const [atPress, setAtPress] = useState<number>();
  const waitingOut = busy ? atPress : listedWaitingOut;
  const canSpend =
    balance === undefined ? undefined : canSpendCenti(balance.centi, waitingOut, balance.floorCenti);
  const overLimit = amountCenti > MAX_PAYMENT_CENTI;
  const overSpendable = canSpend !== undefined && amountCenti > canSpend;
  const insufficient =
    !overSpendable && balance !== undefined && amountCenti > balance.centi - (waitingOut ?? 0);
  const availableAfter =
    balance === undefined || waitingOut === undefined
      ? undefined
      : balance.centi - waitingOut - amountCenti;
  const limits = [
    canSpend === 0
      ? 'You can’t spend anything right now.'
      : canSpend !== undefined && `You can spend up to ${formatCommons(canSpend)}.`,
    `One payment can be at most ${formatCommons(MAX_PAYMENT_CENTI)}.`,
  ]
    .filter(Boolean)
    .join(' ');
  const tooMuch = overSpendable && (
    <Banner variant="warning" title="More than you can spend">
      {`Your station will refuse it. You can spend up to ${formatCommons(canSpend)}.`}
    </Banner>
  );

  function resetFlow() {
    setStep('recipient');
    setTyped(NOTHING_TYPED);
    setScanning(false);
    setRecipientError(null);
    setAmountError(null);
    setSentId('');
    setSentOnRepeat(false);
  }

  // --- Step transitions -----------------------------------------------------

  function confirmRecipient() {
    const addr = parseAddressQr(recipient)?.address;
    if (addr === undefined) {
      setRecipientError('That doesn’t look like a valid rrn1… address.');
      return;
    }
    if (identity?.address !== undefined && addr === identity.address) {
      setRecipientError('That’s your own address — you can’t pay yourself.');
      return;
    }
    setRecipient(addr);
    setRecipientError(null);
    setStep('amount');
  }

  function confirmAmount() {
    if ('error' in parsed) {
      setAmountError(parsed.error);
      return;
    }
    if (parsed.centi === 0) {
      setAmountError('Enter an amount greater than zero.');
      return;
    }
    if (overLimit) {
      return;
    }
    setAmountError(null);
    setStep('review');
  }

  async function submitSend() {
    if (busy) {
      return;
    }
    const addr = recipient.trim();
    const payment = paymentKey(addr, amountCenti, memo);
    // Authoritative self-send guard against the *real* wallet address (the
    // recipient step only knows the displayed identity).
    if (wallet !== null && wallet.address === addr) {
      setFailure({failure: appFailure('not-sent', 'own-address'), payment});
      return;
    }
    setAtPress(listedWaitingOut);
    setBusy(true);
    setFailure(null);
    // The wallet is already unlocked for the session (the lock screen handled
    // that), so signing and sending happen with no further prompt.
    const result = await sendDraft(
      () => sendProposal(addr, amountCenti, memo, checking),
      (was, refused) =>
        refused.ok
          ? was
          : {...was, failure: {failure: refused.failure, payment, waitingOn: refused.unanswered}},
    );
    setBusy(false);
    if (result.ok) {
      setSentId(result.id);
      setSentOnRepeat(result.repeat);
      setStep('success');
      return;
    }
    // Online-only: a payment that could not reach the station is not queued for
    // later — the user is told plainly and can retry when connected.
    setFailure({failure: result.failure, payment, waitingOn: result.unanswered});
  }

  // --- Rendering ------------------------------------------------------------

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  // Step: recipient ----------------------------------------------------------
  if (step === 'recipient') {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <ScreenHeader
          title="Send Commons"
          subtitle="Pay a neighbour. They confirm, then it settles."
        />
        {scanning ? (
          <View style={{gap: theme.spacing.md}}>
            <QRScanner
              onScan={value => {
                setScanning(false);
                // Only an address is kept: a scan may be of anything.
                if (parseAddressQr(value) === null) {
                  setRecipientError('That doesn’t look like a valid rrn1… address.');
                  return;
                }
                setRecipient(value.trim());
                setRecipientError(null);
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
              label="Pay to"
              value={recipient}
              onChangeText={t => {
                setRecipient(t);
                if (recipientError !== null) setRecipientError(null);
              }}
              error={recipientError ?? undefined}
              placeholder="rrn1…"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
            />
            <Button variant="accent" size="lg" fullWidth onPress={() => setScanning(true)}>
              Scan a QR code
            </Button>
          </View>
        )}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={recipient.trim().length === 0}
          onPress={confirmRecipient}>
          Continue
        </Button>
      </ScrollView>
    );
  }

  // Step: amount + memo ------------------------------------------------------
  if (step === 'amount') {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <ScreenHeader title={`Pay ${recipientLabel}`} onBack={() => setStep('recipient')} />
        <Card style={styles.amountPreview}>
          <Amount centi={amountCenti} size="xl" signed={false} colored={false} />
          {availableAfter !== undefined && (
            <Text variant="caption" color={theme.colors.textSecondary}>
              Available after: {formatSignedCommons(availableAfter)} Commons
            </Text>
          )}
        </Card>
        <Field
          label="Amount"
          value={amount}
          onChangeText={t => {
            setAmount(t);
            if (amountError !== null) setAmountError(null);
          }}
          error={
            overLimit
              ? `One payment can be at most ${formatCommons(MAX_PAYMENT_CENTI)}.`
              : amountError ?? undefined
          }
          hint={limits}
          placeholder="0.00"
          keyboardType="decimal-pad"
          autoCorrect={false}
        />
        {tooMuch}
        {insufficient && (
          <Banner variant="warning" title="This puts you in debt">
            That’s allowed — the Common nets to zero across the community. You’ll owe until you’re
            paid back.
          </Banner>
        )}
        <Field
          label="What’s this for?"
          value={memo}
          onChangeText={setMemo}
          placeholder="e.g. Grain — 2 sacks"
          maxLength={MEMO_MAX}
          hint="Optional"
        />
        <Button variant="primary" size="lg" fullWidth onPress={confirmAmount}>
          Review payment
        </Button>
      </ScrollView>
    );
  }

  // Step: review -------------------------------------------------------------
  if (step === 'review') {
    return (
      <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
        <ScreenHeader title="Review payment" onBack={() => setStep('amount')} />
        <View style={styles.centerX}>
          <Amount centi={-amountCenti} size="xl" />
        </View>
        <Card style={{gap: theme.spacing.md}}>
          <PaymentParty label="To" address={recipient.trim()} />
          <Row theme={theme} label="For">
            <Text variant="body" color={theme.colors.text}>
              {memo.trim().length > 0 ? memo.trim() : '—'}
            </Text>
          </Row>
        </Card>
        {availableAfter !== undefined && (
          <View style={styles.centerX}>
            {waitingOut !== undefined && waitingOut > 0 && (
              <Text variant="caption" color={theme.colors.textSecondary}>
                Waiting to go out: {formatCommons(waitingOut)}
              </Text>
            )}
            <Text variant="caption" color={theme.colors.textSecondary}>
              {waitingOut ? 'Balance after this and what’s waiting' : 'Balance after this'}:{' '}
              {formatSignedCommons(availableAfter)}
            </Text>
          </View>
        )}
        {tooMuch}
        {insufficient && (
          <Banner variant="warning" title="This puts you in debt">
            You’ll owe until you’re paid back — the Common nets to zero across the community.
          </Banner>
        )}
        {isOffline && (
          <Banner variant="warning" title="You’re offline">
            Connect to your station to send this payment.
          </Banner>
        )}
        {failure !== null && (
          <Banner
            variant={unanswered ? 'warning' : 'danger'}
            title={failureTitle(
              earlierInDoubt ? 'earlier-unknown' : failure.failure.outcome,
              'pay',
            )}>
            {earlierInDoubt ? (
              `${EARLIER_MAY_GO_THROUGH}.`
            ) : (
              <FailureNotice failure={failure.failure} action="pay" />
            )}
          </Banner>
        )}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          onPress={submitSend}>
          {checking !== undefined ? 'Check again' : 'Sign & propose'}
        </Button>
      </ScrollView>
    );
  }

  // Step: success ------------------------------------------------------------
  return (
    <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
      <View style={{alignItems: 'center', gap: theme.spacing.md, marginTop: theme.spacing.lg}}>
        <Heading level="headingLarge">Payment proposed</Heading>
        <Text variant="body" color={theme.colors.textSecondary} style={styles.centered}>
          Waiting for {recipientLabel} to confirm. Once they do, a dispute window opens before it
          settles.
        </Text>
        {sentOnRepeat && (
          <Text variant="body" color={theme.colors.textSecondary} style={styles.centered}>
            This is the same payment as your earlier try, so it was sent only once.
          </Text>
        )}
        <Card style={styles.qrCard}>
          {sentId.length > 0 && (
            <View style={styles.qrFrame}>
              <QRCode value={sentId} size={150} color="#000000" backgroundColor="#FFFFFF" />
            </View>
          )}
          <Text variant="caption" color={theme.colors.textMuted} style={styles.centered}>
            Transaction {shortId(sentId)}
          </Text>
        </Card>
        <Text variant="caption" color={theme.colors.textMuted} style={styles.centered}>
          Show this to {recipientLabel} so they can confirm in person, or wait for it to reach their
          phone.
        </Text>
      </View>
      <Button
        variant="primary"
        size="lg"
        fullWidth
        onPress={() => {
          resetFlow();
          navigation.navigate('Home');
        }}>
        Done
      </Button>
      <Button variant="ghost" size="lg" fullWidth onPress={resetFlow}>
        Send another
      </Button>
    </ScrollView>
  );
}


/** A label / value row inside a review card. */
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

/** A short, human handle for a transaction id (hex) on the success screen. */
function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`;
}

const styles = StyleSheet.create({
  scanner: {height: 280, borderRadius: 16, overflow: 'hidden'},
  amountPreview: {alignItems: 'center', gap: 8, paddingVertical: 24},
  centerX: {alignItems: 'center'},
  row: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12},
  rowValue: {flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1},
  centered: {textAlign: 'center'},
  qrCard: {alignItems: 'center', gap: 12, paddingVertical: 20},
  qrFrame: {backgroundColor: '#FFFFFF', borderRadius: 12, padding: 16},
});
