import {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Badge, Banner, Button, Card, Field, ScreenHeader, Text} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {
  deadlineLabel,
  MEASURE_DRAFT,
  PROPOSAL_DRAFT,
  useCharter,
  useDraft,
  useEmergencies,
  useIdentity,
  useReputation,
  useSubmitProposal,
  useUnansweredProposals,
} from '../../ledger';
import type {MainStackScreenProps} from '../../navigation/types';
import {cleanMemberLines, cleanMemberText, isolateMemberText} from '../../text/memberText';
import {
  MAX_PROPOSAL_BODY_BYTES,
  MAX_PROPOSAL_SCOPE_BYTES,
  MAX_PROPOSAL_TITLE_BYTES,
  trimmedFitsBytes,
} from '../../text/stationLimits';
import {useTheme} from '../../theme';
import {trimmedDraft, type ProposalDraft} from '../../wallet/governance';
import {EmergencyReadProblem, stillInForce} from './emergencyDisplay';
import {cosignersNeeded, kindLabel} from './governanceDisplay';
import {measureEnds} from './measureEnds';

const EMPTY: ProposalDraft = {title: '', body: '', appliesTo: ''};

type Problems = Partial<Record<keyof ProposalDraft, string>>;
type TextField = 'title' | 'body' | 'appliesTo';

function problemsWith({title, body, appliesTo}: ProposalDraft): Problems {
  const problems: Problems = {};
  if (cleanMemberText(title) === '') {
    problems.title = 'Add a title.';
  } else if (!trimmedFitsBytes(title, MAX_PROPOSAL_TITLE_BYTES)) {
    problems.title = 'The title is too long. Shorten it.';
  }
  if (cleanMemberText(body) === '') {
    problems.body = 'Add the text of your proposal.';
  } else if (!trimmedFitsBytes(body, MAX_PROPOSAL_BODY_BYTES)) {
    problems.body = 'The text is too long. Shorten it.';
  }
  if (appliesTo.trim() !== '' && cleanMemberText(appliesTo) === '') {
    problems.appliesTo = 'Clear “Applies to”, or write what the rule is for.';
  } else if (!trimmedFitsBytes(appliesTo, MAX_PROPOSAL_SCOPE_BYTES)) {
    problems.appliesTo = '“Applies to” is too long. Shorten it.';
  }
  return problems;
}

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
/** The least share of yes and no votes a measure needs (ADR-0023). */
const LEAST_APPROVAL_PCT = 67;

