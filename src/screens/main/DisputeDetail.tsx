/**
 * One dispute in full, pushed from {@link TransactionDetail} when a
 * confirmed transaction has been contested. It shows each side's words, the
 * jury and, once a party has asked it, the community's vote, and it is where
 * the member acts, gated by their role in *this* dispute:
 *
 * - **The counterparty (the party who did not raise it) →** file one response
 *   rebutting the grievance. One response per party is final, so the station
 *   rejects a second; the screen treats a successful one as done.
 * - **A called juror who has not ruled →** cast one verdict. A verdict is
 *   final, so it is selected first and cast on a second, deliberate tap.
 * - **A party, after a ruling or where no jury can form →** ask the community.
 * - **A voter, while the community votes →** cast one ballot.
 * - **Anyone else the station shows it to →** read-only.
 *
 * The words shown are those of the signed statements, once checked against the
 * signed payment (ADR-0044 §3). No juror but the member is ever named.
 */
import {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  Badge,
  Banner,
  Button,
  Card,
  Countdown,
  Field,
  ScreenHeader,
  Text,
  type BannerVariant,
} from '../../components';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import type {UseQueryResult} from '@tanstack/react-query';

import {
  formatCommons,
  relativeTime,
  shortAddress,
  useCastEscalationBallot,
  useCastVerdict,
  useDispute,
  useIdentity,
  useOpenEscalation,
  useRespondToDispute,
  useVerifiedProposal,
} from '../../ledger';
import {
  openDisputeStatements,
  type CheckedStatement,
  type VerifiedProposal,
} from '../../wallet/verifiedRecord';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';
import {FailureNotice} from '../../components/FailureNotice';
import {DISPUTE_TEXT_TOO_LONG, failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {quoteMemberText} from '../../text/memberText';
import {trimmedFitsBytes, MAX_DISPUTE_TEXT_BYTES} from '../../text/stationLimits';
import {useTheme, type Theme} from '../../theme';
import type {
  DisputeDetail as DisputeDetailData,
  PanelSeatView,
  StationDisputeResolution,
} from '../../network/StationClient';
import type {MainStackScreenProps} from '../../navigation/types';
import {
  CHOICE,
  DID_NOT_RULE,
  disputeCopy as copy,
  RESOLUTION_BADGE,
  SEAT_BADGE,
  TERMINAL_NOTE,
  type Ruling,
} from './disputeCopy';

export function DisputeDetail({route, navigation}: MainStackScreenProps<'DisputeDetail'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {txId} = route.params;
  const {data, error, isLoading, isError, refetch} = useDispute(txId);
  const identity = useIdentity();
  const ownAddress = identity.data?.address;

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  return (
    <ScrollView style={{backgroundColor: theme.colors.bg}} contentContainerStyle={contentPad}>
      <ScreenHeader title={copy.screenTitle} onBack={() => navigation.goBack()} />

      {isLoading && data === undefined && (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            {copy.reading}
          </Text>
        </Card>
      )}

      {isError && data === undefined && !isLoading && (
        <LoadErrorCard
          error={error}
          recordNoun="dispute"
          missing={copy.noDispute}
          offline={copy.offline}
        />
      )}

      {data !== undefined && (
        <DisputeBody
          theme={theme}
          dispute={data}
          ownAddress={ownAddress}
          onActed={() => refetch()}
        />
      )}
    </ScrollView>
  );
}

function DisputeBody({
  theme,
  dispute,
  ownAddress,
  onActed,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  ownAddress: string | undefined;
  onActed: () => void;
}) {
  const isParty = ownAddress === dispute.sender || ownAddress === dispute.receiver;
  const isRaiser = ownAddress !== undefined && ownAddress === dispute.raiser;
  const isCounterparty = isParty && !isRaiser;
  const hasResponded =
    ownAddress !== undefined && dispute.responses.some(r => r.responder === ownAddress);
  const seat = dispute.panel.find(p => p.juror === ownAddress);
  const terminal = isTerminal(dispute.resolution);
  // A called juror keeps the seat, but the station takes no ruling after the
  // jury's limit (ADR-0043 §5), even while an appeal runs past it.
  const pastLimit = usePassed(dispute.window_ends_at);
  const mayRule = seat?.verdict === 'awaiting' && !terminal && !pastLimit;
  const verified = useVerifiedProposal(dispute.tx_id);

  const res = RESOLUTION_BADGE[dispute.resolution];

  // A party may appeal a ruling in its appeal window, or ask the community at
  // once when fewer members than a majority needs can be called. Once it has
  // been asked, its vote takes over from the jury-phase actions.
  const tooFewToCall =
    dispute.resolution === 'pending' && dispute.eligible_pool_size < majority(dispute);
  const canAppeal =
    isParty && dispute.escalation === undefined && dispute.resolution === 'awaiting_appeal';
  const canEscalate = isParty && dispute.escalation === undefined && tooFewToCall;

  return (
    <>
      <View style={{gap: theme.spacing.sm}}>
        <View style={styles.badges}>
          <Badge variant={res.variant} size="sm">
            {res.label}
          </Badge>
          {dispute.escalation !== undefined && (
            <Badge variant="warning" size="sm">
              {copy.communityVote}
            </Badge>
          )}
        </View>
        <Text variant="headingMedium" color={theme.colors.text}>
          {shortAddress(dispute.sender)} → {shortAddress(dispute.receiver)}
        </Text>
        <Text variant="caption" color={theme.colors.textMuted}>
          {copy.raisedBy(
            isRaiser ? copy.yourself : shortAddress(dispute.raiser),
            relativeTime(dispute.opened_at),
          )}
        </Text>
      </View>

      <Statements theme={theme} dispute={dispute} verified={verified} ownAddress={ownAddress} />

      <Jury theme={theme} dispute={dispute} seat={seat} mayRule={mayRule} />

      {/* The reply dates the jury's limit only. An appeal can run past it, and
          a vote shows its own. */}
      {dispute.resolution === 'pending' && dispute.escalation === undefined && (
        <Card style={styles.metaRow}>
          <Text variant="body" color={theme.colors.textSecondary}>
            {copy.timeForRuling}
          </Text>
          <Countdown
            until={dispute.window_ends_at}
            color={theme.colors.text}
            expiredLabel={copy.closing}
          />
        </Card>
      )}

      {dispute.escalation !== undefined ? (
        <EscalationSection
          theme={theme}
          dispute={dispute}
          verified={verified}
          isParty={isParty}
          onActed={onActed}
        />
      ) : (
        <DisputeAction
          theme={theme}
          dispute={dispute}
          verified={verified}
          isCounterparty={isCounterparty}
          hasResponded={hasResponded}
          canRule={mayRule}
          hasRuled={seat !== undefined && seat.verdict !== 'awaiting'}
          canAppeal={canAppeal}
          canEscalate={canEscalate}
          terminal={terminal}
          onActed={onActed}
        />
      )}
    </>
  );
}

/**
 * Whether the unix second `instant` is over, rendering again when it becomes so.
 * A poll whose reply has not changed renders nothing.
 */
function usePassed(instant: number): boolean {
  const [, setRang] = useState(0);
  useEffect(() => {
    const wait = (instant + 1) * 1000 - Date.now();
    if (wait <= 0) {
      return;
    }
    const timer = setTimeout(() => setRang(instant), wait);
    return () => clearTimeout(timer);
  }, [instant]);
  return Date.now() / 1000 > instant;
}

/**
 * The grievance and the responses, each from its signed statement. There is one
 * entry for each the station lists, so one it sends unsigned is said to be
 * unchecked and not left out.
 */
function Statements({
  theme,
  dispute,
  verified,
  ownAddress,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  verified: UseQueryResult<VerifiedProposal>;
  ownAddress: string | undefined;
}) {
  const v = verified.data;
  if (v === undefined && !verified.isError) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.checkingWords}
        </Text>
      </Card>
    );
  }
  const signed = dispute.statements ?? [];
  const opened = v === undefined ? [] : openDisputeStatements(signed, dispute.tx_id, v);
  const [grievance, ...responses] = Array.from(
    {length: Math.max(signed.length, 1 + dispute.responses.length)},
    (_, i) => opened[i],
  );
  const payer = v === undefined ? undefined : paymentEnds(v)[0];

  const words = (checked: CheckedStatement | undefined, empty: string) => {
    if (checked === undefined) {
      return (
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.notChecked}
        </Text>
      );
    }
    const wrote =
      checked.author === ownAddress
        ? copy.youWrote
        : checked.author === payer
          ? copy.payerWrote
          : copy.payeeWrote;
    return (
      <>
        <Text variant="caption" color={theme.colors.textMuted}>
          {wrote} · {relativeTime(checked.signedAt)}
        </Text>
        <Text variant="body" color={theme.colors.text}>
          {quoteMemberText(checked.statement) ?? empty}
        </Text>
      </>
    );
  };

  return (
    <>
      <Card style={{gap: theme.spacing.xs}}>
        <Text variant="label" color={theme.colors.text}>
          {copy.grievance}
        </Text>
        {words(grievance, copy.noReason)}
      </Card>

      {responses.length > 0 && (
        <Card style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.responses}
          </Text>
          {responses.map((response, i) => (
            <View key={i} style={styles.responseRow}>
              {words(response, copy.noWords)}
            </View>
          ))}
        </Card>
      )}
    </>
  );
}

