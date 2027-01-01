/**
 * One equivocation case (ADR-0025). The top card is the station-signed record
 * the phone fetched and opened through the core: who is accused, on what
 * basis, and the subject-signed evidence. The station keeps that record from a
 * member with no part in the case (ADR-0044 §4), and the card then says so and
 * gives the station's word for who and why. Below it are this member's own
 * seat and the round's window, read from the station's view.
 *
 * - **A seated juror whose ballot is awaited →** picks confirm or overturn,
 *   then casts it on a second tap. A ballot is final.
 * - **Any member but the subject, once a round has lapsed →** can ask for a
 *   new jury. Whether they may is the station's call.
 * - **The subject, or anyone else →** read-only.
 *
 * A ballot signs over the opened record's id, so it is offered only once that
 * record has opened. A re-seat is also offered where the record is kept from
 * the member. `round` comes from the view, and the station refuses a ballot or
 * re-seat in the wrong round. While the view's read is failing nothing of an
 * earlier one is on screen.
 */
import {useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {UseQueryResult} from '@tanstack/react-query';

import {Badge, Banner, Button, Card, Countdown, ScreenHeader, Text} from '../../components';
import {
  formatCommons,
  relativeTime,
  shortAddress,
  useCastEquivocationBallot,
  useEquivocationCase,
  useIdentity,
  useMyCases,
  useReseatEquivocation,
  useVerifiedEquivocation,
} from '../../ledger';
import {
  READ_REPLICA,
  StationClientError,
  type EquivocationCaseView,
} from '../../network/StationClient';
import type {MainStackScreenProps} from '../../navigation/types';
import {FailureNotice} from '../../components/FailureNotice';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import {failureTitle} from '../../errors/copy';
import {isUnknownId, type Failure} from '../../errors/failure';
import {useTheme, type Theme} from '../../theme';
import {ruleByLine} from './caseCopy';
import {disputeCopy} from './disputeCopy';
import type {EquivocationDecision} from '../../wallet/dispute';
import type {VerifiedEquivocation} from '../../wallet/verifiedRecord';
import {
  BASIS_LABEL,
  equivocationCopy as copy,
  evidenceKindLabel,
  NOT_VOTED,
  RESOLUTION_BADGE,
  SEAT_BADGE,
} from './equivocationDisplay';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';

export function EquivocationCase({route, navigation}: MainStackScreenProps<'EquivocationCase'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {caseId} = route.params;
  const view = useEquivocationCase(caseId);
  const verified = useVerifiedEquivocation(caseId);
  const ownAddress = useIdentity().data?.address;
  const cases = useMyCases();
  const card = cases.isError ? undefined : cases.data?.cards.find(c => c.case_id === caseId);
  // A station that withholds seats also withholds evidence (ADR-0044), and says
  // of a record it withholds what it says of an unknown id.
  const keptPrivate = view.data?.votes_hidden === true && isUnknownId(verified.error);

  const stale = view.isError && view.data !== undefined;

  // While the screen stays open a refusal is not asked again by itself. Ask
  // once more when a round seats this member.
  const seated = view.data?.panel.some(s => s.juror === ownAddress) === true;
  const round = view.data?.round;
  const askedIn = useRef<number>(undefined);
  useEffect(() => {
    if (seated && keptPrivate && askedIn.current !== round) {
      askedIn.current = round;
      verified.refetch();
    }
  });

  return (
    <ScrollView
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}>
      <ScreenHeader title="Equivocation case" onBack={() => navigation.goBack()} />

      {/* Hidden and not removed, so that a read that fails for a moment loses
          nothing picked, or said about a try with no answer. */}
      <View style={stale ? styles.hidden : {gap: theme.spacing.lg}}>
        {view.data !== undefined && (
          <View style={styles.badges}>
            <Badge variant={RESOLUTION_BADGE[view.data.resolution].variant} size="sm">
              {RESOLUTION_BADGE[view.data.resolution].label}
            </Badge>
            <Text variant="caption" color={theme.colors.textMuted}>
              round {view.data.round}
            </Text>
          </View>
        )}

        {keptPrivate && view.data !== undefined ? (
          <PrivateRecord theme={theme} view={view.data} />
        ) : (
          <CaseRecord theme={theme} verified={verified} />
        )}

        {view.data === undefined ? (
          !view.isError && (
            <Card>
              <Text variant="body" color={theme.colors.textSecondary}>
                Reading the case from the station…
              </Text>
            </Card>
          )
        ) : (
          <>
            <Panel theme={theme} view={view.data} ownAddress={ownAddress} />
            {(!verified.isError || keptPrivate) && (
              <CaseAction
                key={view.data.round}
                theme={theme}
                caseId={caseId}
                view={view.data}
                verified={verified.data}
                keptPrivate={keptPrivate}
                ownAddress={ownAddress}
                dueLine={card === undefined ? undefined : ruleByLine(card)}
                onActed={() => view.refetch()}
              />
            )}
          </>
        )}
      </View>

      {view.isError && (
        <LoadErrorCard
          error={view.error}
          recordNoun="case"
          missing={copy.noCase}
          offline={copy.offline}
        />
      )}
    </ScrollView>
  );
}

