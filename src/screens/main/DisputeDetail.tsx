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
 * signed payment (ADR-0044 §3). No juror but the member is ever named. While
 * the read is failing nothing of an earlier one is on screen.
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
  ScreenHeader,
  Text,
  type BannerVariant,
} from '../../components';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import type {UseQueryResult} from '@tanstack/react-query';

import {
  relativeTime,
  shortAddress,
  useCastEscalationBallot,
  useCastVerdict,
  useDispute,
  useIdentity,
  useMyCases,
  useRefreshCases,
  useOpenEscalation,
  usePassed,
  useVerifiedProposal,
} from '../../ledger';
import type {VerifiedProposal} from '../../wallet/verifiedRecord';
import {ruleByLine} from './caseCopy';
import {predatesCases} from './CaseList';
import {openSides, Statements} from './DisputeStatements';
import {RespondForm} from './RespondForm';
import {DisputeSubject, RulingForm} from './RulingForm';
import {MismatchBanner} from './UnverifiedRecordBanner';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {useTheme, type Theme} from '../../theme';
import type {
  DisputeDetail as DisputeDetailData,
  PanelSeatView,
  StationDisputeResolution,
} from '../../network/StationClient';
import type {MainStackScreenProps} from '../../navigation/types';
import {
  CLOSED_BADGE,
  CLOSED_NOTE,
  DID_NOT_RULE,
  disputeCopy as copy,
  RESOLUTION_BADGE,
  SEAT_BADGE,
  TERMINAL_NOTE,
  type Ruling,
} from './disputeCopy';
import {
  isTerminal,
  juryRuling,
  keepsNewerRules,
  majority,
  outcomeNow,
  votesNeeded,
} from './disputeRules';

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

      {isError && !isLoading && (
        <LoadErrorCard
          error={error}
          recordNoun="dispute"
          missing={copy.noDispute}
          offline={copy.offline}
        />
      )}

      {data !== undefined && (
        // Hidden and not removed, so that a read that fails for a moment loses
        // nothing typed, picked, or said about a try with no answer.
        <View style={isError ? styles.hidden : {gap: theme.spacing.lg}}>
          <DisputeBody
            theme={theme}
            dispute={data}
            ownAddress={ownAddress}
            onActed={() => refetch()}
          />
        </View>
      )}
    </ScrollView>
  );
}

