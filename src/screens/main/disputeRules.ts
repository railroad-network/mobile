/**
 * What the station's replies mean, as the dispute screen reads them.
 */
import type {
  DisputeDetail,
  StationDisputeResolution,
} from '../../network/StationClient';
import type {VerifiedProposal} from '../../wallet/verifiedRecord';
import type {Ruling} from './disputeCopy';

/** True once the dispute has an outcome a resolve pass would enact as final. */
export function isTerminal(res: StationDisputeResolution): boolean {
  return (
    res === 'upheld' ||
    res === 'rejected' ||
    res === 'lapsed' ||
    res === 'escalation_upheld' ||
    res === 'escalation_rejected' ||
    res === 'escalation_lapsed'
  );
}

/**
 * No reply names the station's rules. Signed statements stand for them: the
 * station of the previous pin sends none and keeps none of ADR-0043 to 0046.
 */
export function keepsNewerRules(dispute: DisputeDetail): boolean {
  return dispute.statements !== undefined;
}

export function majority(dispute: DisputeDetail): number {
  return Math.floor(dispute.tally.panel_size / 2) + 1;
}

/** What the jury decided, by its counts; `null` until a majority agrees. */
export function juryRuling(dispute: DisputeDetail): Ruling | null {
  const {uphold, reject} = dispute.tally;
  if (uphold >= majority(dispute)) {
    return 'uphold';
  }
  return reject >= majority(dispute) ? 'reject' : null;
}

/** The least votes against that can change what stands (ADR-0045 §1). */
export function votesNeeded(canVote: number): number {
  return Math.max(canVote < 5 ? 2 : 3, Math.ceil((canVote * 30) / 100));
}

/**
 * What the vote would leave if it closed on the station's counts. With no
 * ruling behind it, what stands is the payment.
 */
export function outcomeNow(
  esc: NonNullable<DisputeDetail['escalation']>,
  ruling: Ruling | null,
): Ruling {
  const standing = ruling ?? 'reject';
  const [forIt, against] =
    standing === 'uphold' ? [esc.uphold, esc.reject] : [esc.reject, esc.uphold];
  if (!esc.quorum_met || against <= forIt) {
    return standing;
  }
  return standing === 'uphold' ? 'reject' : 'uphold';
}

/** Who pays and who is paid: a payment request runs from its receiver. */
export function paymentEnds(v: VerifiedProposal): [payer: string, payee: string] {
  return v.amountCenti < 0 ? [v.receiver, v.sender] : [v.sender, v.receiver];
}
