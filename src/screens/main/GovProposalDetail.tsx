/**
 * One governance proposal in full (T1.9.8), pushed from the {@link Governance}
 * hub. It shows the proposal's body and live tally, and — this is the point of
 * the screen — it is where the member acts, gated by the phase→action matrix
 * (shared with the hub via {@link proposalAction} so the two never disagree):
 *
 * - **Deliberation, not yet published →** co-sign, endorsing it toward the
 *   co-sign threshold that opens voting.
 * - **Voting, published →** cast one ballot (yes / no / abstain). A ballot is
 *   final in Phase 1 — there is no vote-change — so the choice is selected first
 *   and cast on a second, deliberate tap.
 * - **Concluded (or otherwise not open) →** read-only, showing the outcome.
 *
 * A charter amendment offers either only once the app has listed what it changes.
 *
 * The read surface can't say whether *this* member has already co-signed or
 * voted, so the screen offers the action optimistically and lets the station be
 * the authority: a duplicate comes back as a typed rejection, surfaced plainly
 * ("You’ve already voted on this") rather than as a raw error.
 *
 * The body is authored as markdown on the station; Phase-1 mobile renders it as
 * readable plain text (line breaks preserved). A markdown renderer is a noted
 * follow-up, not a blocker for reading a proposal.
 */
import {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  Countdown,
  Heading,
  ScreenHeader,
  Text,
} from '../../components';
import {
  deadlineLabel,
  relativeTime,
  shortAddress,
  useAmendment,
  useCastVote,
  useCharter,
  useCosignProposal,
  useIdentity,
  useProposal,
  useReputation,
  useVerifiedGovProposal,
} from '../../ledger';
import type {VoteChoice} from '../../wallet/governance';
import {CharterChanges} from './CharterChanges';
import {
  cosignersFor,
  kindLabel,
  memberIsEligibleVoter,
  phaseBadge,
  proposalAction,
  TallyBar,
} from './governanceDisplay';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {cleanMemberText} from '../../text/memberText';
import {useTheme, type Theme} from '../../theme';
import type {StationProposalDetail} from '../../network/StationClient';
import type {MainStackScreenProps} from '../../navigation/types';
import type {VerifiedGovProposal} from '../../wallet/verifiedRecord';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';

/** Local step after a successful write, so the screen reflects it before refetch. */
type Acted = 'none' | 'cosigned' | 'voted';

export function GovProposalDetail({
  route,
  navigation,
}: MainStackScreenProps<'GovProposalDetail'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {proposalId} = route.params;
  const {data, isLoading, isError, refetch} = useProposal(proposalId);
  const charter = useCharter({retryWhileUnread: true});
  const identity = useIdentity();
  const reputation = useReputation();
  // An amendment opens with what it changes, so it takes no title above that.
  const amends =
    useVerifiedGovProposal(proposalId).data?.kind === 'charter_amendment';

  // Whether this member may act at all under ADR-0015 grace (established, or a
  // founder while the community bootstraps). When false the action card explains
  // why instead of offering a ballot the station would only reject.
  const eligible = memberIsEligibleVoter({
    ownAddress: identity.data?.address,
    established: reputation.data !== undefined && reputation.data.band !== 'New',
    inGrace: identity.data?.bootstrap?.inGrace === true,
    founders: charter.data?.founders ?? [],
  });

  const contentPad = {
    paddingTop: insets.top + theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: insets.bottom + theme.spacing.xl,
    gap: theme.spacing.lg,
  };

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={contentPad}
      keyboardShouldPersistTaps="handled">
      {amends && data !== undefined ? (
        <View style={styles.back}>
          <BackLink onPress={() => navigation.goBack()} />
        </View>
      ) : (
        <ScreenHeader title="Proposal" onBack={() => navigation.goBack()} />
      )}

      {isLoading && (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            Reading the proposal from the station…
          </Text>
        </Card>
      )}

      {/* Nothing goes above what an amendment changes; its tally says this. */}
      {isError && !isLoading && !(amends && data !== undefined) && (
        <Card style={{gap: theme.spacing.xs}}>
          <Text variant="label" color={theme.colors.text}>
            Couldn’t load this proposal
          </Text>
          <Text variant="body" color={theme.colors.textSecondary}>
            Your station either can’t be reached or doesn’t know this proposal.
          </Text>
        </Card>
      )}

      {data !== undefined && (
        <ProposalBody
          theme={theme}
          proposal={data}
          ownAddress={identity.data?.address}
          cosignThreshold={charter.data?.cosign_threshold}
          charterInForce={charter.data?.charter_hash}
          charterUnread={charter.data === undefined && charter.errorUpdateCount > 0}
          eligible={eligible}
          inGrace={identity.data?.bootstrap?.inGrace === true}
          graceThreshold={identity.data?.bootstrap?.threshold}
          unrefreshed={isError}
          onActed={() => refetch()}
        />
      )}
    </ScrollView>
  );
}

