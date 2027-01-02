/** What the emergency screens and banners share. */
import {Banner, Card, Text} from '../../components';
import {LoadErrorCard} from '../../components/LoadErrorCard';
import {useVerifiedDeclaration} from '../../ledger';
import {METHOD_NOT_FOUND, StationClientError} from '../../network/StationClient';
import {cleanMemberLines, cleanMemberText, isolateMemberText} from '../../text/memberText';
import {useTheme} from '../../theme';
import {UnverifiedRecordBanner} from './UnverifiedRecordBanner';

export const LENGTHENS =
  'An emergency is already in force. If this one takes force too, the emergency lasts longer.';

export const days = (secs: number) => {
  const n = Math.round(secs / 86400);
  return n === 1 ? '1 day' : `${n} days`;
};

/** A declaration's words, from the record this phone opened and checked. */
export function DeclarationWords({id}: {id: string}) {
  const theme = useTheme();
  const record = useVerifiedDeclaration(id);
  if (record.isError) {
    return <UnverifiedRecordBanner error={record.error} />;
  }
  if (record.data === undefined) {
    return (
      <Text variant="body" color={theme.colors.textSecondary}>
        Checking the signed request…
      </Text>
    );
  }
  return (
    <>
      <Text variant="body" color={theme.colors.text}>
        {cleanMemberLines(record.data.reason)}
      </Text>
      {cleanMemberText(record.data.scope) !== '' && (
        <Text variant="caption" color={theme.colors.textSecondary}>
          About: {isolateMemberText(record.data.scope)}
        </Text>
      )}
    </>
  );
}

/** Why the emergencies could not be read, in the member's words. */
export function EmergencyReadProblem({error}: {error: Error}) {
  const theme = useTheme();
  if (error instanceof StationClientError && error.code === METHOD_NOT_FOUND) {
    return (
      <Card>
        <Text variant="body" color={theme.colors.textSecondary}>
          Your station has to be updated before emergencies work here.
        </Text>
      </Card>
    );
  }
  if (error instanceof StationClientError && error.kind === 'unreachable') {
    return (
      <Banner variant="warning" title="Your phone can’t reach the station">
        It can’t ask for an emergency or sign one from here. Go where it can, on the station’s own
        network.
      </Banner>
    );
  }
  return (
    <LoadErrorCard
      error={error}
      recordNoun="page"
      offline="Emergencies are kept by your station, so reading them needs a connection."
    />
  );
}