/** Where the jury stands, and the member's own seat on it. */
function Jury({
  theme,
  dispute,
  seat,
  mayRule,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  seat: PanelSeatView | undefined;
  mayRule: boolean;
}) {
  const {tally, resolution} = dispute;
  const seatBadge =
    seat === undefined
      ? undefined
      : seat.verdict === 'awaiting' && !mayRule
        ? DID_NOT_RULE
        : SEAT_BADGE[seat.verdict];

  function summary(): string {
    if (dispute.escalation?.reason === 'cannot_seat') {
      return copy.cannotSeat;
    }
    if (tally.votes_hidden === true) {
      return isTerminal(resolution) ? copy.noRuling : copy.votesHidden;
    }
    if (tally.uphold + tally.reject + tally.awaiting === 0) {
      return copy.noJurors;
    }
    const count = copy.count(tally.uphold, tally.reject);
    return resolution === 'pending' && tally.awaiting > 0
      ? count + copy.stillToRule(tally.awaiting)
      : count;
  }

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        {copy.jury}
      </Text>
      <Text variant="body" color={theme.colors.textSecondary}>
        {summary()}
      </Text>
      {seatBadge !== undefined && (
        <View style={styles.metaRow}>
          <Text variant="body" color={theme.colors.text}>
            {copy.you}
          </Text>
          <Badge variant={seatBadge.variant} size="sm">
            {seatBadge.label}
          </Badge>
        </View>
      )}
    </Card>
  );
}

