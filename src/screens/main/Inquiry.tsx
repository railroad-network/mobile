/**
 * The inquiry thread (T1.7.4) — the signed conversation between a buyer and a
 * provider, where a price is negotiated and terms are agreed.
 *
 * It shows three things at once: the **offers on the table** as a stepped bar
 * (opening → counter → counter → …), so a member can see where the negotiation
 * stands at a glance; the **messages** as a chat, aligned by side; and, while the
 * inquiry is open, the ways to move it forward — send a message or a counter,
 * accept the offer on the table, or decline.
 *
 * Accepting closes the inquiry as `Agreed` at the current offer (T1.7.5's
 * negotiation, folded in): on a negotiable listing that is the latest counter, on
 * a non-negotiable one only the listed price. The station enforces the same rule,
 * so the button and the server cannot disagree. What accepting *leads to* — a
 * transaction proposed from the agreement — is T1.7.6; here, agreement is where
 * this screen's job ends.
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
  Field,
  Heading,
  Text,
} from '../../components';
import {
  deadlineLabel,
  formatCommons,
  inquiryMemo,
  parseOfferCommons,
  ungroupAmount,
  relativeTime,
  useActivity,
  usePassed,
  useSettleAgreement,
  type PaymentHandle,
  useDraft,
} from '../../ledger';
import {
  bandVariant,
  cadenceLabel,
  perPeriodLabel,
  useCloseInquiry,
  useCreateContract,
  useInquiryThread,
  useListingDetail,
  useMyContracts,
  useReputationBand,
  useSendInquiryMessage,
  type ContractTermsInput,
  type Frequency,
  type InquiryCloseOutcome,
  type ListingWriteResult,
} from '../../marketplace';
import {useMarkInquirySeen} from '../../marketplace/useInquiryNews';
import type {StationFrequency, StationInquiryThread} from '../../network/StationClient';
import {FailureNotice} from '../../components/FailureNotice';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import {MESSAGE_TOO_LONG} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {trimmedFitsBytes, MAX_INQUIRY_MESSAGE_BYTES} from '../../text/stationLimits';
import {useTheme, type Theme} from '../../theme';
import {useWalletSession} from '../../wallet/WalletSession';
import type {MainStackScreenProps} from '../../navigation/types';
import {inquiryCopy as copy} from './inquiryCopy';
import {PaymentParty} from './PaymentParty';

/** The navigation object for this screen, threaded down to the settle actions. */
type InquiryNav = MainStackScreenProps<'Inquiry'>['navigation'];

export function Inquiry({navigation, route}: MainStackScreenProps<'Inquiry'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {inquiryId} = route.params;
  const {data, isLoading, isError, error} = useInquiryThread(inquiryId);
  useMarkInquirySeen(data);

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
      <View style={styles.header}>
        <BackLink onPress={() => navigation.goBack()} />
        {data !== undefined && <ThreadHeader theme={theme} thread={data} />}
      </View>

      {isLoading && (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            Reading this conversation from the station…
          </Text>
        </Card>
      )}

      {isError && (
        <LoadErrorCard
          error={error}
          recordNoun="inquiry"
          missing={{
            title: 'This inquiry isn’t yours to see',
            detail: 'It may have been removed, or it belongs to two other members. Go back to your inquiries.',
          }}
          offline="The conversation is served by your station from the shared record, so it needs a connection. Go back and try again."
        />
      )}

      {data !== undefined && (
        <ThreadBody theme={theme} thread={data} navigation={navigation} />
      )}
    </ScrollView>
  );
}

/** The listing title and a one-line context, under the back link. */
function ThreadHeader({theme, thread}: {theme: Theme; thread: StationInquiryThread}) {
  return (
    <View style={{gap: theme.spacing.xs}}>
      <Heading level="headingLarge">{thread.listing_title}</Heading>
      <Text variant="caption" color={theme.colors.textSecondary}>
        Listed at {formatCommons(thread.listed_amount_centi)}
        {thread.negotiable ? ' · open to offers' : ' · fixed price'}
      </Text>
    </View>
  );
}