function sameParties(payment: VerifiedProposal, dispute: DisputeDetailData): boolean {
  return payment.sender === dispute.sender && payment.receiver === dispute.receiver;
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
  const [draft, setDraft] = useState('');
  const isParty = ownAddress === dispute.sender || ownAddress === dispute.receiver;
  const isRaiser = ownAddress !== undefined && ownAddress === dispute.raiser;
  const isCounterparty = isParty && !isRaiser;
  const hasResponded =
    ownAddress !== undefined && dispute.responses.some(r => r.responder === ownAddress);
  const seat = dispute.panel.find(p => p.juror === ownAddress);
  const terminal = isTerminal(dispute.resolution);
  // A called juror keeps the seat, but a ruling is asked for only while the
  // jury is out, and the station takes none after its limit (ADR-0043 §5).
  const pastLimit = usePassed(dispute.window_ends_at);
  const mayRule =
    seat?.verdict === 'awaiting' && dispute.resolution === 'pending' && !pastLimit;
  const appealPassed = usePassed(dispute.appeal_closes_at);
  const verified = useVerifiedProposal(dispute.tx_id);
  const opened = verified.isError ? undefined : verified.data;
  const payment = opened !== undefined && sameParties(opened, dispute) ? opened : undefined;
  const mismatch = opened !== undefined && payment === undefined;
  const sides = openSides(dispute, verified.data);
  const wordsUnchecked =
    verified.data !== undefined && [sides.grievance, ...sides.responses].includes(undefined);

  const cases = useMyCases();
  const known = cases.data?.cards.find(c => c.case_id === dispute.tx_id);
  const card = cases.isError ? undefined : known;
  // A ruling sends the parties no event, so the card can trail this screen.
  const refreshCases = useRefreshCases();
  useEffect(() => refreshCases(), [dispute.resolution, refreshCases]);
  // A card asks for exactly the appeal the station takes (ADR-0045, "who may
  // appeal"). A ruling to cancel goes against the side that did not raise the
  // dispute.
  const ruling = juryRuling(dispute);
  const ruledForMe = isParty && ruling !== null && (ruling === 'uphold') === isRaiser;
  const appealOffered =
    known === undefined
      ? predatesCases(cases.error) && !ruledForMe
      : known.your_move === 'appeal';
  const appealNotAsked =
    isParty &&
    !cases.isError &&
    (known === undefined
      ? cases.data !== undefined
      : known.stage === 'ruled' && known.your_move !== 'appeal');

  const closedAt = dispute.closed_at;
  const res = (closedAt === undefined ? RESOLUTION_BADGE : CLOSED_BADGE)[dispute.resolution];

  // A party may appeal a ruling in its appeal window, or ask the community at
  // once when fewer members than a majority needs can be called. Once it has
  // been asked, its vote takes over from the jury-phase actions.
  const tooFewToCall =
    dispute.resolution === 'pending' && dispute.eligible_pool_size < majority(dispute);
  const canAppeal =
    isParty &&
    dispute.escalation === undefined &&
    dispute.resolution === 'awaiting_appeal' &&
    !appealPassed &&
    appealOffered;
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
        {closedAt !== undefined && (
          <Text variant="caption" color={theme.colors.textMuted}>
            {copy.closedWhen(relativeTime(closedAt))}
          </Text>
        )}
      </View>

      <Statements
        theme={theme}
        dispute={dispute}
        verified={verified}
        sides={sides}
        ownAddress={ownAddress}
      />

      <Jury theme={theme} dispute={dispute} seat={seat} mayRule={mayRule} />

      {isParty &&
        closedAt === undefined &&
        !terminal &&
        (mismatch ? <MismatchBanner /> : <DisputeSubject theme={theme} verified={verified} />)}

      {closedAt !== undefined ? (
        <ClosedOutcome theme={theme} dispute={dispute} />
      ) : (
        <>
          {/* The reply dates the jury's limit only. An appeal can run past it,
              and a vote shows its own. */}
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
            <>
              <EscalationSection
                theme={theme}
                dispute={dispute}
                verified={verified}
                isParty={isParty}
                onActed={onActed}
              />
              {/* With no ruling behind the vote, the other side's words are
                  still wanted. */}
              {dispute.escalation.reason === 'cannot_seat' &&
                isCounterparty &&
                !terminal &&
                (hasResponded ? (
                  <Banner variant="success" title={copy.filed.heading}>
                    {copy.filedForVoters}
                  </Banner>
                ) : (
                  <RespondForm
                    forVoters
                    theme={theme}
                    payment={payment}
                    draft={draft}
                    onDraft={setDraft}
                    onActed={onActed}
                  />
                ))}
            </>
          ) : (
            <DisputeAction
              theme={theme}
              dispute={dispute}
              verified={verified}
              payment={payment}
              isCounterparty={isCounterparty}
              hasResponded={hasResponded}
              canRule={mayRule}
              hasRuled={seat !== undefined && seat.verdict !== 'awaiting'}
              dueLine={card === undefined ? undefined : ruleByLine(card)}
              wordsUnchecked={wordsUnchecked}
              canAppeal={canAppeal}
              appealPassed={appealPassed}
              appealNotAsked={appealNotAsked}
              ruledForYou={ruledForMe && !appealOffered}
              canEscalate={canEscalate}
              terminal={terminal}
              draft={draft}
              onDraft={setDraft}
              onActed={onActed}
            />
          )}
        </>
      )}
    </>
  );
}