/**
 * The jury-phase action region (no escalation open yet): respond, rule, a
 * read-only note, and — for a party — the appeal / escalate offers (ADR-0014 §5).
 * An appeal (after a ruling, in its window) is the only action then, so it takes
 * over; a cannot-seat escalate rides alongside the normal jury-phase note.
 */
function DisputeAction({
  theme,
  dispute,
  verified,
  isCounterparty,
  hasResponded,
  canRule,
  hasRuled,
  canAppeal,
  canEscalate,
  terminal,
  onActed,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  verified: UseQueryResult<VerifiedProposal>;
  isCounterparty: boolean;
  hasResponded: boolean;
  canRule: boolean;
  hasRuled: boolean;
  canAppeal: boolean;
  canEscalate: boolean;
  terminal: boolean;
  onActed: () => void;
}) {
  const respond = useRespondToDispute();
  const castVerdict = useCastVerdict();
  const openEscalation = useOpenEscalation();

  const [statement, setStatement] = useState('');
  const statementFits = trimmedFitsBytes(statement, MAX_DISPUTE_TEXT_BYTES);
  const [acted, setActed] = useState<'none' | 'responded' | 'ruled' | 'escalated'>(
    'none',
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{
    failure: Failure;
    action: 'respond' | 'verdict' | 'escalate';
  } | null>(null);

  async function doRespond() {
    if (busy || statement.trim().length === 0 || !statementFits) return;
    setBusy(true);
    setFailed(null);
    const result = await respond(dispute.tx_id, statement.trim());
    setBusy(false);
    if (result.ok) {
      setActed('responded');
      onActed();
      return;
    }
    setFailed({failure: result.failure, action: 'respond'});
  }

  const newRules = keepsNewerRules(dispute);

  async function doRule(v: VerifiedProposal, ruling: Ruling) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await castVerdict(v, ruling === 'uphold');
    setBusy(false);
    if (result.ok) {
      setActed('ruled');
      onActed();
      return;
    }
    setFailed({failure: result.failure, action: 'verdict'});
  }

  async function doOpen(reason: 'appeal' | 'cannot_seat') {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await openEscalation(dispute.tx_id, reason);
    setBusy(false);
    if (result.ok) {
      setActed('escalated');
      onActed();
      return;
    }
    setFailed({failure: result.failure, action: 'escalate'});
  }

  const banner = failed !== null && (
    <Banner variant="danger" title={failureTitle(failed.failure.outcome, failed.action)}>
      <FailureNotice failure={failed.failure} action={failed.action} />
    </Banner>
  );

  // Terminal: no more actions — the outcome is what the summary already shows.
  if (terminal) {
    return (
      <>
        {banner}
        <Banner variant="info" title={copy.reachedOutcome}>
          {terminalNote(dispute.resolution, newRules)}
        </Banner>
      </>
    );
  }

  // A just-opened escalation, confirmed locally until the poll reflects it.
  if (acted === 'escalated') {
    return (
      <>
        {banner}
        <Banner variant="success" title={copy.asked.heading}>
          {copy.asked.detail}
        </Banner>
      </>
    );
  }

  // Appeal path — a party contesting a ruling in its appeal window. It's the only
  // action at that point, so it takes over the region.
  if (canAppeal) {
    return (
      <>
        {banner}
        <View style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.ruled}
          </Text>
          <Text variant="caption" color={theme.colors.textMuted}>
            {newRules ? `${copy.appeal} ${copy.appealRules}` : copy.appeal}
          </Text>
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            loading={busy}
            onPress={() => doOpen('appeal')}>
            {copy.appealButton}
          </Button>
        </View>
      </>
    );
  }

  // The jury-phase note/action for this viewer.
  const main = renderMain();

  // A cannot-seat escalate rides alongside the jury-phase note for a party.
  if (canEscalate) {
    return (
      <>
        {main}
        <View style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.tooFew.heading}
          </Text>
          <Text variant="caption" color={theme.colors.textMuted}>
            {newRules ? `${copy.tooFew.detail} ${copy.tooFew.limit}` : copy.tooFew.detail}
          </Text>
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            loading={busy}
            onPress={() => doOpen('cannot_seat')}>
            {copy.tooFew.button}
          </Button>
        </View>
      </>
    );
  }

  return main;

  function renderMain() {
    // Juror path.
    if (acted === 'ruled' || hasRuled) {
      return (
        <>
          {banner}
          <Banner variant="success" title={copy.verdictCast.heading}>
            {copy.verdictCast.detail}
          </Banner>
        </>
      );
    }
    if (canRule) {
      return (
        <>
          {banner}
          <View style={{gap: theme.spacing.sm}}>
            <Text variant="label" color={theme.colors.text}>
              {copy.called}
            </Text>
            <Text variant="caption" color={theme.colors.textMuted}>
              {newRules ? `${copy.rule} ${copy.votesHidden} ${copy.standing}` : copy.rule}
            </Text>
            <RulingForm
              theme={theme}
              verified={verified}
              busy={busy}
              pickLabel={copy.pickVerdict}
              onCast={doRule}
            />
          </View>
        </>
      );
    }

    if (dispute.resolution === 'awaiting_appeal') {
      return (
        <>
          {banner}
          <Banner variant="info" title={copy.ruled}>
            {newRules ? `${copy.canStillAppeal} ${copy.twoDaysToAppeal}` : copy.canStillAppeal}
          </Banner>
        </>
      );
    }

    // Counterparty response path.
    if (acted === 'responded' || hasResponded) {
      return (
        <>
          {banner}
          <Banner variant="success" title={copy.filed.heading}>
            {copy.filed.detail}
          </Banner>
        </>
      );
    }
    if (isCounterparty) {
      return (
        <>
          {banner}
          <View style={{gap: theme.spacing.sm}}>
            <Text variant="label" color={theme.colors.text}>
              {copy.respond}
            </Text>
            <Text variant="caption" color={theme.colors.textMuted}>
              {copy.respondHint}
            </Text>
            <Field
              label={copy.responseLabel}
              placeholder={copy.responsePlaceholder}
              value={statement}
              onChangeText={setStatement}
              multiline
              error={statementFits ? undefined : DISPUTE_TEXT_TOO_LONG}
            />
            <Button
              variant="primary"
              size="lg"
              fullWidth
              loading={busy}
              disabled={statement.trim().length === 0 || !statementFits}
              onPress={doRespond}>
              {copy.fileResponse}
            </Button>
          </View>
        </>
      );
    }

    // Raiser or observer: read-only. Where the community can be asked instead,
    // there is no jury to speak of.
    if (canEscalate) {
      return banner;
    }
    const answered = dispute.responses.some(r => r.responder !== dispute.raiser);
    return (
      <>
        {banner}
        <Banner variant="info" title={copy.waiting}>
          {answered ? copy.bothSides : newRules ? copy.whenDrawn : copy.beingDrawn}
        </Banner>
      </>
    );
  }
}

