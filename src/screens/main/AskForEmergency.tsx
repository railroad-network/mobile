/**
 * Ask for an emergency. What already waits or is in force comes first, so that
 * two people do not ask for one flood; then the request, and what signing it
 * does and does not do.
 */
import {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Banner, Button, Card, Field, ScreenHeader, Text} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {
  EMERGENCY_DRAFT,
  useCharter,
  useDeclareEmergency,
  useDraft,
  useEmergencies,
} from '../../ledger';
import type {MainStackScreenProps} from '../../navigation/types';
import {cleanMemberLines, cleanMemberText, isolateMemberText} from '../../text/memberText';
import {
  MAX_EMERGENCY_REASON_BYTES,
  MAX_EMERGENCY_SCOPE_BYTES,
  trimmedFitsBytes,
} from '../../text/stationLimits';
import {useTheme} from '../../theme';
import {
  besideThose,
  days,
  DeclarationWords,
  EmergencyReadProblem,
  NotACallForHelp,
  stillInForce,
} from './emergencyDisplay';
import {useVoter} from './useVoter';

const DAY = 86400;
const EMPTY = {reason: '', scope: '', days: 3};
/** The station takes from one day to seven. */
const LENGTHS = [1, 2, 3, 4, 5, 6, 7];

type Draft = typeof EMPTY;
type Problems = {reason?: string; scope?: string};

function problemsWith({reason, scope}: Draft): Problems {
  const problems: Problems = {};
  if (cleanMemberText(reason) === '') {
    problems.reason = 'Say what is happening.';
  } else if (!trimmedFitsBytes(reason, MAX_EMERGENCY_REASON_BYTES)) {
    problems.reason = 'Too long. Shorten it.';
  }
  if (cleanMemberText(scope) === '') {
    problems.scope = 'Say what it is about.';
  } else if (!trimmedFitsBytes(scope, MAX_EMERGENCY_SCOPE_BYTES)) {
    problems.scope = 'Too long. Shorten it.';
  }
  return problems;
}

