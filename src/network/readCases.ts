/**
 * Reading `my_cases`, which answers 50 cards at a time (ADR-0048, clarification
 * of 2027-01-01). The cards that ask for a move come first, and the list can
 * change between two replies.
 */
import type {CaseCard, MyCases} from './StationClient';

export interface CasesRead extends MyCases {
  replies: number;
  allAskingRead: boolean;
  /** The station ignores `skip`, so the rest can't be asked for. */
  stuck: boolean;
  failure?: Error;
  carried: string[];
}

interface CasesSource {
  myCases(options: {skip?: number; signal?: AbortSignal}): Promise<MyCases>;
}

export async function readCases(
  client: CasesSource,
  {minReplies = 1, signal}: {minReplies?: number; signal?: AbortSignal} = {},
): Promise<CasesRead> {
  const byId = new Map<string, CaseCard>();
  const read = {more: 0, replies: 0, allAskingRead: false, stuck: false};
  const listed = () => ({...read, cards: [...byId.values()], carried: []});
  let skip = 0;
  for (;;) {
    let reply: MyCases;
    try {
      reply = await client.myCases({skip, signal});
    } catch (error) {
      if (read.replies === 0) {
        throw error;
      }
      return {...listed(), failure: error as Error};
    }
    const known = byId.size;
    reply.cards.forEach(card => byId.set(card.case_id, card));
    skip += reply.cards.length;
    read.replies += 1;
    read.more = reply.more;
    read.allAskingRead ||= reply.more === 0 || reply.cards.some(card => card.your_move === null);
    // An older station ignores `skip` and sends its first reply again.
    const nothingNew = byId.size === known;
    read.stuck = nothingNew && reply.more > 0;
    if (reply.more === 0 || nothingNew || (read.allAskingRead && read.replies >= minReplies)) {
      return listed();
    }
  }
}

/**
 * Keeps a case that `before` had and `read` does not list, for one read. Only a
 * read of several replies can miss a case that is still there.
 */
export function keepMissed(read: CasesRead, before: CasesRead | undefined): CasesRead {
  if (before === undefined || read.replies < 2 || read.failure !== undefined) {
    return read;
  }
  const listed = new Set(read.cards.map(card => card.case_id));
  const missed = before.cards.filter(
    card => !listed.has(card.case_id) && !before.carried.includes(card.case_id),
  );
  return {
    ...read,
    cards: [...read.cards, ...missed],
    carried: missed.map(card => card.case_id),
  };
}