function ThreadBody({
  theme,
  thread,
  navigation,
}: {
  theme: Theme;
  thread: StationInquiryThread;
  navigation: InquiryNav;
}) {
  const {wallet} = useWalletSession();
  const mineRole: Party | null =
    wallet === null
      ? null
      : wallet.address === thread.buyer
        ? 'buyer'
        : wallet.address === thread.provider
          ? 'provider'
          : null;
  const entries = threadEntries(thread);
  const offers = offerSteps(thread);
  const open = thread.state === 'open';
  const agreedByBuyer =
    thread.state === 'closed' && thread.outcome === 'agreed' && mineRole === 'buyer';

  return (
    <>
      {thread.state !== 'open' && <OutcomeBanner thread={thread} mineRole={mineRole} />}

      {mineRole === 'provider' && thread.sign_up_by !== undefined && (
        <SellerYes theme={theme} inquiryId={thread.inquiry_id} signUpBy={thread.sign_up_by} />
      )}

      {/* An agreed inquiry is the buyer's to act on. A recurring service becomes a
          standing contract the buyer signs (T1.7.7); a one-off becomes a single
          payment the buyer sends (T1.7.6). */}
      {agreedByBuyer &&
        (thread.listing_recurring !== undefined ? (
          <RecurringSettleAction theme={theme} thread={thread} navigation={navigation} />
        ) : (
          <SettleAction theme={theme} thread={thread} />
        ))}

      {open && mineRole === 'buyer' && <LowerPrice theme={theme} thread={thread} />}

      {offers.length > 0 && <OfferBar theme={theme} steps={offers} />}

      <View style={{gap: theme.spacing.sm}}>
        {entries.map(entry => (
          <MessageBubble
            key={entry.key}
            theme={theme}
            entry={entry}
            mine={mineRole !== null && entry.who === mineRole}
          />
        ))}
      </View>

      {open && mineRole !== null && (
        <Composer theme={theme} thread={thread} mineRole={mineRole} />
      )}
    </>
  );
}

/** ADR-0010, "a provider's yes to a recurring service has an end". */
function SellerYes({
  theme,
  inquiryId,
  signUpBy,
}: {
  theme: Theme;
  inquiryId: string;
  signUpBy: number;
}) {
  const close = useCloseInquiry();
  const lapsed = usePassed(signUpBy);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>();

  const takeBack = async () => {
    setBusy(true);
    setFailure(undefined);
    const result = await close({
      inquiryId,
      outcome: {kind: 'declined_by_seller'},
      takingBack: true,
    });
    setBusy(false);
    if (!result.ok) {
      setFailure(result.failure);
    }
  };

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="body" color={theme.colors.text}>
        {lapsed ? copy.lapsedSeller : copy.buyerSignsBy(deadlineLabel(signUpBy))}
      </Text>
      {confirming ? (
        <>
          <Text variant="caption" color={theme.colors.textSecondary}>
            {copy.takeBackWarning}
          </Text>
          <Button fullWidth variant="danger" onPress={takeBack} loading={busy} disabled={busy}>
            {copy.takeBackConfirm}
          </Button>
          <Button fullWidth variant="secondary" onPress={() => setConfirming(false)} disabled={busy}>
            {copy.keepYes}
          </Button>
        </>
      ) : (
        <Button fullWidth variant="secondary" onPress={() => setConfirming(true)}>
          {copy.takeBack}
        </Button>
      )}
      {failure !== undefined && (
        <FailureNotice failure={failure} action="take-back" color={theme.colors.danger} />
      )}
    </Card>
  );
}