/** The opened record, or why there is none. Nothing here comes from station JSON. */
function CaseRecord({
  theme,
  verified,
}: {
  theme: Theme;
  verified: UseQueryResult<VerifiedEquivocation>;
}) {
  if (verified.isError) {
    // A replica cannot tell who may see a case; the card below says so.
    const {error} = verified;
    return error instanceof StationClientError && error.code === READ_REPLICA ? null : (
      <UnverifiedRecordBanner error={error} />
    );
  }
  const v = verified.data;
  if (v === undefined) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          Checking the signed record…
        </Text>
      </Card>
    );
  }
  const rows: [string, string][] = [
    ['Basis', BASIS_LABEL[v.basis]],
    ...(v.certId !== undefined ? [['Certificate', `${v.certId.slice(0, 16)}…`] as [string, string]] : []),
    ...(v.position !== undefined ? [['Position', `#${v.position}`] as [string, string]] : []),
    ['Recorded', relativeTime(v.recordedAt)],
  ];
  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        What this case is about
      </Text>
      <View style={styles.subject}>
        <Text variant="caption" color={theme.colors.textMuted}>
          Accused member
        </Text>
        <Text variant="mono" color={theme.colors.text} selectable>
          {v.subject}
        </Text>
      </View>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.metaRow}>
          <Text variant="body" color={theme.colors.textSecondary}>
            {label}
          </Text>
          <Text variant="body" color={theme.colors.text} style={styles.metaValue}>
            {value}
          </Text>
        </View>
      ))}
      {v.basis === 'cert_overspend' && (
        <Text variant="caption" color={theme.colors.textMuted}>
          The app checked that the accused signed each spend below. It can’t check
          the certificate’s cap: only the certificate shows it, and the app doesn’t
          have it.
        </Text>
      )}
      <Text variant="label" color={theme.colors.text}>
        Evidence
      </Text>
      {v.evidence.map((e, i) => (
        <View key={i} style={styles.evidence}>
          <Text variant="body" color={theme.colors.text}>
            {e.recordKind !== undefined
              ? `${evidenceKindLabel(e.kind)} · ${evidenceKindLabel(e.recordKind)}`
              : evidenceKindLabel(e.kind)}
            {e.amountCenti !== undefined ? ` · ${formatCommons(e.amountCenti)}` : ''}
          </Text>
          {e.receiver !== undefined && (
            <Text variant="caption" color={theme.colors.textMuted}>
              to {shortAddress(e.receiver)}
            </Text>
          )}
          {e.recordSigner !== undefined && e.recordSigner !== v.subject && (
            <Text variant="caption" color={theme.colors.warning}>
              The record it carries was signed by {shortAddress(e.recordSigner)}, not the
              accused.
            </Text>
          )}
        </View>
      ))}
    </Card>
  );
}