function ProposalBody({
  theme,
  proposal,
  ownAddress,
  cosignThreshold,
  charterInForce,
  charterUnread,
  eligible,
  inGrace,
  graceThreshold,
  unrefreshed,
  onActed,
}: {
  theme: Theme;
  proposal: StationProposalDetail;
  ownAddress: string | undefined;
  cosignThreshold: number | undefined;
  charterInForce: string | null | undefined;
  /** The station could not be asked which charter is in force. */
  charterUnread: boolean;
  eligible: boolean;
  inGrace: boolean;
  graceThreshold: number | undefined;
  /** The station could not be asked for the proposal again. */
  unrefreshed: boolean;
  onActed: () => void;
}) {
  const cosign = useCosignProposal();
  const castVote = useCastVote();
  const verified = useVerifiedGovProposal(proposal.proposal_id);
  const v = verified.data;

  const [acted, setActed] = useState<Acted>('none');
  const [choice, setChoice] = useState<VoteChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{failure: Failure; action: 'cosign' | 'vote'} | null>(
    null,
  );

  const phase = phaseBadge(proposal);
  // What the phase allows, and what this member may actually do: an ineligible
  // member (a New non-founder under grace) is offered no ballot (ADR-0015).
  const phaseAction = proposalAction(proposal);
  // The signed record says what kind it is, not the station's summary.
  const amends = v?.kind === 'charter_amendment';
  const amendment = useAmendment(proposal.proposal_id, amends);
  const standing = amends ? amendmentStanding() : undefined;
  const signedUnsignable = standing !== undefined && standing !== 'signable';
  const awaitingOthers = phaseAction === 'cosign' && (v ?? proposal).author === ownAddress;
  const action = eligible && !signedUnsignable && !awaitingOthers ? phaseAction : 'none';
  const needed =
    cosignThreshold !== undefined && proposal.tally.eligible_voters > 0
      ? cosignersFor(cosignThreshold, proposal.tally.eligible_voters)
      : cosignThreshold;
  const neverVoted = proposal.phase === 'concluded' && !proposal.published;

  async function doCosign(signed: VerifiedGovProposal) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await cosign(signed);
    setBusy(false);
    if (result.ok) {
      setActed('cosigned');
      onActed();
      return;
    }
    setFailed({failure: result.failure, action: 'cosign'});
  }

  async function doVote(signed: VerifiedGovProposal) {
    if (busy || choice === null) return;
    setBusy(true);
    setFailed(null);
    const result = await castVote(signed, choice);
    setBusy(false);
    if (result.ok) {
      setActed('voted');
      onActed();
      return;
    }
    setFailed({failure: result.failure, action: 'vote'});
  }

  return (
    <>
      <View style={{gap: theme.spacing.sm}}>
        {amends && amendmentCard()}
        <View style={styles.badges}>
          {v !== undefined && (
            <Badge variant="neutral" size="sm">
              {kindLabel(v.kind)}
            </Badge>
          )}
          <Badge variant={phase.variant} size="sm">
            {phase.label}
          </Badge>
        </View>
        {v !== undefined && (
          <>
            {amends && (
              <Text variant="caption" color={theme.colors.textMuted}>
                In the author’s words:
              </Text>
            )}
            {amends ? (
              // One line, set apart, and unlike any line of the app's.
              <View
                style={[
                  styles.theirTitle,
                  {borderLeftColor: theme.colors.borderStrong, paddingLeft: theme.spacing.sm},
                ]}>
                <Text variant="bodyLarge" color={theme.colors.textSecondary}>
                  {cleanMemberText(v.title)}
                </Text>
              </View>
            ) : (
              <Text variant="headingMedium" color={theme.colors.text}>
                {v.title}
              </Text>
            )}
            <Text variant="caption" color={theme.colors.textMuted}>
              Proposed by {shortAddress(v.author)} · {relativeTime(proposal.created_at)}
              {v.scope !== undefined ? ` · scope: ${v.scope}` : ''}
            </Text>
          </>
        )}
      </View>

      {verified.isError ? (
        <UnverifiedRecordBanner error={verified.error} />
      ) : v === undefined ? (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            Checking the signed proposal…
          </Text>
        </Card>
      ) : (
        <Card style={{gap: theme.spacing.sm}}>
          {amends && (
            <Text variant="caption" color={theme.colors.textMuted}>
              In the author’s words:
            </Text>
          )}
          <Text variant="body" color={theme.colors.text}>
            {v.body.trim().length > 0 ? v.body.trim() : 'No description.'}
          </Text>
          {v.emergencyExpiresAt !== undefined && proposal.phase !== 'concluded' && (
            <Text variant="caption" color={theme.colors.textSecondary}>
              If it passes, it lasts until {deadlineLabel(v.emergencyExpiresAt)}.
            </Text>
          )}
        </Card>
      )}

      {/* Tally + thresholds. */}
      <Card style={{gap: theme.spacing.sm}}>
        <Text variant="label" color={theme.colors.text}>
          {proposal.phase === 'concluded' ? 'Result' : 'Where the vote stands'}
        </Text>
        {amends && unrefreshed && (
          <Text variant="body" color={theme.colors.warning}>
            This couldn’t be refreshed from your station, so the figures here may be out of date.
          </Text>
        )}
        {neverVoted ? (
          <Text variant="body" color={theme.colors.textSecondary}>
            Not enough co-signers. It never went to a vote.
          </Text>
        ) : (
          <>
            <TallyBar theme={theme} tally={proposal.tally} />
            <Text variant="caption" color={theme.colors.textSecondary}>
              {proposal.tally.quorum_met ? '✓ Quorum met' : '· Quorum not met yet'}
              {'   '}
              {proposal.tally.approval_met ? '✓ Approval met' : '· Approval not met yet'}
            </Text>
            {proposal.phase === 'concluded' && proposal.tally.outcome !== undefined && (
              <Text
                variant="body"
                color={
                  proposal.tally.outcome === 'passed'
                    ? theme.colors.success
                    : theme.colors.danger
                }>
                {proposal.tally.outcome === 'passed' ? passedSentence() : 'Did not pass.'}
              </Text>
            )}
          </>
        )}
      </Card>

      {/* Timing + co-signers. */}
      <Card style={{gap: theme.spacing.sm}}>
        {proposal.phase !== 'concluded' && (
          <View style={styles.metaRow}>
            <Text variant="body" color={theme.colors.textSecondary}>
              {proposal.phase === 'voting' ? 'Voting closes in' : 'Window closes in'}
            </Text>
            <Countdown
              until={proposal.voting_ends_at}
              color={theme.colors.text}
              expiredLabel="closing"
            />
          </View>
        )}
        <View style={styles.metaRow}>
          <Text variant="body" color={theme.colors.textSecondary}>
            Co-signers
          </Text>
          <Text variant="body" color={theme.colors.text}>
            {needed !== undefined
              ? `${proposal.cosigner_count} of ${needed}`
              : `${proposal.cosigner_count}`}
          </Text>
        </View>
      </Card>

      {failed !== null && (
        <Banner variant="danger" title={failureTitle(failed.failure.outcome, failed.action)}>
          <FailureNotice failure={failed.failure} action={failed.action} />
        </Banner>
      )}

      {renderAction()}
    </>
  );

  /** Whether an amendment may be signed here, and if not, why. */
  function amendmentStanding() {
    if (amendment.data === undefined) {
      // Counted, so that asking again does not take the answer off the screen.
      return amendment.errorUpdateCount > 0 ? 'unlisted' : 'working';
    }
    if (charterInForce === undefined) {
      return charterUnread ? 'uncheckable' : 'working';
    }
    if (!amendment.data.canTakeEffect) {
      return 'never';
    }
    return amendment.data.replaces === charterInForce ? 'signable' : 'replaced';
  }

  function amendmentCard() {
    const live = proposal.phase !== 'concluded';
    const cannot = live ? ', so you can’t sign it here' : '';
    const why =
      standing === 'unlisted'
        ? `This app couldn’t work out what this changes${cannot}.`
        : standing === 'uncheckable' && live
        ? 'This app couldn’t check which charter is in force, so you can’t sign it here.'
        : standing === 'working'
        ? 'Working out what this changes…'
        : standing === 'never'
        ? 'This can never take effect.'
        : standing === 'replaced' && live
        ? `The charter has changed since this was written, so it can no longer take effect${cannot}.`
        : undefined;
    return (
      <Card
        style={[
          styles.amendment,
          {
            gap: theme.spacing.sm,
            backgroundColor: theme.colors.warningTint,
            borderColor: theme.colors.warning,
          },
        ]}>
        <Heading level="headingSmall" color={theme.colors.warning}>
          This changes the charter
        </Heading>
        {why !== undefined && (
          <Text variant="body" color={theme.colors.text}>
            {why}
          </Text>
        )}
        {amendment.data !== undefined && <CharterChanges changes={amendment.data.changes} />}
      </Card>
    );
  }

  function passedSentence() {
    if (proposal.enacted) {
      return 'Passed and now in force.';
    }
    const now = Date.now() / 1000;
    if (v?.emergencyExpiresAt !== undefined && now > v.emergencyExpiresAt) {
      return 'Passed. This measure has ended.';
    }
    return proposal.implementation_at > now
      ? `Passed. Takes effect ${relativeTime(proposal.implementation_at)}.`
      : 'Passed. It isn’t in force yet.';
  }

  function renderAction() {
    // A cast ballot is terminal for this member: the read surface can't tell us
    // they voted, so we hold the confirmation locally and never re-offer a vote.
    if (acted === 'voted') {
      return (
        <Banner variant="success" title="Vote cast">
          Your ballot is recorded. It can’t be changed.
        </Banner>
      );
    }
    // A co-sign shows its confirmation only until polling reveals voting has
    // opened — then we fall through to the ballot, so the member can vote
    // without leaving and re-opening the screen.
    if (acted === 'cosigned' && action !== 'vote') {
      return (
        <Banner variant="success" title="Co-signed">
          Your endorsement is recorded. Once{' '}
          {needed === 1 ? '1 member co-signs' : `${needed ?? 'enough'} members co-sign`}, voting
          opens.
        </Banner>
      );
    }

    if (verified.isError) {
      return null;
    }

    // The card above says why.
    if (signedUnsignable) {
      return null;
    }

    if (awaitingOthers) {
      return (
        <Banner variant="info" title="This proposal needs co-signers">
          Others must co-sign it.
        </Banner>
      );
    }

    if (action === 'cosign') {
      return (
        <>
          <Banner variant="info" title="This proposal needs co-signers">
            Co-signing endorses it toward the threshold that opens voting. Co-sign
            only proposals you want the community to consider.
          </Banner>
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={v === undefined}
            onPress={() => v !== undefined && doCosign(v)}>
            Co-sign this proposal
          </Button>
        </>
      );
    }

    if (action === 'vote') {
      return (
        <View style={{gap: theme.spacing.sm}}>
          <Text variant="label" color={theme.colors.text}>
            Cast your vote
          </Text>
          <Text variant="caption" color={theme.colors.textMuted}>
            A vote is final — it can’t be changed once cast.
          </Text>
          <View style={styles.choices}>
            {(['yes', 'no', 'abstain'] as const).map(c => (
              <ChoiceChip
                key={c}
                theme={theme}
                label={choiceLabel(c)}
                selected={choice === c}
                onPress={() => setChoice(c)}
              />
            ))}
          </View>
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={choice === null || v === undefined}
            onPress={() => v !== undefined && doVote(v)}>
            {choice === null ? 'Pick a choice' : `Cast “${choiceLabel(choice)}”`}
          </Button>
        </View>
      );
    }

    // The phase would allow a co-sign or vote, but this member is not part of
    // the electorate — say why, rather than offer a ballot the station rejects.
    if (!eligible && phaseAction !== 'none') {
      return (
        <Banner variant="info" title="Founders decide for now">
          {inGrace
            ? `While the community is bootstrapping, its founders stand in as the electorate. Once ${
                graceThreshold ?? 3
              } members are established, every established member — including you — takes part.`
            : 'Only established members co-sign and vote. Build up standing through trades and vouches to take part.'}
        </Banner>
      );
    }

    // No action available: deliberation-but-published-and-waiting, or concluded.
    if (proposal.phase === 'deliberation' && proposal.published) {
      return (
        <Banner variant="info" title="Ready for voting">
          This proposal has its co-signers and will open for voting shortly.
        </Banner>
      );
    }
    return null;
  }
}

/** A selectable vote-choice chip. */
function ChoiceChip({
  theme,
  label,
  selected,
  onPress,
}: {
  theme: Theme;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{selected}}
      accessibilityLabel={label}
      style={[
        styles.chip,
        {
          borderColor: selected ? theme.colors.primary : theme.colors.border,
          backgroundColor: selected ? theme.colors.accentTint : 'transparent',
        },
      ]}>
      <Text
        variant="label"
        color={selected ? theme.colors.accentStrong : theme.colors.text}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Sentence-case label for a choice. */
function choiceLabel(choice: VoteChoice): string {
  switch (choice) {
    case 'yes':
      return 'Yes';
    case 'no':
      return 'No';
    case 'abstain':
      return 'Abstain';
  }
}

const styles = StyleSheet.create({
  back: {alignItems: 'flex-start'},
  amendment: {borderWidth: 3},
  theirTitle: {borderLeftWidth: 3},
  badges: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center'},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  choices: {flexDirection: 'row', gap: 8},
  chip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 8,
  },
});