/**
 * The open-escalation region (ADR-0014 §5): the electorate's live tally and
 * window, then a ballot for an eligible non-party member, or a read-only note for
 * a recused party, or the terminal outcome once the community has decided.
 */
function EscalationSection({
  theme,
  dispute,
  verified,
  isParty,
  onActed,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  verified: UseQueryResult<VerifiedProposal>;
  isParty: boolean;
  onActed: () => void;
}) {
  const castBallot = useCastEscalationBallot();
  const esc = dispute.escalation;

  const [acted, setActed] = useState<'none' | 'voted'>('none');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  if (esc === undefined) {
    return null;
  }

  async function doVote(v: VerifiedProposal, ballot: Ruling) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await castBallot(v, ballot === 'uphold');
    setBusy(false);
    if (result.ok) {
      setActed('voted');
      onActed();
      return;
    }
    setFailure(result.failure);
  }

  const banner = failure !== null && (
    <Banner variant="danger" title={failureTitle(failure.outcome, 'community-ballot')}>
      <FailureNotice failure={failure} action="community-ballot" />
    </Banner>
  );
  const escTerminal = isTerminal(dispute.resolution);
  const newRules = keepsNewerRules(dispute);
  const ruling = juryRuling(dispute);
  const needed = votesNeeded(esc.eligible);

  return (
    <>
      {banner}
      <Card style={{gap: theme.spacing.sm}}>
        <View style={styles.badges}>
          <Badge variant="warning" size="sm">
            {esc.reason === 'appeal' ? copy.appealBadge : copy.noJuryBadge}
          </Badge>
        </View>
        <Text variant="label" color={theme.colors.text}>
          {copy.withCommunity}
        </Text>
        <Text variant="caption" color={theme.colors.textMuted}>
          {copy.votes(esc.uphold, esc.reject, esc.eligible)}
        </Text>
        {!escTerminal && newRules && (
          <>
            <Text variant="caption" color={theme.colors.textSecondary}>
              {needed > esc.eligible ? copy.tooFewVoters : copy.toChange(ruling, needed)}
            </Text>
            <Text variant="body" color={theme.colors.text}>
              {copy.ifClosedNow(outcomeNow(esc, ruling))}
            </Text>
          </>
        )}
        {!escTerminal && (
          <View style={styles.metaRow}>
            <Text variant="body" color={theme.colors.textSecondary}>
              {copy.voteCloses}
            </Text>
            <Countdown
              until={esc.closes_at}
              color={theme.colors.text}
              expiredLabel={copy.closing}
            />
          </View>
        )}
      </Card>

      {escTerminal ? (
        (() => {
          const result = escalationResultBanner(dispute);
          return (
            <Banner variant={result.variant} title={result.title}>
              {terminalNote(dispute.resolution, newRules)}
            </Banner>
          );
        })()
      ) : acted === 'voted' ? (
        <Banner variant="success" title={copy.ballotCast.heading}>
          {copy.ballotCast.detail}
        </Banner>
      ) : isParty ? (
        <Banner variant="info" title={copy.recused.heading}>
          {copy.recused.detail}
        </Banner>
      ) : (
        <View style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.ballot}
          </Text>
          <Text variant="caption" color={theme.colors.textMuted}>
            {newRules ? `${copy.ballotHint} ${copy.standing}` : copy.ballotHint}
          </Text>
          <RulingForm
            theme={theme}
            verified={verified}
            busy={busy}
            pickLabel={copy.pickBallot}
            onCast={doVote}
          />
        </View>
      )}
    </>
  );
}