function PrivateRecord({theme, view}: {theme: Theme; view: EquivocationCaseView}) {
  return (
    <Card style={{gap: theme.spacing.sm}}>
      <Text variant="label" color={theme.colors.text}>
        {copy.private.heading}
      </Text>
      <Text variant="body" color={theme.colors.textSecondary}>
        {copy.private.detail}
      </Text>
      <View style={styles.subject}>
        <Text variant="caption" color={theme.colors.textMuted}>
          {copy.accused}
        </Text>
        <Text variant="mono" color={theme.colors.text} selectable>
          {view.subject}
        </Text>
      </View>
      <View style={styles.metaRow}>
        <Text variant="body" color={theme.colors.textSecondary}>
          {copy.basis}
        </Text>
        <Text variant="body" color={theme.colors.text} style={styles.metaValue}>
          {BASIS_LABEL[view.basis]}
        </Text>
      </View>
    </Card>
  );
}

/** This member's seat and, while the round sits, its window. */
function Panel({
  theme,
  view,
  ownAddress,
}: {
  theme: Theme;
  view: EquivocationCaseView;
  ownAddress: string | undefined;
}) {
  // A station of the older rules sends the whole jury. No other juror is named.
  const seat = view.panel.find(s => s.juror === ownAddress);
  const seatBadge =
    seat === undefined
      ? undefined
      : seat.verdict === 'awaiting' && view.resolution !== 'pending'
        ? NOT_VOTED
        : SEAT_BADGE[seat.verdict];
  return (
    <>
      <Card style={{gap: theme.spacing.sm}}>
        <Text variant="label" color={theme.colors.text}>
          The jury
        </Text>
        <Text variant="body" color={theme.colors.textSecondary}>
          {view.panel.length === 0 && view.votes_hidden !== true
            ? copy.noJurors
            : copy.othersNotShown}
        </Text>
        {seatBadge !== undefined && (
          <View style={styles.metaRow}>
            <Text variant="body" color={theme.colors.text}>
              You
            </Text>
            <Badge variant={seatBadge.variant} size="sm">
              {seatBadge.label}
            </Badge>
          </View>
        )}
      </Card>
      {view.resolution === 'pending' && (
        <Card style={styles.metaRow}>
          <Text variant="body" color={theme.colors.textSecondary}>
            Round closes in
          </Text>
          <Countdown until={view.round_closes_at} color={theme.colors.text} expiredLabel="closing" />
        </Card>
      )}
    </>
  );
}

const DECISIONS: readonly {decision: EquivocationDecision; label: string; hint: string}[] = [
  {decision: 'confirm', label: 'Confirm', hint: 'The evidence holds; the penalty stands.'},
  {
    decision: 'overturn',
    label: 'Overturn',
    hint: 'The evidence doesn’t hold (for example a fork from a restored wallet); lift the penalty.',
  },
];

type Ballot =
  | {step: 'idle'}
  | {step: 'chosen'; decision: EquivocationDecision; failure?: Failure}
  | {step: 'sending'; decision: EquivocationDecision}
  | {step: 'sent'};

type Reseat = {step: 'idle'; failure?: Failure} | {step: 'sending'} | {step: 'sent'};

/**
 * The viewer's action, if any. `verified` is undefined while the record is
 * still being opened, and where it is `keptPrivate`. A ballot waits for it; a
 * re-seat does not wait for a record this member will never be shown.
 */