function ClosedOutcome({theme, dispute}: {theme: Theme; dispute: DisputeDetailData}) {
  const esc = dispute.escalation;
  const headline = esc === undefined ? copy.closed : escalationResultBanner(dispute).title;
  const note = CLOSED_NOTE[dispute.resolution];
  const cancelled =
    dispute.resolution === 'upheld' || dispute.resolution === 'escalation_upheld';
  return (
    <>
      {esc !== undefined && (
        <Card style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            {copy.communityVote}
          </Text>
          <Text variant="caption" color={theme.colors.textMuted}>
            {copy.votesWere(esc.uphold, esc.reject, esc.eligible)}
          </Text>
          {esc.your_ballot !== undefined && (
            <Text variant="body" color={theme.colors.text}>
              {copy.youVoted[esc.your_ballot]}
            </Text>
          )}
        </Card>
      )}
      <Banner variant="info" title={headline}>
        {cancelled && keepsNewerRules(dispute) ? `${note} ${copy.closedStanding}` : note}
      </Banner>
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
  payment,
  isCounterparty,
  hasResponded,
  canRule,
  hasRuled,
  dueLine,
  wordsUnchecked,
  canAppeal,
  appealPassed,
  appealNotAsked,
  ruledForYou,
  canEscalate,
  terminal,
  draft,
  onDraft,
  onActed,
}: {
  theme: Theme;
  dispute: DisputeDetailData;
  verified: UseQueryResult<VerifiedProposal>;
  payment: VerifiedProposal | undefined;
  isCounterparty: boolean;
  hasResponded: boolean;
  canRule: boolean;
  hasRuled: boolean;
  dueLine: string | undefined;
  wordsUnchecked: boolean;
  canAppeal: boolean;
  appealPassed: boolean;
  appealNotAsked: boolean;
  ruledForYou: boolean;
  canEscalate: boolean;
  terminal: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onActed: () => void;
}) {
  const castVerdict = useCastVerdict();
  const openEscalation = useOpenEscalation();

  const [acted, setActed] = useState<'none' | 'ruled' | 'escalated'>('none');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{
    failure: Failure;
    action: 'verdict' | 'escalate';
  } | null>(null);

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
    if (busy || payment === undefined) return;
    setBusy(true);
    setFailed(null);
    const result = await openEscalation(payment, reason);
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
            {appealNote()}
          </Text>
          <AppealCloses theme={theme} at={dispute.appeal_closes_at} />
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={payment === undefined}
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
            disabled={payment === undefined}
            onPress={() => doOpen('cannot_seat')}>
            {copy.tooFew.button}
          </Button>
        </View>
      </>
    );
  }

  return main;

  function appealNote() {
    if (!newRules) {
      return copy.appeal;
    }
    return dispute.appeal_closes_at === undefined
      ? `${copy.appeal} ${copy.appealEndUnknown} ${copy.appealRules}`
      : `${copy.appeal} ${copy.appealRules}`;
  }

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
            <Text variant="body" color={theme.colors.text}>
              {dueLine === undefined ? copy.byLot : `${copy.byLot} ${dueLine}`}
            </Text>
            <Text variant="caption" color={theme.colors.textMuted}>
              {newRules
                ? `${copy.rule} ${copy.votesHidden} ${copy.operatorSees}`
                : `${copy.rule} ${copy.operatorSees}`}
            </Text>
            {wordsUnchecked && (
              <Banner variant="warning" title={copy.wordsUnchecked.heading}>
                {copy.wordsUnchecked.detail}
              </Banner>
            )}
            <RulingForm
              theme={theme}
              newRules={newRules}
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
      const dated = dispute.appeal_closes_at !== undefined;
      return (
        <>
          {banner}
          <Banner variant="info" title={copy.ruled}>
            {appealPassed
              ? copy.appealPassed
              : ruledForYou
                ? copy.ruledForYou
                : appealNotAsked
                ? copy.noAppealForYou
                : newRules && !dated
                ? `${copy.canStillAppeal} ${copy.twoDaysToAppeal}`
                : copy.canStillAppeal}
          </Banner>
          {!appealPassed && <AppealCloses theme={theme} at={dispute.appeal_closes_at} />}
        </>
      );
    }

    // Counterparty response path.
    if (hasResponded) {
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
          <RespondForm
            theme={theme}
            payment={payment}
            draft={draft}
            onDraft={onDraft}
            onActed={onActed}
          />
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

function AppealCloses({theme, at}: {theme: Theme; at: number | undefined}) {
  if (at === undefined) {
    return null;
  }
  return (
    <View style={styles.metaRow}>
      <Text variant="body" color={theme.colors.textSecondary}>
        {copy.appealCloses}
      </Text>
      <Countdown until={at} color={theme.colors.text} expiredLabel={copy.closing} />
    </View>
  );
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
      ) : esc.your_ballot !== undefined ? (
        <Banner variant="success" title={copy.ballotCast.heading}>
          {`${copy.youVoted[esc.your_ballot]} ${copy.ballotCast.detail}`}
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
            {copy.ballotHint}
          </Text>
          <RulingForm
            theme={theme}
            newRules={newRules}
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

/** A sentence describing a terminal outcome, for the read-only banner. */
function terminalNote(res: StationDisputeResolution, newRules: boolean): string {
  const note = TERMINAL_NOTE[res] ?? copy.actOnOutcome;
  // Who loses standing changed with the rules (ADR-0046).
  return newRules && (res === 'upheld' || res === 'escalation_upheld')
    ? `${note} ${copy.standing}`
    : note;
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
    const lost = dispute.closed_at === undefined ? copy.appealLost : copy.appealStood;
    return ruling !== decision
      ? {variant: 'success', title: copy.appealWon}
      : {variant: 'warning', title: lost};
  }
  // No jury to overturn: name the outcome, and colour it the way the
  // transaction detail will read — voided vs. left to stand.
  return decision === 'uphold'
    ? {variant: 'danger', title: copy.votedToCancel}
    : {variant: 'success', title: copy.votedToStand};
}

const styles = StyleSheet.create({
  hidden: {display: 'none'},
  badges: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center'},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
});