/**
 * The payment, then the two choices, picked on one tap and cast on a second.
 * Nothing can be cast until the payment has been checked.
 */
function RulingForm({
  theme,
  verified,
  busy,
  pickLabel,
  onCast,
}: {
  theme: Theme;
  verified: UseQueryResult<VerifiedProposal>;
  busy: boolean;
  pickLabel: string;
  onCast: (v: VerifiedProposal, choice: Ruling) => void;
}) {
  const [choice, setChoice] = useState<Ruling | null>(null);
  return (
    <>
      <DisputeSubject theme={theme} verified={verified} />
      {!verified.isError && (
        <>
          {(['uphold', 'reject'] as const).map(option => (
            <Button
              key={option}
              variant={choice === option ? 'primary' : 'secondary'}
              size="md"
              fullWidth
              onPress={() => setChoice(option)}>
              {CHOICE[option]}
            </Button>
          ))}
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={choice === null || verified.data === undefined}
            onPress={() =>
              verified.data !== undefined && choice !== null && onCast(verified.data, choice)
            }>
            {choice === null ? pickLabel : copy.cast(CHOICE[choice])}
          </Button>
        </>
      )}
    </>
  );
}

function DisputeSubject({
  theme,
  verified,
}: {
  theme: Theme;
  verified: UseQueryResult<VerifiedProposal>;
}) {
  if (verified.isError) {
    return <UnverifiedRecordBanner error={verified.error} />;
  }
  const v = verified.data;
  if (v === undefined) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.checkingPayment}
        </Text>
      </Card>
    );
  }
  const [payer, payee] = paymentEnds(v);
  const rows: [string, string][] = [
    [copy.amount, formatCommons(Math.abs(v.amountCenti))],
    [copy.payer, shortAddress(payer)],
    [copy.payee, shortAddress(payee)],
    [copy.forWhat, v.memo !== undefined && v.memo.length > 0 ? v.memo : '—'],
  ];
  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        {copy.subject}
      </Text>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.metaRow}>
          <Text variant="body" color={theme.colors.textSecondary}>
            {label}
          </Text>
          <Text variant="body" color={theme.colors.text}>
            {value}
          </Text>
        </View>
      ))}
    </Card>
  );
}

