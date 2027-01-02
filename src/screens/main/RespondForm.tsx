import {useState} from 'react';
import {View} from 'react-native';

import {Banner, Button, Field, Text} from '../../components';
import {FailureNotice} from '../../components/FailureNotice';
import {DISPUTE_TEXT_TOO_LONG, failureTitle} from '../../errors/copy';
import type {Failure} from '../../errors/failure';
import {useDraft, useRespondToDispute} from '../../ledger';
import {MAX_DISPUTE_TEXT_BYTES, trimmedFitsBytes} from '../../text/stationLimits';
import type {Theme} from '../../theme';
import type {VerifiedProposal} from '../../wallet/verifiedRecord';
import {disputeCopy as copy} from './disputeCopy';

export function RespondForm({
  theme,
  payment,
  disputeId,
  onActed,
  forVoters = false,
}: {
  /** Whether the community will read the answer, no jury having ruled. */
  forVoters?: boolean;
  theme: Theme;
  payment: VerifiedProposal | undefined;
  /** Names the draft before the payment has been read. */
  disputeId: string;
  onActed: () => void;
}) {
  const respond = useRespondToDispute();
  const [draft, setDraft, handOver] = useDraft(`dispute-answer ${disputeId}`, '');
  const [busy, setBusy] = useState(false);
  const [filed, setFiled] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const fits = trimmedFitsBytes(draft, MAX_DISPUTE_TEXT_BYTES);

  async function file() {
    if (busy || payment === undefined || draft.trim().length === 0 || !fits) return;
    setBusy(true);
    setFailure(null);
    const result = await handOver(() => respond(payment, draft.trim()));
    setBusy(false);
    if (result.ok) {
      setFiled(true);
      onActed();
      return;
    }
    setFailure(result.failure);
  }

  if (filed) {
    return (
      <Banner variant="success" title={copy.filed.heading}>
        {forVoters ? copy.filedForVoters : copy.filed.detail}
      </Banner>
    );
  }
  return (
    <>
      {failure !== null && (
        <Banner variant="danger" title={failureTitle(failure.outcome, 'respond')}>
          <FailureNotice failure={failure} action="respond" />
        </Banner>
      )}
      <View style={{gap: theme.spacing.sm}}>
        <Text variant="label" color={theme.colors.text}>
          {copy.respond}
        </Text>
        <Text variant="caption" color={theme.colors.textMuted}>
          {forVoters ? copy.respondHintForVoters : copy.respondHint}
        </Text>
        <Field
          label={copy.responseLabel}
          placeholder={copy.responsePlaceholder}
          value={draft}
          onChangeText={setDraft}
          multiline
          error={fits ? undefined : DISPUTE_TEXT_TOO_LONG}
        />
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          disabled={payment === undefined || draft.trim().length === 0 || !fits}
          onPress={file}>
          {copy.fileResponse}
        </Button>
      </View>
    </>
  );
}