export function AskForEmergency({navigation}: MainStackScreenProps<'AskForEmergency'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const emergencies = useEmergencies();
  const charter = useCharter();
  const voter = useVoter();
  const declare = useDeclareEmergency();
  const [draft, setDraft, sendDraft] = useDraft(EMERGENCY_DRAFT, EMPTY);
  /** What the member has looked at and still wants to ask beside. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);

  const {data, error} = emergencies;
  const rules = charter.data;
  const inForce = stillInForce(data);
  const open = [...inForce, ...(data?.waiting_declarations ?? [])].map(e => e.declaration_hash);
  const unseen = open.some(id => !seen.has(id));
  const beside = besideThose(inForce, draft.days * DAY);
  // After a lost answer the new entry in the list may be the member's own.
  const mayHaveGone = failed?.outcome === 'unknown' || failed?.outcome === 'earlier-unknown';
  const lookingFirst = unseen && !busy && !mayHaveGone;

  const set = (field: 'reason' | 'scope') => (value: string) => {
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
    const result = await sendDraft(() =>
      declare({
        communityId: rules!.community_id,
        reason: draft.reason,
        scope: draft.scope,
        durationSecs: draft.days * DAY,
      }),
    );
    // The member may have left while it was being sent.
    if (result.ok && navigation.isFocused()) {
      navigation.goBack();
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setFailed(result.failure);
    }
  }

  // Above whatever is shown next, since a failed send can change which that is.
  const why = failed !== null && (
    <Banner variant="danger" title={failureTitle(failed.outcome, 'declare-emergency')}>
      <FailureNotice failure={failed} action="declare-emergency" />
    </Banner>
  );

  function step() {
    if (data === undefined) {
      return error !== null ? null : (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            Reading from your station…
          </Text>
        </Card>
      );
    }
    if (voter !== 'yes') {
      return (
        <Text variant="body" color={theme.colors.textSecondary}>
          {voter === 'no'
            ? 'Only members who can vote here can ask for an emergency.'
            : 'Reading the community’s rules from your station…'}
        </Text>
      );
    }
    if (lookingFirst) {
      return (
        <>
          {why}
          <Text variant="body" color={theme.colors.text}>
            Look at these first, so that two people don’t ask for the same thing.
          </Text>
          {inForce.map(e => (
            <Card key={e.declaration_hash} style={{gap: theme.spacing.xs}}>
              <Text variant="label" color={theme.colors.text}>
                In force
              </Text>
              <DeclarationWords id={e.declaration_hash} />
            </Card>
          ))}
          {data.waiting_declarations.map(w => (
            <Card key={w.declaration_hash} style={{gap: theme.spacing.xs}}>
              <Text variant="label" color={theme.colors.text}>
                {w.signed} of {w.needed} have signed
              </Text>
              <DeclarationWords id={w.declaration_hash} />
            </Card>
          ))}
          <Button variant="primary" size="lg" fullWidth onPress={() => navigation.goBack()}>
            Go back to these
          </Button>
          <Button variant="secondary" fullWidth onPress={() => setSeen(new Set(open))}>
            Ask for a different one
          </Button>
        </>
      );
    }
    if (!reviewing) {
      return (
        <>
          <Field
            label="What is happening"
            multiline
            value={draft.reason}
            onChangeText={set('reason')}
            error={problems.reason}
          />
          <Field
            label="What it is about"
            hint="For example: water, fire, power."
            value={draft.scope}
            onChangeText={set('scope')}
            error={problems.scope}
          />
          <View style={{gap: theme.spacing.xs}}>
            <Text variant="label" color={theme.colors.text}>
              How long
            </Text>
            <View style={[styles.lengths, {gap: theme.spacing.xs}]}>
              {LENGTHS.map(n => (
                <Pressable
                  key={n}
                  accessibilityRole="radio"
                  accessibilityState={{selected: draft.days === n}}
                  accessibilityLabel={days(n * DAY)}
                  onPress={() => setDraft({...draft, days: n})}
                  style={[
                    styles.length,
                    {
                      paddingVertical: theme.spacing.sm,
                      paddingHorizontal: theme.spacing.md,
                      borderRadius: theme.radius.sm,
                      borderColor: draft.days === n ? theme.colors.primary : theme.colors.border,
                    },
                  ]}>
                  <Text variant="label" color={theme.colors.text}>
                    {days(n * DAY)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <Button variant="primary" size="lg" fullWidth onPress={review}>
            Review
          </Button>
        </>
      );
    }
    return (
      <>
        <Card style={{gap: theme.spacing.sm}}>
          <Text variant="body" color={theme.colors.text}>
            {cleanMemberLines(draft.reason)}
          </Text>
          <Text variant="caption" color={theme.colors.textSecondary}>
            About: {isolateMemberText(draft.scope)}
          </Text>
        </Card>
        <Card style={{gap: theme.spacing.sm}}>
          {[
            'While it is in force the charter can’t be changed, and a measure about it can be decided faster.',
            'A decision still takes at least a day.',
            'Nothing here moves money.',
            'A rehearsal counts as a real one.',
            'It takes force once at least two thirds of the people who can vote have signed, you included. Others have 7 days to sign.',
            `It ends by itself after ${days(draft.days * DAY)}, or sooner if enough sign to end it.`,
            'You can’t take it back.',
          ].map(line => (
            <Text key={line} variant="body" color={theme.colors.text}>
              {line}
            </Text>
          ))}
          {beside !== undefined && (
            <Text variant="body" color={theme.colors.text}>
              {beside}
            </Text>
          )}
        </Card>
        {why}
        <Button variant="primary" size="lg" fullWidth loading={busy} onPress={send}>
          Sign and ask
        </Button>
      </>
    );
  }

  return (
    <ScrollView
      // Each step starts at its top, where it says that nobody is called.
      key={lookingFirst ? 'first' : reviewing ? 'review' : 'form'}
      style={{backgroundColor: theme.colors.bg}}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}>
      <ScreenHeader
        title="Ask for an emergency"
        onBack={() => (reviewing ? setReviewing(false) : navigation.goBack())}
      />
      <NotACallForHelp />
      {error !== null && <EmergencyReadProblem error={error} />}
      {step()}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  lengths: {flexDirection: 'row', flexWrap: 'wrap'},
  length: {borderWidth: 1},
});
