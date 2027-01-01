/**
 * Every sentence of the dispute screen. Some are true only of a station that
 * keeps ADR-0043 to 0046, and the screen chooses.
 */
import type {BadgeVariant} from '../../components';
import type {
  StationDisputeResolution,
  StationJurorVerdict,
} from '../../network/StationClient';

export type Ruling = Exclude<StationJurorVerdict, 'awaiting'>;

export const CHOICE: Record<Ruling, string> = {
  uphold: 'Cancel the payment',
  reject: 'Let the payment stand',
};

export const SEAT_BADGE: Record<StationJurorVerdict, {label: string; variant: BadgeVariant}> = {
  uphold: {label: CHOICE.uphold, variant: 'danger'},
  reject: {label: CHOICE.reject, variant: 'success'},
  awaiting: {label: 'Still to rule', variant: 'neutral'},
};

/** An awaited seat the station will no longer take a ruling from. */
export const DID_NOT_RULE: {label: string; variant: BadgeVariant} = {
  label: 'Did not rule',
  variant: 'neutral',
};

const CANCELLED = {label: 'Payment cancelled', variant: 'danger'} as const;
const STANDS = {label: 'Payment stands', variant: 'success'} as const;

export const RESOLUTION_BADGE: Record<
  StationDisputeResolution,
  {label: string; variant: BadgeVariant}
> = {
  pending: {label: 'Awaiting a ruling', variant: 'warning'},
  awaiting_appeal: {label: 'Ruled · appeal open', variant: 'warning'},
  upheld: CANCELLED,
  rejected: STANDS,
  lapsed: {label: 'No ruling', variant: 'neutral'},
  escalation_pending: {label: 'Community voting', variant: 'warning'},
  escalation_upheld: CANCELLED,
  escalation_rejected: STANDS,
  escalation_lapsed: STANDS,
};

const STANDS_AND_SETTLES = 'The payment stands and will settle.';
const CANCELLED_NOTE = 'The payment will be cancelled.';

export const TERMINAL_NOTE: Partial<Record<StationDisputeResolution, string>> = {
  upheld: CANCELLED_NOTE,
  escalation_upheld: CANCELLED_NOTE,
  rejected: STANDS_AND_SETTLES,
  escalation_rejected: STANDS_AND_SETTLES,
  lapsed: `The jury didn’t reach a ruling in time. ${STANDS_AND_SETTLES}`,
  escalation_lapsed: `The vote didn’t cancel the payment. ${STANDS_AND_SETTLES}`,
};

export const CLOSED_BADGE: typeof RESOLUTION_BADGE = {
  ...RESOLUTION_BADGE,
  rejected: {...STANDS, label: 'Payment stood'},
  escalation_rejected: {...STANDS, label: 'Payment stood'},
  escalation_lapsed: {...STANDS, label: 'Payment stood'},
};

const STOOD = 'The payment stood.';
const WAS_CANCELLED = 'The payment was cancelled.';

export const CLOSED_NOTE: Partial<Record<StationDisputeResolution, string>> = {
  upheld: WAS_CANCELLED,
  escalation_upheld: WAS_CANCELLED,
  rejected: STOOD,
  escalation_rejected: STOOD,
  lapsed: `The jury didn’t reach a ruling in time. ${STOOD}`,
  escalation_lapsed: `The vote didn’t cancel the payment. ${STOOD}`,
};

