import type {StationContractDetail} from '../../network/StationClient';

const LEAVE_WHY: Record<NonNullable<StationContractDetail['may_leave_at_once']>, string> = {
  membership_ended: 'The other person is no longer a member of the community.',
  equivocation:
    'The community holds proof that the other person signed two records that contradict each other, and no jury has lifted the penalty.',
};

export const contractCopy = {
  leaveNow: 'You may end this now, with no notice and no fee.',
  leaveWhy: LEAVE_WHY,
  leaveConfirm:
    'It ends at once. You owe no early-exit fee. Charges already due are still owed.',
  arrearsFee: (fee: string) =>
    `A charge is overdue. If it still can’t be paid when your station gets this, you owe no early-exit fee. If it is paid first, the ${fee} fee applies to you.`,
  waived: 'No early-exit fee applies.',
  stillOwed: 'A charge already due is still owed.',
};
