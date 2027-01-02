import {deadlineLabel} from '../../ledger/format';
import type {CaseCard, CaseMove, CaseOutcome} from '../../network/StationClient';

const PAYMENT_TITLE: Record<CaseCard['role'], string> = {
  payer: 'Your contested payment',
  payee: 'Your contested payment',
  juror: 'Contested payment · you are a juror',
  voter: 'Contested payment · community vote',
  accused: 'Contested payment',
};

const MOVE_LINE: Record<CaseMove, (by: string) => string> = {
  answer: by => `Give your side by ${by}`,
  rule: by => `Rule by ${by}`,
  appeal: by => `Appeal by ${by} if you disagree`,
  ask_community: by => `Ask the community by ${by}`,
  vote: by => `Vote by ${by}`,
};

const STAGE_LINE: Record<CaseCard['stage'], string> = {
  answering: 'Waiting for an answer',
  jury: 'Waiting for the jury',
  ruled: 'The jury has ruled',
  community: 'The community is voting',
  closed: 'Closed',
};

const OUTCOME_LINE: Record<CaseOutcome, string> = {
  cancelled: 'The payment was cancelled',
  stood: 'The payment stood',
  confirmed: 'The penalty was confirmed',
  overturned: 'The penalty was lifted',
  lapsed: 'No jury ruled in time. The penalty stands',
};

export const casesCopy = {
  waiting: 'Waiting for you',
  count: (n: number) => `${n} waiting`,
  yourCases: 'Your cases',
  listNoun: 'list of cases',
  offline: 'Connect to your station to see your cases.',
  reading: 'Reading your cases from the station…',
  none: 'Your station lists no case for you.',
  olderStation: 'This station doesn’t list cases yet.',
  more: (n: number) =>
    n === 1 ? '1 more is not listed.' : `${n} more are not listed.`,
  showMore: 'Show more cases',
  olderStationMore: 'This station can’t show the rest yet.',
  notification: {
    one: {
      title: 'A case needs you',
      body: (by: string | undefined) =>
        by === undefined ? 'Open the app to see it.' : `By ${by}. Open the app to see it.`,
    },
    several: {
      title: 'Cases need you',
      body: (by: string | undefined) =>
        by === undefined
          ? 'Open the app to see them.'
          : `The first by ${by}. Open the app to see them.`,
    },
  },
  notificationNote:
    'You are also told when a case needs you, or somebody writes to you about an inquiry. Those are checked only with “Sync while the app is closed” on, and phones often stop it, so open the app to be sure.',
};

export function caseTitle(card: CaseCard): string {
  if (card.kind === 'payment') {
    return PAYMENT_TITLE[card.role];
  }
  return card.role === 'accused'
    ? 'Equivocation case about you'
    : 'Equivocation case · you are a juror';
}

export function caseLine(card: CaseCard, now: number = Date.now() / 1000): string {
  if (card.outcome !== null) {
    return OUTCOME_LINE[card.outcome] ?? STAGE_LINE.closed;
  }
  if (card.your_move !== null && card.move_by !== null) {
    const by = deadlineLabel(card.move_by);
    return MOVE_LINE[card.your_move]?.(by) ?? `Needs you by ${by}`;
  }
  const ends = card.ends_at > now ? `ends ${deadlineLabel(card.ends_at)}` : 'closing';
  return `${STAGE_LINE[card.stage] ?? 'Open'} · ${ends}`;
}

/**
 * The date a juror is asked to rule by. Before the case's last instant it is
 * when one more member is called, and the juror can still rule after it.
 */
export function ruleByLine(card: CaseCard): string | undefined {
  if (card.your_move !== 'rule' || card.move_by === null) {
    return undefined;
  }
  // An equivocation round takes no ruling in its last second.
  const last = card.move_by >= card.ends_at - 1;
  const then = last
    ? 'That is the last day a ruling can be given.'
    : 'After that someone else may be asked too.';
  return `Rule by ${deadlineLabel(card.move_by)}. ${then}`;
}
