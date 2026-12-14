import {Banner} from '../../components';
import {RecordUnverifiedError} from '../../wallet/verifiedRecord';

export function UnverifiedRecordBanner({error}: {error: unknown}) {
  const reason = error instanceof RecordUnverifiedError ? error.reason : undefined;
  return (
    <Banner variant="warning" title="This couldn’t be checked">
      {reason === 'not-addressed-to-you'
        ? 'This proposal is addressed to someone else, so the app won’t confirm it.'
        : reason === 'expired'
        ? 'This proposal has expired, so the app won’t confirm it.'
        : 'Your station didn’t send a signed copy that matches what it’s asking you to sign, so the app won’t sign it. Ask your operator to update the station.'}
    </Banner>
  );
}