/** A thread keeps the price it was opened at (ADR-0010, clarification of 2027-01-01). */
function LowerPrice({theme, thread}: {theme: Theme; thread: StationInquiryThread}) {
  // Withdrawing can't be undone, so the advice to do it keeps up with the thread.
  const {data, isError} = useListingDetail(thread.listing_id, {refetchInterval: 5000});
  if (isError || data === undefined || data.state !== 'active') {
    return null;
  }
  const price = data.amount_centi;
  if (price >= thread.listed_amount_centi || price >= currentOfferCenti(thread)) {
    return null;
  }
  const next = data.viewer_eligible?.eligible === false ? copy.cannotAskAgain : copy.askAgain;
  return (
    <Card>
      <Text variant="body" color={theme.colors.text}>
        {`${copy.nowSays(formatCommons(price))} ${next}`}
      </Text>
    </Card>
  );
}

/** The provider's minimum is not asked again at the yes, so show where the buyer stands. */
function BuyerStanding({theme, buyer}: {theme: Theme; buyer: string}) {
  const {data, isError, errorUpdateCount} = useReputationBand(buyer);
  // Asking again clears the error of a read that never had an answer.
  if (isError || (data === undefined && errorUpdateCount > 0)) {
    return (
      <Text variant="caption" color={theme.colors.textSecondary}>
        {copy.buyerStandingUnknown}
      </Text>
    );
  }
  if (data === undefined) {
    return null;
  }
  return (
    <View style={styles.standingRow}>
      <Text variant="caption" color={theme.colors.textSecondary}>
        {copy.buyerStanding}
      </Text>
      <Badge variant={bandVariant(data.band)} size="sm">
        {data.band}
      </Badge>
    </View>
  );
}

/**
 * The buyer's one-tap payment for an agreed inquiry (T1.7.6). The provider
 * granted the price by agreeing; this commits the payment — a proposal linked to
 * the listing, which the provider then confirms through the standard M0.5 flow.
 *
 * The action follows the agreed price's sign. Above zero, the buyer sends a
 * payment. Below zero (a Commons subsidy), the same negative proposal is a
 * *request* that the provider pays, committed by the provider's confirmation
 * (ADR-0018) — so the button says Request, not Send. At zero there is nothing
 * to pay and no button.
 *
 * Offered exactly once. It guards against a double payment by looking for the
 * inquiry's own memo (`Inquiry <id>`) in the ledger before showing the button —
 * so a second tap, or a re-render from the thread's 5s poll, can't send a second
 * proposal, and the guard survives an app restart (it reads real ledger state,
 * not a local flag). A cancelled/expired payment lets the button return to retry.
 */
function SettleAction({theme, thread}: {theme: Theme; thread: StationInquiryThread}) {
  const settle = useSettleAgreement();
  const {data: activity} = useActivity();
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>();
  const [waitingOn, setWaitingOn] = useState<PaymentHandle>();
  const [sentId, setSentId] = useState<string>();

  const memo = inquiryMemo(thread.inquiry_id, thread.listing_title);
  const paid = (activity ?? []).find(tx => tx.memo === memo && tx.state !== 'cancelled');
  // The activity refresh can fail after a send that worked.
  const sent =
    sentId !== undefined &&
    !(activity ?? []).some(tx => tx.id === sentId && tx.state === 'cancelled');
  const priceCenti = thread.final_price_centi ?? thread.listed_amount_centi;
  const isRequest = priceCenti < 0;
  // The amount the provider pays on a subsidy, negated inside the branch that
  // knows the price is below zero.
  const requestedCenti = -priceCenti;

  const onSend = async () => {
    setSending(true);
    setFailure(undefined);
    const result = await settle({
      inquiryId: thread.inquiry_id,
      listingTitle: thread.listing_title,
      providerAddress: thread.provider,
      amountCenti: priceCenti,
      listingIdHex: thread.listing_id,
      checking: waitingOn,
    });
    setSending(false);
    if (result.ok) {
      setWaitingOn(undefined);
      setSentId(result.id);
      return;
    }
    setWaitingOn(result.unanswered);
    setFailure(result.failure);
  };

  if (paid !== undefined || sent) {
    return (
      <Card style={{gap: theme.spacing.xs}}>
        <Text variant="label" color={theme.colors.text}>
          {isRequest ? 'Request sent' : 'Payment sent'}
        </Text>
        <Text variant="caption" color={theme.colors.textSecondary}>
          {isRequest
            ? paid?.state === 'settled'
              ? `The provider paid ${formatCommons(requestedCenti)} — it’s in your history.`
              : `You requested ${formatCommons(requestedCenti)}, pending the provider’s confirmation.`
            : paid?.state === 'settled'
              ? `You paid ${formatCommons(priceCenti)} — it’s in your history.`
              : `${formatCommons(priceCenti)} is on its way, pending the provider’s confirmation.`}
        </Text>
      </Card>
    );
  }

  if (priceCenti === 0) {
    return (
      <Card>
        <Text variant="caption" color={theme.colors.textSecondary}>
          Agreed at no charge — nothing to pay.
        </Text>
      </Card>
    );
  }

  return (
    <View style={{gap: theme.spacing.sm}}>
      <Card>
        <PaymentParty label={isRequest ? 'Request from' : 'Pay to'} address={thread.provider} />
      </Card>
      <Button fullWidth onPress={onSend} loading={sending} disabled={sending}>
        {waitingOn !== undefined
          ? 'Check again'
          : isRequest
            ? `Request ${formatCommons(requestedCenti)} from the provider`
            : `Send ${formatCommons(priceCenti)} payment`}
      </Button>
      {failure !== undefined && (
        <FailureNotice failure={failure} action="pay" color={theme.colors.danger} />
      )}
    </View>
  );
}