function CaseAction({
  theme,
  caseId,
  view,
  verified,
  keptPrivate,
  ownAddress,
  dueLine,
  onActed,
}: {
  theme: Theme;
  caseId: string;
  view: EquivocationCaseView;
  verified: VerifiedEquivocation | undefined;
  keptPrivate: boolean;
  ownAddress: string | undefined;
  dueLine: string | undefined;
  onActed: () => void;
}) {
  const cast = useCastEquivocationBallot();
  const reseat = useReseatEquivocation();
  const [ballot, setBallot] = useState<Ballot>({step: 'idle'});
  const [reseating, setReseating] = useState<Reseat>({step: 'idle'});

  if (ownAddress === undefined || ownAddress === verified?.subject || ownAddress === view.subject) {
    return null;
  }
  const seat = view.panel.find(s => s.juror === ownAddress);

  if (ballot.step === 'sent' || (seat !== undefined && seat.verdict !== 'awaiting')) {
    return (
      <Banner variant="success" title="Ballot cast">
        Your ballot is recorded. It can’t be changed.
      </Banner>
    );
  }

  if (view.resolution === 'pending' && seat?.verdict === 'awaiting') {
    const chosen = ballot.step === 'idle' ? null : ballot.decision;
    const send = async (v: VerifiedEquivocation, decision: EquivocationDecision) => {
      setBallot({step: 'sending', decision});
      const result = await cast(v, view.round, decision);
      if (result.ok) {
        setBallot({step: 'sent'});
        onActed();
        return;
      }
      setBallot({step: 'chosen', decision, failure: result.failure});
    };
    return (
      <View style={{gap: theme.spacing.sm}}>
        {ballot.step === 'chosen' && ballot.failure !== undefined && (
          <Banner variant="danger" title={failureTitle(ballot.failure.outcome, 'case-ballot')}>
            <FailureNotice failure={ballot.failure} action="case-ballot" />
          </Banner>
        )}
        <Text variant="label" color={theme.colors.text}>
          You’ve been drawn onto the jury
        </Text>
        <Text variant="body" color={theme.colors.text}>
          {dueLine === undefined ? copy.byLot : `${copy.byLot} ${dueLine}`}
        </Text>
        <Text variant="caption" color={theme.colors.textMuted}>
          Weigh the evidence above, then rule. A ballot is final. {disputeCopy.operatorSees}
        </Text>
        {DECISIONS.map(d => (
          <View key={d.decision} style={styles.choice}>
            <Button
              variant={chosen === d.decision ? 'primary' : 'secondary'}
              size="md"
              fullWidth
              disabled={verified === undefined || ballot.step === 'sending'}
              onPress={() => setBallot({step: 'chosen', decision: d.decision})}>
              {d.label}
            </Button>
            <Text variant="caption" color={theme.colors.textMuted}>
              {d.hint}
            </Text>
          </View>
        ))}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={ballot.step === 'sending'}
          disabled={chosen === null || verified === undefined}
          onPress={() => verified !== undefined && chosen !== null && send(verified, chosen)}>
          {chosen === null
            ? 'Pick a ruling'
            : `Cast “${DECISIONS.find(d => d.decision === chosen)!.label}”`}
        </Button>
      </View>
    );
  }

  if (reseating.step === 'sent') {
    return (
      <Banner variant="success" title="A new jury is being seated">
        The case opens its next round. Jurors are drawn by the station.
      </Banner>
    );
  }

  const nextRound = view.next_reseat_round;
  if (view.resolution === 'lapsed' && nextRound !== null) {
    const send = async () => {
      setReseating({step: 'sending'});
      const result = await reseat(caseId, nextRound);
      if (result.ok) {
        setReseating({step: 'sent'});
        onActed();
        return;
      }
      setReseating({step: 'idle', failure: result.failure});
    };
    return (
      <View style={{gap: theme.spacing.sm}}>
        {reseating.step === 'idle' && reseating.failure !== undefined && (
          <Banner variant="danger" title={failureTitle(reseating.failure.outcome, 'reseat')}>
            <FailureNotice failure={reseating.failure} action="reseat" />
          </Banner>
        )}
        <Text variant="label" color={theme.colors.text}>
          This round closed without a ruling
        </Text>
        <Text variant="caption" color={theme.colors.textMuted}>
          The penalty stands until a jury rules. Any established member other than
          the accused can ask for a new jury.
        </Text>
        {keptPrivate && (
          <Text variant="caption" color={theme.colors.textMuted}>
            {copy.reseatUnseen}
          </Text>
        )}
        <Button
          variant="secondary"
          size="lg"
          fullWidth
          loading={reseating.step === 'sending'}
          disabled={verified === undefined && !keptPrivate}
          onPress={send}>
          Seat a new jury
        </Button>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  badges: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center'},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  metaValue: {flexShrink: 1, textAlign: 'right'},
  subject: {gap: 2},
  evidence: {gap: 2},
  choice: {gap: 4},
  hidden: {display: 'none'},
});
