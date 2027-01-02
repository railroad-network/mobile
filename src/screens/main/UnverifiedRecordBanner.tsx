import {Banner} from '../../components';
import {recordSentence, UNREACHABLE_RECORD_SENTENCE} from '../../errors/copy';
import {StationClientError} from '../../network/StationClient';
import {RecordUnverifiedError} from '../../wallet/verifiedRecord';
import {transactionCopy} from './transactionCopy';

export function UnverifiedRecordBanner({error}: {error: unknown}) {
  const reason = error instanceof RecordUnverifiedError ? error.reason : undefined;
  const unreachable = error instanceof StationClientError && error.kind === 'unreachable';
  return (
    <Banner variant="warning" title="This couldn’t be checked">
      {unreachable ? UNREACHABLE_RECORD_SENTENCE : recordSentence(reason)}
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