export function StartProposal({navigation, route}: MainStackScreenProps<'StartProposal'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const submit = useSubmitProposal();
  const charter = useCharter();
  const identity = useIdentity();
  const reputation = useReputation();
  const measure = route.params?.measure === true;
  const [draft, setDraft, sendDraft] = useDraft(measure ? MEASURE_DRAFT : PROPOSAL_DRAFT, EMPTY);
  const emergencies = useEmergencies();
  const sent = useUnansweredProposals()(measure ? 'measure' : 'rule');
  // Sent once with no answer: the same words and end go again, whatever has
  // changed since. Another end would make it a second proposal.
  const words = trimmedDraft(draft);
  const sameWords = sent.filter(
    t => t.title === words.title && t.body === words.body && t.appliesTo === words.appliesTo,
  );
  const resend = sameWords.some(t => t.endsAt === words.endsAt);
  // Asked again at the press: time passes while a measure is written.
  const endsNow = () => {
    const first = stillInForce(emergencies.data)[0];
    return first === undefined ? [] : measureEnds(Date.now() / 1000, first.scheduled_expiry);
  };
  const inForce = stillInForce(emergencies.data);
  const ends = endsNow();
  // Every end sent with these words stays offered, whatever is selected now.
  const sentEnds = sameWords.flatMap(t => (t.endsAt === undefined ? [] : [t.endsAt]));
  const sentLabels = new Set(sentEnds.map(deadlineLabel));
  const offered = [
    ...sentEnds,
    ...ends.filter(end => !sentLabels.has(deadlineLabel(end))),
  ].sort((a, b) => a - b);
  const [reviewing, setReviewing] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);

  const set = (field: TextField) => (value: string) => {
    setDraft({...draft, [field]: value});
    setProblems({...problems, [field]: undefined});
  };

  const check = () => {
    const found = problemsWith(draft);
    if (measure && !resend && (draft.endsAt === undefined || !endsNow().includes(draft.endsAt))) {
      found.endsAt = 'Choose when it ends.';
    }
    setProblems(found);
    setFailed(null);
    const fine = Object.keys(found).length === 0;
    setReviewing(fine);
    return fine;
  };

  async function send() {
    if (!check()) {
      return;
    }
    setBusy(true);
    const result = await sendDraft(() => submit(draft));
    // The member may have left while it was being sent.
    if (result.ok && navigation.isFocused()) {
      navigation.replace('GovProposalDetail', {proposalId: result.proposalId});
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setFailed(result.failure);
    }
  }

  const bootstrap = identity.data?.bootstrap;
  const rules = charter.data;
  const terms =
    rules?.published === true && bootstrap !== undefined
      ? {
          cosigners: cosignersNeeded({
            charterThreshold: rules.cosign_threshold,
            founders: rules.founders,
            ownAddress: identity.data?.address,
            ownEstablished: reputation.data && reputation.data.band !== 'New',
            inGrace: bootstrap.inGrace,
            established: bootstrap.established,
          }),
          open: rules.deliberation_window_days,
          delay: rules.implementation_delay_days,
        }
      : undefined;
  const scope = measure ? '' : draft.appliesTo.trim();
  const approval = Math.max(rules?.emergency_threshold_pct ?? 0, LEAST_APPROVAL_PCT);
  // Why a measure cannot be written now, if it cannot.
  const noMeasure = !measure || resend ? null : emergencies.data === undefined ? (
    emergencies.error === null ? (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          Reading from your station…
        </Text>
      </Card>
    ) : (
      <EmergencyReadProblem error={emergencies.error} />
    )
  ) : inForce.length === 0 ? (
    <>
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          No emergency is in force, so this can’t be decided faster.
        </Text>
      </Card>
      {sent.length > 0 && (
        <Button
          variant="secondary"
          fullWidth
          onPress={() => {
            setDraft(sent[sent.length - 1]);
            setReviewing(false);
          }}>
          Bring back what was sent
        </Button>
      )}
    </>
  ) : null;

  const why = failed !== null && (
    <Banner variant="danger" title={failureTitle(failed.outcome, 'propose')}>
      <FailureNotice failure={failed} action="propose" />
    </Banner>
  );

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}>
      <ScreenHeader
        title={
          reviewing ? 'Check your proposal' : measure ? 'Propose a measure' : 'Start a proposal'
        }
        onBack={() => (reviewing ? setReviewing(false) : navigation.goBack())}
      />

      {noMeasure !== null ? (
        <>
          {why}
          {noMeasure}
        </>
      ) : !reviewing ? (
        <>
          <Field
            label="Title"
            value={draft.title}
            onChangeText={set('title')}
            error={problems.title}
          />
          <Field
            label="Text"
            multiline
            value={draft.body}
            onChangeText={set('body')}
            error={problems.body}
          />
          {measure ? (
            <View style={{gap: theme.spacing.xs}}>
              <Text variant="label" color={theme.colors.text}>
                Ends
              </Text>
              <View style={[styles.ends, {gap: theme.spacing.xs}]}>
                {offered.map(end => (
                  <Pressable
                    key={end}
                    accessibilityRole="radio"
                    accessibilityState={{selected: draft.endsAt === end}}
                    accessibilityLabel={deadlineLabel(end)}
                    onPress={() => {
                      setDraft({...draft, endsAt: end});
                      setProblems({...problems, endsAt: undefined});
                    }}
                    style={[
                      styles.end,
                      {
                        padding: theme.spacing.sm,
                        borderRadius: theme.radius.sm,
                        borderColor:
                          draft.endsAt === end ? theme.colors.primary : theme.colors.border,
                      },
                    ]}>
                    <Text variant="label" color={theme.colors.text}>
                      {deadlineLabel(end)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {problems.endsAt !== undefined && (
                <Text variant="caption" color={theme.colors.danger}>
                  {problems.endsAt}
                </Text>
              )}
            </View>
          ) : (
            <Field
              label="Applies to (optional)"
              hint="Leave empty for a rule for the whole community."
              value={draft.appliesTo}
              onChangeText={set('appliesTo')}
              error={problems.appliesTo}
            />
          )}
          <Button variant="primary" size="lg" fullWidth onPress={check}>
            Review
          </Button>
        </>
      ) : (
        <>
          <Card style={{gap: theme.spacing.sm}}>
            <Badge variant="neutral" size="sm">
              {kindLabel(
                measure ? 'emergency' : scope === '' ? 'statute' : 'administrative_rule',
              )}
            </Badge>
            <Text variant="headingMedium" color={theme.colors.text}>
              {cleanMemberText(draft.title)}
            </Text>
            {scope !== '' && (
              <Text variant="caption" color={theme.colors.textMuted}>
                Applies to: {isolateMemberText(scope)}
              </Text>
            )}
            <Text variant="body" color={theme.colors.text}>
              {cleanMemberLines(draft.body)}
            </Text>
          </Card>

          {terms === undefined ? (
            <Card>
              <Text variant="body" color={theme.colors.textSecondary}>
                Reading the community’s rules from your station…
              </Text>
            </Card>
          ) : (
            <Card style={{gap: theme.spacing.sm}}>
              <Text variant="body" color={theme.colors.text}>
                It needs {terms.cosigners} before voting opens.
              </Text>
              {measure ? (
                <>
                  <Text variant="body" color={theme.colors.text}>
                    Co-signing and voting close at least a day after you send it.
                  </Text>
                  <Text variant="body" color={theme.colors.text}>
                    If it passes, it is in force from then until {deadlineLabel(draft.endsAt!)}.
                  </Text>
                  <Text variant="body" color={theme.colors.text}>
                    At least half of the people who can vote must take part, or more if your charter
                    says so, and {approval === LEAST_APPROVAL_PCT ? 'two thirds' : `${approval}%`} of
                    the yes and no votes must be yes.
                  </Text>
                </>
              ) : (
                <>
                  <Text variant="body" color={theme.colors.text}>
                    It stays open for {days(terms.open)}.
                  </Text>
                  <Text variant="body" color={theme.colors.text}>
                    If it passes, it starts {days(terms.delay)} after voting closes.
                  </Text>
                </>
              )}
              <Text variant="body" color={theme.colors.text}>
                You can’t take it back.
              </Text>
            </Card>
          )}

          {why}

          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={busy}
            disabled={terms === undefined}
            onPress={send}>
            Sign and send
          </Button>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  ends: {flexDirection: 'row', flexWrap: 'wrap'},
  end: {borderWidth: 1},
});