/** Who pays and who is paid: a payment request runs from its receiver. */
function paymentEnds(v: VerifiedProposal): [payer: string, payee: string] {
  return v.amountCenti < 0 ? [v.receiver, v.sender] : [v.sender, v.receiver];
}

/** True once the dispute has an outcome a resolve pass would enact as final. */
function isTerminal(res: StationDisputeResolution): boolean {
  return (
    res === 'upheld' ||
    res === 'rejected' ||
    res === 'lapsed' ||
    res === 'escalation_upheld' ||
    res === 'escalation_rejected' ||
    res === 'escalation_lapsed'
  );
}

/** A sentence describing a terminal outcome, for the read-only banner. */
function terminalNote(res: StationDisputeResolution, newRules: boolean): string {
  const note = TERMINAL_NOTE[res] ?? copy.actOnOutcome;
  // Who loses standing changed with the rules (ADR-0046).
  return newRules && (res === 'upheld' || res === 'escalation_upheld')
    ? `${note} ${copy.standing}`
    : note;
}

/**
 * No reply names the station's rules. Signed statements stand for them: the
 * station of the previous pin sends none and keeps none of ADR-0043 to 0046.
 */
function keepsNewerRules(dispute: DisputeDetailData): boolean {
  return dispute.statements !== undefined;
}