export const disputeCopy = {
  screenTitle: 'Dispute',
  reading: 'Reading the dispute from the station…',
  noDispute: {
    title: 'No open dispute to show',
    detail:
      'Your station has no open dispute for you on this payment. It may be over, or your part in it may have ended. A payment’s own screen shows how it came out.',
  },
  offline: 'Connect to your station to see this dispute.',
  communityVote: 'Community vote',
  raisedBy: (who: string, when: string) => `Raised by ${who} · ${when}`,
  you: 'You',
  yourself: 'you',

  grievance: 'The grievance',
  responses: 'Responses',
  checkingWords: 'Checking the signed words…',
  notChecked: 'This couldn’t be checked on this phone, so it isn’t shown.',
  youWrote: 'You wrote',
  payerWrote: 'The payer wrote',
  payeeWrote: 'The payee wrote',
  notAnswered: (who: 'You have' | 'The payer has' | 'The payee has' | 'The other side has') =>
    `${who} not answered.`,
  didNotAnswer: (who: 'You' | 'The payer' | 'The payee' | 'The other side') =>
    `${who} did not answer.`,
  wordsUnchecked: {
    heading: 'Not all the words could be checked',
    detail:
      'Some of what was written couldn’t be checked on this phone. Bear that in mind before you rule.',
  },
  noReason: 'No reason given.',
  noWords: 'Nothing written.',

  jury: 'The jury',
  votesHidden: 'Votes are hidden until the jury has ruled.',
  noRuling: 'The jury did not reach a ruling.',
  cannotSeat: 'Too few members could be called to form a jury.',
  noJurors: 'No jurors called yet.',
  count: (cancel: number, stand: number) =>
    `${cancel} to cancel the payment · ${stand} to let it stand`,
  stillToRule: (awaiting: number) => ` · ${awaiting} still to rule`,
  timeForRuling: 'Time left for a ruling',
  closing: 'closing',

  reachedOutcome: 'This dispute has reached an outcome',
  actOnOutcome: 'The station will act on the outcome shortly.',
  standing:
    'Whoever accepted the payment may lose some standing, unless they raised the dispute.',

  ruled: 'The jury has ruled',
  appeal:
    'You can ask the whole community to overturn the ruling before it takes effect.',
  appealEndUnknown:
    'You have two days from the ruling to appeal; your station doesn’t say when they end.',
  appealCloses: 'Appeal closes in',
  appealPassed: 'The time to appeal has passed.',
  noAppealForYou: 'There is no appeal for you to make right now.',
  ruledForYou: 'The jury ruled your way, so only the other side can appeal.',
  appealRules:
    'Overturning takes more votes against the ruling than for it, at least three of them (two where fewer than five members can vote), and at least 30% of everyone who can vote. The vote runs five days. If it falls short, the ruling stands. A dispute can go to the community only once.',
  appealButton: 'Appeal to the community',
  canStillAppeal: 'A party can still appeal to the community.',
  twoDaysToAppeal: 'They have two days from the ruling.',
  asked: {heading: 'Put to the community', detail: 'The community can now vote on it.'},

  tooFew: {
    heading: 'Too few members for a jury',
    detail: 'There aren’t enough members to call a jury. You can ask the community instead.',
    limit:
      'It can’t cancel the payment unless at least two vote to. A dispute can go to the community only once.',
    button: 'Ask the community',
  },

  verdictCast: {heading: 'Verdict cast', detail: 'Your ruling is recorded. It can’t be changed.'},
  called: 'You’ve been called to this jury',
  byLot: 'You were chosen by lot to judge this contested payment.',
  rule: 'Choose one. Your ruling is final.',
  operatorSees: 'The person who runs your station can see the votes.',
  noMove: 'No Commons move.',
  goesToPayee: (amount: string) => `${amount} Commons go to the payee.`,
  pickVerdict: 'Pick a verdict',
  cast: (choice: string) => `Cast “${choice}”`,

  filed: {heading: 'Response filed', detail: 'Your side is on the record for the jury to weigh.'},
  respond: 'Respond to this dispute',
  respondHint: 'Give the jury your side. You can file one response.',
  respondHintForVoters: 'Give the community your side. You can file one response.',
  filedForVoters: 'Your side is on the record for the voters to read.',
  responseLabel: 'Your response',
  responsePlaceholder: 'What happened, from your side…',
  fileResponse: 'File response',

  waiting: 'Waiting for a ruling',
  bothSides: 'Both sides are on the record. A jury of three is weighing the dispute.',
  whenDrawn:
    'The jury is drawn once the other side answers, or two days after the dispute was raised. If two jurors don’t agree in time, the payment stands.',
  beingDrawn:
    'A jury of three is being drawn to weigh the dispute. If no majority is reached in time, the payment stands.',

  appealBadge: 'Appeal',
  noJuryBadge: 'No jury',
  withCommunity: 'With the community',
  votes: (cancel: number, stand: number, canVote: number) =>
    `${cancel} to cancel · ${stand} to let it stand · ${canVote} can vote`,
  tooFewVoters: 'Too few members can vote to change anything.',
  /** `ruling` is what the jury decided, if it did; `needed` the least votes against it. */
  toChange: (ruling: Ruling | null, needed: number) => {
    switch (ruling) {
      case 'uphold':
        return `The jury ruled to cancel the payment. Overturning that takes at least ${needed} votes to let it stand, and more than the votes to cancel it.`;
      case 'reject':
        return `The jury ruled to let the payment stand. Overturning that takes at least ${needed} votes to cancel it, and more than the votes to let it stand.`;
      case null:
        return `No jury ruled. Cancelling the payment takes at least ${needed} votes, and more than the votes to let it stand.`;
    }
  },
  ifClosedNow: (outcome: Ruling) =>
    outcome === 'uphold'
      ? 'If the vote closed now, the payment would be cancelled.'
      : 'If the vote closed now, the payment would stand.',
  voteCloses: 'Vote closes in',
  youVoted: {
    uphold: 'You voted to cancel the payment.',
    reject: 'You voted to let the payment stand.',
  },
  ballotCast: {heading: 'Ballot cast', detail: 'Your ballot is recorded. It can’t be changed.'},
  recused: {
    heading: 'You’re a party — recused',
    detail: 'Parties don’t vote on their own dispute. The community is deciding it.',
  },
  ballot: 'Cast your ballot',
  ballotHint: 'Choose whether the payment is cancelled or stands. A ballot is final.',
  pickBallot: 'Pick a ballot',

  voteLapsed: 'The vote didn’t cancel the payment',
  appealWon: 'Appeal won — the community overturned the jury',
  appealLost: 'Appeal lost — the jury’s ruling stands',
  appealStood: 'Appeal lost — the jury’s ruling stood',
  votedToCancel: 'The community voted to cancel the payment',
  votedToStand: 'The community voted to let the payment stand',
  decided: 'The community has decided',

  closed: 'This case is closed',
  closedWhen: (when: string) => `Closed ${when}`,
  closedStanding:
    'Whoever accepted the payment may have lost some standing, unless they raised the dispute.',
  votesWere: (cancel: number, stand: number, canVote: number) =>
    `${cancel} to cancel · ${stand} to let it stand · ${canVote} could vote`,

  subject: 'What this dispute is about',
  date: 'Date',
  listing: 'Listing, from your station',
  checkingPayment: 'Checking the signed transaction…',
  amount: 'Amount',
  payer: 'Payer',
  payee: 'Payee',
  forWhat: 'For',
};