/**
 * The buyer's setup of a recurring contract for an agreed inquiry (T1.7.7). Where
 * a one-off agreement settles with a single payment, a recurring service becomes
 * a standing contract: the provider granted the terms by agreeing, and this is the
 * buyer's one signature that pre-authorizes every period's charge.
 *
 * Offered once. If a contract already cites this inquiry — found in the member's
 * own contracts, so the guard reads real state and survives a restart — it links
 * to that contract instead; a second setup would be refused by the station anyway.
 */
function RecurringSettleAction({
  theme,
  thread,
  navigation,
}: {
  theme: Theme;
  thread: StationInquiryThread;
  navigation: InquiryNav;
}) {
  const rec = thread.listing_recurring;
  const create = useCreateContract();
  const {data: contracts} = useMyContracts();
  const lapsed = usePassed(thread.sign_up_by);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>();

  if (rec === undefined) {
    return null;
  }
  const existing = (contracts ?? []).find(c => c.inquiry_id === thread.inquiry_id);
  const perPeriodCenti = thread.final_price_centi ?? thread.listed_amount_centi;

  const onSetUp = async () => {
    setBusy(true);
    setFailure(undefined);
    const terms: ContractTermsInput = {
      frequency: frequencyFromStation(rec.frequency, rec.period_secs),
      durationPeriods: rec.duration_periods,
      commonsPerPeriodCenti: perPeriodCenti,
      performanceMetrics: {},
      noticePeriodDays: rec.notice_period_days,
      earlyTerminationPenaltyCenti: rec.early_termination_penalty_centi,
    };
    const result = await create({
      inquiryId: thread.inquiry_id,
      listingId: thread.listing_id,
      providerAddress: thread.provider,
      terms,
    });
    setBusy(false);
    if (result.ok) {
      navigation.replace('Contract', {contractId: result.contractId});
    } else {
      setFailure(result.failure);
    }
  };

  if (existing === undefined && perPeriodCenti <= 0) {
    // The station refuses a recurring charge at or below zero, so offering the
    // setup would only lead to a refusal.
    return (
      <Card>
        <Text variant="caption" color={theme.colors.textSecondary}>
          This agreement can’t become a recurring contract: a recurring charge must be above zero.
        </Text>
      </Card>
    );
  }

  if (existing !== undefined) {
    return (
      <Card style={{gap: theme.spacing.xs}}>
        <Text variant="label" color={theme.colors.text}>
          Recurring contract active
        </Text>
        <Text variant="caption" color={theme.colors.textSecondary}>
          You’ve set up a standing {cadenceLabel(rec.frequency, rec.period_secs).toLowerCase()}{' '}
          contract for this service.
        </Text>
        <Button
          fullWidth
          variant="secondary"
          onPress={() => navigation.navigate('Contract', {contractId: existing.contract_id})}>
          View contract
        </Button>
      </Card>
    );
  }

  if (lapsed) {
    return (
      <Card style={{gap: theme.spacing.sm}}>
        <Text variant="body" color={theme.colors.text}>
          {copy.lapsedBuyer}
        </Text>
        {failure !== undefined && (
          <FailureNotice failure={failure} action="create-contract" color={theme.colors.danger} />
        )}
      </Card>
    );
  }

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        Set up a recurring contract
      </Text>
      {thread.sign_up_by !== undefined && (
        <Text variant="body" color={theme.colors.text}>
          {copy.signUpBy(deadlineLabel(thread.sign_up_by))}
        </Text>
      )}
      <Text variant="caption" color={theme.colors.textSecondary}>
        {`This is a recurring service. You’ll be charged ${formatCommons(perPeriodCenti)} ${perPeriodLabel(
          rec.frequency,
        )} for ${rec.duration_periods} ${rec.duration_periods === 1 ? 'period' : 'periods'} (${cadenceLabel(
          rec.frequency,
          rec.period_secs,
        ).toLowerCase()}). ${
          rec.notice_period_days > 0
            ? `You can end it early with ${rec.notice_period_days} ${
                rec.notice_period_days === 1 ? 'day' : 'days'
              }’ notice.`
            : 'You can end it any time.'
        }${
          rec.early_termination_penalty_centi > 0
            ? ` ${copy.earlyExitFee(formatCommons(rec.early_termination_penalty_centi))}`
            : ''
        }`}
      </Text>
      <PaymentParty label="Charges are paid to" address={thread.provider} />
      <Button fullWidth onPress={onSetUp} loading={busy} disabled={busy}>
        Set up recurring contract
      </Button>
      {failure !== undefined && (
        <FailureNotice failure={failure} action="create-contract" color={theme.colors.danger} />
      )}
    </Card>
  );
}