function majority(dispute: DisputeDetailData): number {
  return Math.floor(dispute.tally.panel_size / 2) + 1;
}

/** What the jury decided, by its counts; `null` until a majority agrees. */
function juryRuling(dispute: DisputeDetailData): Ruling | null {
  const {uphold, reject} = dispute.tally;
  if (uphold >= majority(dispute)) {
    return 'uphold';
  }
  return reject >= majority(dispute) ? 'reject' : null;
}

/** The least votes against that can change what stands (ADR-0045 §1). */
function votesNeeded(canVote: number): number {
  return Math.max(canVote < 5 ? 2 : 3, Math.ceil((canVote * 30) / 100));
}

/**
 * What the vote would leave if it closed on the station's counts. With no
 * ruling behind it, what stands is the payment.
 */
function outcomeNow(
  esc: NonNullable<DisputeDetailData['escalation']>,
  ruling: Ruling | null,
): Ruling {
  const standing = ruling ?? 'reject';
  const [forIt, against] =
    standing === 'uphold' ? [esc.uphold, esc.reject] : [esc.reject, esc.uphold];
  if (!esc.quorum_met || against <= forIt) {
    return standing;
  }
  return standing === 'uphold' ? 'reject' : 'uphold';
}

/**
 * The community-decision headline once an escalation is terminal — the point of
 * this screen for a watching party: was the appeal *won* (the community
 * overturned the jury) or *lost* (the jury's ruling stood), shown in a colour
 * that reads at a glance rather than as a bare tally. For a `cannot_seat`
 * escalation there is no jury to overturn, so it just names the community's call.
 */
function escalationResultBanner(dispute: DisputeDetailData): {
  variant: BannerVariant;
  title: string;
} {
  const res = dispute.resolution;
  if (res === 'escalation_lapsed') {
    return {variant: 'warning', title: copy.voteLapsed};
  }
  const decision =
    res === 'escalation_upheld'
      ? 'uphold'
      : res === 'escalation_rejected'
        ? 'reject'
        : null;
  if (decision === null) {
    return {variant: 'info', title: copy.decided};
  }
  const ruling = dispute.escalation?.reason === 'appeal' ? juryRuling(dispute) : null;
  if (ruling !== null) {
    return ruling !== decision
      ? {variant: 'success', title: copy.appealWon}
      : {variant: 'warning', title: copy.appealLost};
  }
  // No jury to overturn: name the outcome, and colour it the way the
  // transaction detail will read — voided vs. left to stand.
  return decision === 'uphold'
    ? {variant: 'danger', title: copy.votedToCancel}
    : {variant: 'success', title: copy.votedToStand};
}

const styles = StyleSheet.create({
  badges: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center'},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  responseRow: {gap: 2},
});
