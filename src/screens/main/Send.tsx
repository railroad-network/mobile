/**
 * Send payment flow (T1.2.5).
 *
 * A four-step flow inside the Send tab: pick a recipient (paste or scan a
 * `rrn1…` address) → enter an amount + optional memo → review → unlock and
 * propose. The proposal is a real sender-signed {@link SignedSendProposal}
 * created on-device via the Rust FFI ({@link createSendProposal}); signing needs
 * the wallet secret, so — as with recovery — the wallet is re-opened here with a
 * passphrase (the OS biometric prompt fires on the keychain read). The signed
 * proposal is queued in the local outbox and shows as **Pending** in Home /
 * History. Transmitting it to the station is M1.3.
 *
 * Sign convention: the amount the user types is what they *pay*, so the proposal
 * carries a positive `amountCenti` (station convention: positive = sender pays
 * receiver), while the outbox's display transaction is a debit (negative).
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
  Identicon,
  QRScanner,
  ScreenHeader,
  Text,
} from '../../components';
import {isValidAddress} from '../../crypto/address';
import {
  formatSignedCommons,
  parseCommons,
  shortAddress,
  useBalance,
  useConnectivity,
  useIdentity,
  useSendProposal,
  type PaymentHandle,
  type WriteErrorKind,
} from '../../ledger';
import {useWalletSession} from '../../wallet/WalletSession';
import {useTheme, type Theme} from '../../theme';
import type {MainTabScreenProps} from '../../navigation/types';

/** Memo length cap (plain text). */
const MEMO_MAX = 200;

type Step = 'recipient' | 'amount' | 'review' | 'success';

interface SendFailure {
  error?: WriteErrorKind;
  text: string;
  payment: string;
  waitingOn?: PaymentHandle;
}

function paymentKey(receiver: string, amountCenti: number, memo: string): string {
  return JSON.stringify([receiver, amountCenti, memo.trim()]);
}

const FAILURE_TITLES: Partial<Record<WriteErrorKind, string>> = {
  'no-answer': 'This may have gone through',
  'earlier-no-answer': 'Your earlier payment may go through',
  refused: 'Payment refused',
  'earlier-payment': 'Your earlier payment went through',
  'other-station': 'Sent to your other station',
  busy: 'Another payment is still sending',
};

export function Send({navigation}: MainTabScreenProps<'Send'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const {data: identity} = useIdentity();
  const {data: balance} = useBalance();
  const {isOffline} = useConnectivity();
  const {wallet} = useWalletSession();
  const sendProposal = useSendProposal();

  const [step, setStep] = useState<Step>('recipient');
  const [recipient, setRecipient] = useState('');
  const [scanning, setScanning] = useState(false);
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);

  // Submit step.
  const [failure, setFailure] = useState<SendFailure | null>(null);
  const [busy, setBusy] = useState(false);

  // Result of a completed send, for the success screen.
  const [sentId, setSentId] = useState('');
  const [sentOnRepeat, setSentOnRepeat] = useState(false);

  const parsed = parseCommons(amount);
  const amountCenti = 'centi' in parsed ? parsed.centi : 0;
  const availableAfter = (balance?.centi ?? 0) - amountCenti;
  const insufficient = balance !== undefined && amountCenti > balance.centi;
  const recipientLabel = recipient.trim().length > 0 ? shortAddress(recipient.trim()) : 'this neighbour';
  const unanswered =
    failure?.waitingOn !== undefined ||
    failure?.error === 'earlier-no-answer' ||
    failure?.error === 'other-station';
  const sameAsFailed = failure?.payment === paymentKey(recipient.trim(), amountCenti, memo);
  const checking = sameAsFailed ? failure?.waitingOn : undefined;
  // An edited payment is not the one in doubt.
  const titled = unanswered && !sameAsFailed ? 'earlier-no-answer' : failure?.error;

  function resetFlow() {
    setStep('recipient');
    setRecipient('');
    setScanning(false);
    setAmount('');
    setMemo('');
    setRecipientError(null);
    setAmountError(null);
    setFailure(null);
    setSentId('');
    setSentOnRepeat(false);
  }

  // --- Step transitions -----------------------------------------------------

  function confirmRecipient() {
    const addr = recipient.trim();
    if (!isValidAddress(addr)) {
      setRecipientError('That doesn’t look like a valid rrn1… address.');
      return;
    }
    if (identity?.address !== undefined && addr === identity.address) {
      setRecipientError('That’s your own address — you can’t pay yourself.');
      return;
    }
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
      setFailure({text: 'That’s your own address — you can’t pay yourself.', payment});
      return;
    }
    setBusy(true);
    setFailure(null);
    // The wallet is already unlocked for the session (the lock screen handled
    // that), so signing and sending happen with no further prompt.
    const result = await sendProposal(addr, amountCenti, memo, checking);
    setBusy(false);
    if (result.ok) {
      setSentId(result.id);
      setSentOnRepeat(result.repeat);
      setStep('success');
      return;
    }
    // Online-only: a payment that could not reach the station is not queued for
    // later — the user is told plainly and can retry when connected.
    setFailure({
      error: result.error,
      text: failureText(result),
      payment,
      waitingOn: result.unanswered,
    });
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
                setRecipient(value.trim());
                setScanning(false);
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
          <Text variant="caption" color={theme.colors.textSecondary}>
            Available after: {formatSignedCommons(availableAfter)} Commons
          </Text>
        </Card>
        <Field
          label="Amount"
          value={amount}
          onChangeText={t => {
            setAmount(t);
            if (amountError !== null) setAmountError(null);
          }}
          error={amountError ?? undefined}
          placeholder="0.00"
          keyboardType="decimal-pad"
          autoCorrect={false}
        />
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
          <Row theme={theme} label="To">
            <Identicon seed={recipient.trim()} size={28} />
            <Text variant="mono" color={theme.colors.text}>
              {recipientLabel}
            </Text>
          </Row>
          <Row theme={theme} label="For">
            <Text variant="body" color={theme.colors.text}>
              {memo.trim().length > 0 ? memo.trim() : '—'}
            </Text>
          </Row>
        </Card>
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
            title={(titled && FAILURE_TITLES[titled]) ?? 'Payment not sent'}>
            {unanswered && !sameAsFailed
              ? 'Your earlier payment may still go through.'
              : failure.text}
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


function failureText({error, message}: {error: WriteErrorKind; message: string}): string {
  switch (error) {
    case 'unreachable':
      return 'Couldn’t reach your station. Connect to it and try again.';
    case 'no-answer':
    case 'earlier-no-answer':
    case 'earlier-payment':
    case 'other-station':
    case 'busy':
      return message;
    default:
      return `Couldn’t send: ${message}`;
  }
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
