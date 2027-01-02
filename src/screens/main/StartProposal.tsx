/**
 * Start a proposal: write a rule, see it as the others will, and sign it. What
 * is typed is kept in memory across an app lock (see `ledger/drafts`).
 */
import {useState} from 'react';
import {ScrollView} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Badge, Banner, Button, Card, Field, ScreenHeader, Text} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {
  PROPOSAL_DRAFT,
  useCharter,
  useDraft,
  useIdentity,
  useReputation,
  useSubmitProposal,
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
import type {ProposalDraft} from '../../wallet/governance';
import {cosignersNeeded, kindLabel} from './governanceDisplay';

const EMPTY: ProposalDraft = {title: '', body: '', appliesTo: ''};

type Problems = Partial<Record<keyof ProposalDraft, string>>;

/** What the station would not take, counted as it counts. */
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
  if (!trimmedFitsBytes(appliesTo, MAX_PROPOSAL_SCOPE_BYTES)) {
    problems.appliesTo = '“Applies to” is too long. Shorten it.';
  }
  return problems;
}

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

export function StartProposal({navigation}: MainStackScreenProps<'StartProposal'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const submit = useSubmitProposal();
  const charter = useCharter();
  const identity = useIdentity();
  const reputation = useReputation();
  const [draft, setDraft] = useDraft(PROPOSAL_DRAFT, EMPTY);
  const [reviewing, setReviewing] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);

  const set = (field: keyof ProposalDraft) => (value: string) => {
    setDraft({...draft, [field]: value});
    setProblems({...problems, [field]: undefined});
  };

  const review = () => {
    const found = problemsWith(draft);
    setProblems(found);
    setFailed(null);
    setReviewing(Object.keys(found).length === 0);
  };

  async function send() {
    setBusy(true);
    setFailed(null);
    const result = await submit(draft);
    setBusy(false);
    if (result.ok) {
      navigation.replace('GovProposalDetail', {proposalId: result.proposalId});
    } else {
      setFailed(result.failure);
    }
  }

  const bootstrap = identity.data?.bootstrap;
  const rules = charter.data;
  // Without these the screen could not say what signing does.
  const terms =
    rules?.published === true && bootstrap !== undefined
      ? {
          cosigners: cosignersNeeded({
            charterThreshold: rules.cosign_threshold,
            founders: rules.founders,
            ownAddress: identity.data?.address,
            ownEstablished: reputation.data !== undefined && reputation.data.band !== 'New',
            inGrace: bootstrap.inGrace,
            established: bootstrap.established,
          }),
          open: rules.deliberation_window_days,
          delay: rules.implementation_delay_days,
        }
      : undefined;
  const scope = draft.appliesTo.trim();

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
        title={reviewing ? 'Check your proposal' : 'Start a proposal'}
        onBack={() => (reviewing ? setReviewing(false) : navigation.goBack())}
      />

      {!reviewing ? (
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
          <Field
            label="Applies to (optional)"
            hint="Leave empty for a rule for the whole community."
            value={draft.appliesTo}
            onChangeText={set('appliesTo')}
            error={problems.appliesTo}
          />
          <Button variant="primary" size="lg" fullWidth onPress={review}>
            Review
          </Button>
        </>
      ) : (
        <>
          <Card style={{gap: theme.spacing.sm}}>
            <Badge variant="neutral" size="sm">
              {kindLabel(scope === '' ? 'statute' : 'administrative_rule')}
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
              <Text variant="body" color={theme.colors.text}>
                It stays open for {days(terms.open)}.
              </Text>
              <Text variant="body" color={theme.colors.text}>
                If it passes, it starts {days(terms.delay)} after voting closes.
              </Text>
              <Text variant="body" color={theme.colors.text}>
                You can’t take it back.
              </Text>
            </Card>
          )}

          {failed !== null && (
            <Banner variant="danger" title={failureTitle(failed.outcome, 'propose')}>
              <FailureNotice failure={failed} action="propose" />
            </Banner>
          )}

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
