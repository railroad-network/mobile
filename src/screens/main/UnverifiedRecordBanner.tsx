import {Banner} from '../../components';
import {recordSentence} from '../../errors/copy';
import {RecordUnverifiedError} from '../../wallet/verifiedRecord';
import {transactionCopy} from './transactionCopy';

export function UnverifiedRecordBanner({error}: {error: unknown}) {
  const reason = error instanceof RecordUnverifiedError ? error.reason : undefined;
  return (
    <Banner variant="warning" title="This couldn’t be checked">
      {recordSentence(reason)}
    </Banner>
  );
}

/** For a record that checks out but is not what the station lists beside it. */
export function MismatchBanner() {
  return (
    <Banner variant="warning" title="This couldn’t be checked">
      {transactionCopy.mismatch}
    </Banner>
  );
}
