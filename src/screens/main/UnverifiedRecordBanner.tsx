import {Banner} from '../../components';
import {recordSentence} from '../../errors/copy';
import {RecordUnverifiedError} from '../../wallet/verifiedRecord';

export function UnverifiedRecordBanner({error}: {error: unknown}) {
  const reason = error instanceof RecordUnverifiedError ? error.reason : undefined;
  return (
    <Banner variant="warning" title="This couldn’t be checked">
      {recordSentence(reason)}
    </Banner>
  );
}