/** Turns the station's frequency tag + period seconds into a {@link Frequency}. */
function frequencyFromStation(frequency: StationFrequency, periodSecs: number): Frequency {
  return frequency === 'custom' ? {unit: 'custom', secs: periodSecs} : {unit: frequency};
}

// --- offer bar --------------------------------------------------------------

interface OfferStep {
  who: Party;
  centi: number;
}

/** The offer history: the opening offer, then each message's counter, in order. */
function offerSteps(thread: StationInquiryThread): OfferStep[] {
  const steps: OfferStep[] = [];
  if (thread.initial_offer_centi !== undefined) {
    steps.push({who: 'buyer', centi: thread.initial_offer_centi});
  }
  for (const m of thread.messages) {
    if (m.counter_offer_centi !== undefined) {
      steps.push({who: m.sender === thread.buyer ? 'buyer' : 'provider', centi: m.counter_offer_centi});
    }
  }
  return steps;
}

/** The stepped bar: where the negotiation stands, last offer highlighted. */
function OfferBar({theme, steps}: {theme: Theme; steps: OfferStep[]}) {
  return (
    <View style={{gap: theme.spacing.xs}}>
      <Text variant="label" color={theme.colors.textSecondary}>
        Offers
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <View style={styles.offerRow}>
          {steps.map((step, i) => {
            const last = i === steps.length - 1;
            return (
              <View key={i} style={styles.offerStep}>
                {i > 0 && (
                  <Text variant="caption" color={theme.colors.textMuted}>
                    →
                  </Text>
                )}
                <View
                  style={[
                    styles.offerChip,
                    {
                      backgroundColor: last ? theme.colors.accentTint : theme.colors.surfaceSunken,
                      borderColor: last ? theme.colors.accent : theme.colors.border,
                    },
                  ]}>
                  <Text variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
                    {step.who === 'buyer' ? 'Buyer' : 'Provider'}
                  </Text>
                  <Amount centi={step.centi} signed={step.centi < 0} colored={false} size="sm" />
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

// --- messages ---------------------------------------------------------------

type Party = 'buyer' | 'provider';

interface ThreadEntry {
  key: string;
  who: Party;
  body: string;
  offerCenti?: number;
  at: number;
}

/** The opening plus every message, in one list for the chat to render. */
function threadEntries(thread: StationInquiryThread): ThreadEntry[] {
  const entries: ThreadEntry[] = [
    {
      key: 'opening',
      who: 'buyer',
      body: thread.initial_message,
      offerCenti: thread.initial_offer_centi,
      at: thread.opened_at,
    },
  ];
  thread.messages.forEach((m, i) => {
    entries.push({
      key: `m${i}`,
      who: m.sender === thread.buyer ? 'buyer' : 'provider',
      body: m.body,
      offerCenti: m.counter_offer_centi,
      at: m.sent_at,
    });
  });
  return entries;
}

/** One chat bubble, aligned right for the viewer's own messages. */
function MessageBubble({theme, entry, mine}: {theme: Theme; entry: ThreadEntry; mine: boolean}) {
  const hasBody = entry.body.trim().length > 0;
  return (
    <View style={[styles.bubbleWrap, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: mine ? theme.colors.accentTint : theme.colors.surfaceRaised,
            borderColor: mine ? theme.colors.accent : theme.colors.border,
          },
        ]}>
        {entry.offerCenti !== undefined && (
          <View style={styles.bubbleOffer}>
            <Text variant="caption" color={theme.colors.textMuted}>
              Offer
            </Text>
            <Amount centi={entry.offerCenti} signed={entry.offerCenti < 0} colored={false} size="sm" />
          </View>
        )}
        {hasBody ? (
          <Text variant="body" color={theme.colors.text}>
            {entry.body}
          </Text>
        ) : (
          entry.offerCenti === undefined && (
            <Text variant="body" color={theme.colors.textMuted}>
              Started the conversation.
            </Text>
          )
        )}
      </View>
      <Text variant="caption" color={theme.colors.textMuted}>
        {entry.who === 'buyer' ? 'Buyer' : 'Provider'} · {relativeTime(entry.at)}
      </Text>
    </View>
  );
}

// --- composer + actions -----------------------------------------------------

const NOTHING_TYPED = {body: '', offerText: ''};

function Composer({
  theme,
  thread,
  mineRole,
}: {
  theme: Theme;
  thread: StationInquiryThread;
  mineRole: Party;
}) {
  const send = useSendInquiryMessage();
  const close = useCloseInquiry();
  const [typed, setTyped, sendDraft] = useDraft(`inquiry ${thread.inquiry_id}`, NOTHING_TYPED);
  const {body} = typed;
  // An offer kept from before the price was fixed is neither shown nor sent.
  const offerText = thread.negotiable ? typed.offerText : '';
  const setBody = (next: string) => setTyped(was => ({...was, body: next}));
  const setOfferText = (next: string) => setTyped(was => ({...was, offerText: next}));
  const [busy, setBusy] = useState(false);
  const [sentOnRepeat, setSentOnRepeat] = useState(false);
  const [failed, setFailed] = useState<
    {failure: Failure; action: 'message' | 'accept' | 'decline'} | undefined
  >();

  // A negative offer only on a listing priced below zero (a subsidy) — the
  // station's sign rule for offers.
  const subsidy = thread.listed_amount_centi < 0;
  const offerParsed = parseOfferCommons(offerText, {allowNegative: subsidy});
  const offerError = 'error' in offerParsed ? offerParsed.error : undefined;
  const offerInvalid = offerError !== undefined;
  const offerCenti = 'error' in offerParsed ? null : offerParsed.centi;
  const bodyFits = trimmedFitsBytes(body, MAX_INQUIRY_MESSAGE_BYTES);
  // The station refuses a message with neither words nor an offer.
  const canSend =
    !busy && !offerInvalid && bodyFits && (body.trim().length > 0 || offerCenti !== null);

  // Only the provider grants an inquiry, and only the buyer's standing offer:
  // accepting is offered to the provider exactly when the buyer's offer is the
  // one on the table. If the provider has countered, they wait for the buyer to
  // take it (re-offer) — matching the station, which refuses anything else.
  const offerBy = currentOfferBy(thread);
  const buyersOfferOnTable = offerBy === 'buyer';
  // The buyer's standing offer, which is what the provider grants.
  const acceptCenti = currentOfferCenti(thread);
  // A below-zero offer on a listing that isn't a subsidy can't be agreed: the
  // station refuses it, and accepting would bind the provider to pay.
  const signAllowed = acceptCenti >= 0 || subsidy;
  const providerTurn = mineRole === 'provider' && buyersOfferOnTable;
  const canAccept = providerTurn && signAllowed;
  const waitingHint = composerHint(mineRole, buyersOfferOnTable);

  const run = async (
    action: 'message' | 'accept' | 'decline',
    write: () => Promise<ListingWriteResult>,
  ) => {
    setBusy(true);
    setFailed(undefined);
    setSentOnRepeat(false);
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setFailed({failure: result.failure, action});
    }
  };

  const onSend = () =>
    run('message', async () => {
      const result = await sendDraft(() =>
        send({inquiryId: thread.inquiry_id, body: body.trim(), counterOfferCenti: offerCenti}),
      );
      if (result.ok) {
        setTyped(NOTHING_TYPED);
        setSentOnRepeat(result.repeat === true);
      }
      return result;
    });

  const onAccept = () =>
    run('accept', () =>
      close({
        inquiryId: thread.inquiry_id,
        outcome: {kind: 'agreed', finalPriceCenti: acceptCenti},
      }),
    );

  const onDecline = () => {
    const outcome: InquiryCloseOutcome =
      mineRole === 'buyer' ? {kind: 'declined_by_buyer'} : {kind: 'declined_by_seller'};
    return run('decline', () => close({inquiryId: thread.inquiry_id, outcome}));
  };

  return (
    <View style={{gap: theme.spacing.sm}}>
      <Field
        label="Message"
        placeholder="Write a reply…"
        value={body}
        onChangeText={setBody}
        multiline
        editable={!busy}
        error={bodyFits ? undefined : MESSAGE_TOO_LONG}
      />
      <Field
        label="Counter-offer (optional)"
        placeholder={`e.g. ${ungroupAmount(formatCommons(thread.listed_amount_centi))}`}
        value={offerText}
        onChangeText={setOfferText}
        keyboardType="numbers-and-punctuation"
        editable={!busy && thread.negotiable}
        hint={
          thread.negotiable
            ? 'In Commons — leave blank to just send a message'
            : 'This listing’s price is fixed, so offers aren’t invited'
        }
        error={offerError}
      />

      <Button fullWidth onPress={onSend} disabled={!canSend} loading={busy}>
        Send
      </Button>

      {canAccept && <BuyerStanding theme={theme} buyer={thread.buyer} />}

      {/* Ending the conversation. Only the provider accepts, and only the
          buyer's standing offer; either party can step away — the provider
          declines, the buyer withdraws their own inquiry. */}
      {canAccept ? (
        <View style={styles.actionsRow}>
          <Button
            variant="secondary"
            onPress={onAccept}
            disabled={busy}
            style={styles.actionButton}>
            {`Accept ${formatCommons(acceptCenti)}`}
          </Button>
          <Button
            variant="danger"
            onPress={onDecline}
            disabled={busy}
            style={styles.actionButton}>
            Decline
          </Button>
        </View>
      ) : (
        <Button
          fullWidth
          variant={mineRole === 'provider' ? 'danger' : 'secondary'}
          onPress={onDecline}
          disabled={busy}>
          {mineRole === 'provider' ? 'Decline' : 'Withdraw'}
        </Button>
      )}

      {providerTurn && !signAllowed && (
        <Text variant="caption" color={theme.colors.danger}>
          This offer is below zero on a listing that isn’t a subsidy — it can’t be accepted.
        </Text>
      )}

      {waitingHint !== undefined && (
        <Text variant="caption" color={theme.colors.textMuted}>
          {waitingHint}
        </Text>
      )}

      {failed !== undefined && (
        <FailureNotice
          failure={failed.failure}
          action={failed.action}
          color={theme.colors.danger}
        />
      )}
      {sentOnRepeat && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          This is the same message as your earlier try, so it was sent only once.
        </Text>
      )}
    </View>
  );
}

/** The offer currently on the table: the last counter, the opening offer, or the
 * listed price if no one has named a number. */
function currentOfferCenti(thread: StationInquiryThread): number {
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const c = thread.messages[i].counter_offer_centi;
    if (c !== undefined) {
      return c;
    }
  }
  return thread.initial_offer_centi ?? thread.listed_amount_centi;
}

/** Who made the offer on the table: the last counter's sender, else the buyer —
 * who, by inquiring, is asking at their opening offer or the listed price. The
 * provider may grant only a buyer's offer, so this decides whose turn it is. */
function currentOfferBy(thread: StationInquiryThread): Party {
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    if (thread.messages[i].counter_offer_centi !== undefined) {
      return thread.messages[i].sender === thread.buyer ? 'buyer' : 'provider';
    }
  }
  return 'buyer';
}

/** The line under the composer naming whose move it is — shown only in the
 * waiting states, where the member has no accept to reach for. The provider,
 * when the buyer's offer stands, has the Accept button instead of a hint. */
function composerHint(mineRole: Party, buyersOfferOnTable: boolean): string | undefined {
  if (mineRole === 'provider') {
    return buyersOfferOnTable ? undefined : 'Waiting for the buyer to take your counter or reply.';
  }
  return buyersOfferOnTable
    ? 'The provider will accept or decline your inquiry.'
    : 'The provider countered. Send a matching offer to agree, or withdraw.';
}

// --- outcome + error --------------------------------------------------------

/** Why a closed inquiry is closed, at the top of the thread. */
function OutcomeBanner({
  thread,
  mineRole,
}: {
  thread: StationInquiryThread;
  mineRole: Party | null;
}) {
  if (thread.state === 'expired_pending') {
    return (
      <Banner variant="warning" title="This inquiry has gone quiet">
        There’s been no activity for a while, so the station will close it. Open a
        fresh inquiry from the listing if you still want to talk.
      </Banner>
    );
  }
  if (thread.yes_taken_back_at !== undefined) {
    return (
      <Banner variant="info" title={mineRole === 'provider' ? copy.takenBackByYou : copy.takenBack}>
        {copy.nothingCharged}
      </Banner>
    );
  }
  switch (thread.outcome) {
    case 'agreed':
      return (
        <Banner variant="success" title="You agreed on a price">
          Both sides agreed at{' '}
          {thread.final_price_centi !== undefined ? formatCommons(thread.final_price_centi) : 'the offer'}.
        </Banner>
      );
    case 'declined_by_buyer':
      return (
        <Banner variant="info" title="Inquiry declined">
          The buyer decided not to go ahead. Nothing was charged.
        </Banner>
      );
    case 'declined_by_seller':
      return (
        <Banner variant="info" title="Inquiry declined">
          The provider decided not to go ahead. Nothing was charged.
        </Banner>
      );
    default:
      return (
        <Banner variant="info" title="Inquiry closed">
          This conversation is closed.
        </Banner>
      );
  }
}

const styles = StyleSheet.create({
  header: {gap: 4},
  offerRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  offerStep: {flexDirection: 'row', alignItems: 'center', gap: 8},
  offerChip: {
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'flex-start',
  },
  bubbleWrap: {gap: 4, maxWidth: '100%'},
  bubbleMine: {alignItems: 'flex-end'},
  bubbleTheirs: {alignItems: 'flex-start'},
  bubble: {
    maxWidth: '86%',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  bubbleOffer: {flexDirection: 'row', alignItems: 'center', gap: 8},
  actionsRow: {flexDirection: 'row', gap: 10},
  standingRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  actionButton: {flex: 1},
});
