/**
 * Emergencies: what is in force, what still wants signatures, and the ways to
 * sign, to ask for one and to end one. While a request waits it says how many
 * have signed and not who (ADR-0056).
 */
import {useEffect, useRef, useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Banner, Button, Card, ScreenHeader, Text} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {failureTitle, type Action} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {
  deadlineLabel,
  shortAddress,
  useAskToEnd,
  useEmergencies,
  useIdentity,
  useSignDeclaration,
  useSignEnding,
  useVerifiedDeclaration,
  useVerifiedEnding,
  type WriteResult,
} from '../../ledger';
import type {MainStackScreenProps} from '../../navigation/types';
import type {
  StationEmergency,
  StationWaitingDeclaration,
  StationWaitingEnding,
} from '../../network/StationClient';
import {useTheme} from '../../theme';
import {RecordUnverifiedError} from '../../wallet/verifiedRecord';
import {
  besideThose,
  days,
  DeclarationWords,
  EmergencyReadProblem,
  NotACallForHelp,
  stillInForce,
} from './emergencyDisplay';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';
import {useVoter} from './useVoter';

export function Emergencies({navigation}: MainStackScreenProps<'Emergencies'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {data, error} = useEmergencies();
  const voter = useVoter();
  const own = useIdentity().data?.address;
  const name = (address: string) => (address === own ? 'you' : shortAddress(address));
  const inForce = stillInForce(data);
  const waits = (data?.waiting_declarations.length ?? 0) > 0;
  const asked = data?.waiting_declarations.filter(w => w.author === own).length ?? 0;
  const scroll = useRef<ScrollView>(null);
  // Coming back from asking, the list is still where the member left it.
  useEffect(() => scroll.current?.scrollTo({y: 0, animated: false}), [asked]);
  // Kept here: the request it is about leaves the list, and its card with it.
  const [gone, setGone] = useState<Failure | null>(null);

  return (
    <ScrollView
      ref={scroll}
      style={{backgroundColor: theme.colors.bg}}
      contentContainerStyle={{
        paddingTop: insets.top + theme.spacing.sm,
        paddingHorizontal: theme.spacing.lg,
        paddingBottom: insets.bottom + theme.spacing.xl,
        gap: theme.spacing.lg,
      }}>
      <ScreenHeader title="Emergencies" onBack={() => navigation.goBack()} />
      {waits && <NotACallForHelp />}

      {error !== null && <EmergencyReadProblem error={error} />}
      {data === undefined && error === null && (
        <Card>
          <Text variant="body" color={theme.colors.textSecondary}>
            Reading from your station…
          </Text>
        </Card>
      )}

      {gone !== null && (
        <Banner variant="danger" title={failureTitle(gone.outcome, 'sign-emergency')}>
          <FailureNotice failure={gone} action="sign-emergency" />
        </Banner>
      )}

      {data !== undefined && (
        <>
          {inForce.length > 0 && (
            <View style={{gap: theme.spacing.sm}}>
              <Text variant="label" color={theme.colors.textSecondary}>
                In force
              </Text>
              {inForce.map((e, i) => (
                <InForce
                  key={e.declaration_hash}
                  emergency={e}
                  ending={data.waiting_endings.find(
                    w => w.declaration_hash === e.declaration_hash,
                  )}
                  first={i === 0}
                  voter={voter === 'yes'}
                  name={name}
                />
              ))}
              {inForce.length > 1 && (
                <Text variant="body" color={theme.colors.text}>
                  Ending one leaves the {inForce.length === 2 ? 'other' : 'others'} in force.
                </Text>
              )}
              {voter === 'yes' && (
                <Button
                  variant="secondary"
                  fullWidth
                  onPress={() => navigation.navigate('StartProposal', {measure: true})}>
                  Propose a measure
                </Button>
              )}
            </View>
          )}

          {waits && (
            <View style={{gap: theme.spacing.sm}}>
              <Text variant="label" color={theme.colors.textSecondary}>
                Waiting for signatures
              </Text>
              {data.waiting_declarations.map(w => (
                <Request
                  key={w.declaration_hash}
                  waiting={w}
                  inForce={inForce}
                  onGone={setGone}
                  voter={voter === 'yes'}
                  name={name}
                />
              ))}
            </View>
          )}

          {inForce.length === 0 && !waits && (
            <Card>
              <Text variant="body" color={theme.colors.textSecondary}>
                No emergency is in force, and nobody is asking for one.
              </Text>
            </Card>
          )}

          {voter === 'yes' && (
            <Button
              variant={waits ? 'secondary' : 'primary'}
              size="lg"
              fullWidth
              onPress={() => navigation.navigate('AskForEmergency')}>
              Ask for an emergency
            </Button>
          )}
          {voter === 'no' && (
            <Text variant="body" color={theme.colors.textSecondary}>
              Only members who can vote here can ask for an emergency or sign one.
            </Text>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** Whether the station has dropped the request this failure is about. */
function endsTheRequest(failure: Failure): boolean {
  if (!('cause' in failure)) {
    return false;
  }
  const {cause} = failure;
  return cause.from === 'app'
    ? cause.problem === 'emergency-refused'
    : cause.from === 'station' &&
        (cause.reason === 'governance.emergency.declaration_dead' ||
          cause.reason === 'governance.emergency.declaration_expired');
}

function SignButton({
  label,
  strong = false,
  action,
  ready,
  sign,
  onGone,
}: {
  label: string;
  strong?: boolean;
  action: Action;
  /** False until the record to be signed has been opened and checked. */
  ready: boolean;
  sign: () => Promise<WriteResult>;
  /** Told of a refusal that takes the request off the list, and of a new try. */
  onGone?: (failure: Failure | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);

  async function press() {
    setBusy(true);
    setFailed(null);
    onGone?.(null);
    const result = await sign();
    setBusy(false);
    if (!result.ok) {
      if (onGone !== undefined && endsTheRequest(result.failure)) {
        onGone(result.failure);
      } else {
        setFailed(result.failure);
      }
    }
  }

  return (
    <>
      {failed !== null && (
        <Banner variant="danger" title={failureTitle(failed.outcome, action)}>
          <FailureNotice failure={failed} action={action} />
        </Banner>
      )}
      <Button
        variant={strong ? 'primary' : 'secondary'}
        fullWidth
        loading={busy}
        disabled={!ready}
        onPress={press}>
        {label}
      </Button>
    </>
  );
}

function InForce({
  emergency,
  ending,
  first,
  voter,
  name,
}: {
  emergency: StationEmergency;
  ending: StationWaitingEnding | undefined;
  /** A request to end is taken for the first in force alone. */
  first: boolean;
  voter: boolean;
  name: (address: string) => string;
}) {
  const theme = useTheme();
  const record = useVerifiedDeclaration(emergency.declaration_hash).data;
  const askToEnd = useAskToEnd();

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <DeclarationWords id={emergency.declaration_hash} />
      {record !== undefined && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          Asked by {name(record.author)}
        </Text>
      )}
      {emergency.signed_by !== undefined && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          Signed by {emergency.signed_by.map(name).join(', ')}
        </Text>
      )}
      <Text variant="body" color={theme.colors.text}>
        Ends {deadlineLabel(emergency.scheduled_expiry)} unless ended sooner. The charter is frozen
        while it lasts.
      </Text>
      {ending !== undefined ? (
        <Ending ending={ending} voter={voter} name={name} />
      ) : !first ? (
        <Text variant="caption" color={theme.colors.textSecondary}>
          It can be ended once the one above has.
        </Text>
      ) : voter ? (
        <>
          <Text variant="caption" color={theme.colors.textSecondary}>
            Asking to end it is your signature. It ends once enough have signed.
          </Text>
          <SignButton
            label="Ask to end it"
            action="end-emergency"
            ready={record !== undefined}
            sign={() => askToEnd(record!)}
          />
        </>
      ) : null}
    </Card>
  );
}

function Ending({
  ending,
  voter,
  name,
}: {
  ending: StationWaitingEnding;
  voter: boolean;
  name: (address: string) => string;
}) {
  const theme = useTheme();
  const record = useVerifiedEnding(ending.lapse_hash);
  const sign = useSignEnding();
  // A request to end another emergency is not what this card asks about.
  const checked =
    record.data?.declarationId === ending.declaration_hash ? record.data : undefined;
  const error =
    record.data !== undefined && checked === undefined
      ? new RecordUnverifiedError('wrong-variant')
      : record.error;

  return (
    <>
      <Text variant="body" color={theme.colors.text}>
        {ending.signed} of {ending.needed} have signed to end it. Asked by{' '}
        {name(checked?.author ?? ending.author)}. Others can sign until{' '}
        {deadlineLabel(ending.signs_until)}.
      </Text>
      {error !== null && <UnverifiedRecordBanner error={error} />}
      {ending.signed_by_me ? (
        <Text variant="body" color={theme.colors.textSecondary}>
          You’ve signed this.
        </Text>
      ) : voter && error === null ? (
        <SignButton
          label="Sign to end it"
          action="sign-emergency"
          ready={checked !== undefined}
          sign={() => sign(checked!)}
        />
      ) : null}
    </>
  );
}

function Request({
  waiting,
  inForce,
  onGone,
  voter,
  name,
}: {
  waiting: StationWaitingDeclaration;
  inForce: StationEmergency[];
  onGone: (failure: Failure | null) => void;
  voter: boolean;
  name: (address: string) => string;
}) {
  const theme = useTheme();
  const record = useVerifiedDeclaration(waiting.declaration_hash);
  const sign = useSignDeclaration();
  const beside = record.data && besideThose(inForce, record.data.durationSecs);

  return (
    <Card style={{gap: theme.spacing.sm}}>
      <DeclarationWords id={waiting.declaration_hash} />
      {record.data !== undefined && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          Asked by {name(record.data.author)}, for {days(record.data.durationSecs)}.
        </Text>
      )}
      <Text variant="body" color={theme.colors.text}>
        {waiting.signed} of {waiting.needed} have signed. Others can sign until{' '}
        {deadlineLabel(waiting.signs_until)}.
      </Text>
      {waiting.signed_by_me ? (
        <Text variant="body" color={theme.colors.textSecondary}>
          You’ve signed this.
        </Text>
      ) : voter && !record.isError ? (
        <>
          {beside !== undefined && (
            <Text variant="body" color={theme.colors.text}>
              {beside}
            </Text>
          )}
          <Text variant="caption" color={theme.colors.textSecondary}>
            A signature can’t be taken back.
          </Text>
          <SignButton
            label="Sign this request"
            strong
            action="sign-emergency"
            ready={record.data !== undefined}
            sign={() => sign(record.data!)}
            onGone={onGone}
          />
        </>
      ) : null}
    </Card>
  );
}
