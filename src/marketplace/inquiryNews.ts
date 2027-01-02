/**
 * What is new in the member's conversations. The station lists when each was
 * last written to and not by whom, so a conversation that changed is read to
 * tell the other side's words from the member's own.
 */
import {SecureStoreKeys} from '../crypto/constants';
import type {SecureStore} from '../crypto/SecureStore';
import {bytesToUtf8, utf8ToBytes} from '../crypto/utf8';
import {serialQueue} from '../network/serialQueue';
import type {StationInquiryThread, StationMyInquiryRow} from '../network/StationClient';

export interface InquiryMark {
  lastActivityAt: number;
  otherSideWroteLast: boolean;
  seen: boolean;
  announced?: boolean;
  closingWarned?: boolean;
}

export type InquiryMarks = Record<string, InquiryMark>;

export const isUnread = (mark: InquiryMark | undefined): boolean =>
  mark !== undefined && mark.otherSideWroteLast && !mark.seen;

const inTurn = serialQueue();

type Stored = Record<string, InquiryMarks>;

async function load(store: SecureStore): Promise<Stored> {
  const bytes = await store.load(SecureStoreKeys.INQUIRY_MARKS);
  if (bytes === null) {
    return {};
  }
  try {
    const parsed = JSON.parse(bytesToUtf8(bytes)) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

export function updateInquiryMarks(
  station: string,
  store: SecureStore,
  change: (marks: InquiryMarks) => void | Promise<void>,
): Promise<InquiryMarks> {
  return inTurn(async () => {
    const stored = await load(store);
    const marks = stored[station] ?? {};
    const before = JSON.stringify(marks);
    await change(marks);
    if (JSON.stringify(marks) !== before) {
      await store.save(
        SecureStoreKeys.INQUIRY_MARKS,
        utf8ToBytes(JSON.stringify({...stored, [station]: marks})),
        {requireBiometric: false},
      );
    }
    return marks;
  });
}

function theyWroteLast(thread: StationInquiryThread, self: string): boolean {
  const last = thread.messages[thread.messages.length - 1];
  return (last?.sender ?? thread.buyer) !== self;
}

/**
 * Stores what a read found, unless the conversation's mark changed while it was
 * reading: the thread screen saw it then, and may have seen more.
 */
function keepUnlessChanged(
  current: InquiryMarks,
  beforeReading: InquiryMarks,
  id: string,
  found: InquiryMark,
): void {
  if (current[id]?.lastActivityAt === beforeReading[id]?.lastActivityAt) {
    current[id] = found;
  }
}

export interface InquiryNews {
  openRows: StationMyInquiryRow[];
  marks: InquiryMarks;
  gone: string[];
}

export async function readInquiryNews(
  listed: StationMyInquiryRow[],
  readThread: (inquiryId: string) => Promise<StationInquiryThread>,
  station: string,
  self: string,
  store: SecureStore,
  {limit, signal}: {limit: number; signal?: AbortSignal},
): Promise<InquiryNews> {
  const rows = listed.filter(row => row.state === 'open');
  const known = await updateInquiryMarks(station, store, () => {});
  const changed = rows
    .filter(row => known[row.inquiry_id]?.lastActivityAt !== row.last_activity_at)
    .slice(0, limit);
  const found: InquiryMarks = {};
  for (const row of changed) {
    if (signal?.aborted) {
      break;
    }
    const thread = await readThread(row.inquiry_id).catch(() => undefined);
    if (thread !== undefined) {
      found[row.inquiry_id] = {
        lastActivityAt: row.last_activity_at,
        otherSideWroteLast: theyWroteLast(thread, self),
        seen: false,
      };
    }
  }
  const open = new Set(rows.map(row => row.inquiry_id));
  let gone: string[] = [];
  const marks = await updateInquiryMarks(station, store, current => {
    for (const [id, mark] of Object.entries(found)) {
      keepUnlessChanged(current, known, id, mark);
    }
    gone = Object.keys(current).filter(id => !open.has(id));
    gone.forEach(id => delete current[id]);
  });
  return {openRows: rows, marks, gone};
}

export function markInquirySeen(
  thread: StationInquiryThread,
  station: string,
  self: string,
  store: SecureStore,
): Promise<InquiryMarks> {
  return updateInquiryMarks(station, store, marks => {
    const mark = marks[thread.inquiry_id];
    marks[thread.inquiry_id] = {
      lastActivityAt: thread.last_activity_at,
      otherSideWroteLast: theyWroteLast(thread, self),
      seen: true,
      announced: true,
      closingWarned:
        mark?.lastActivityAt === thread.last_activity_at ? mark.closingWarned : undefined,
    };
  });
}

export function forgetInquiryMarks(store: SecureStore): Promise<void> {
  return inTurn(() => store.delete(SecureStoreKeys.INQUIRY_MARKS));
}

export function allInquiryMarks(store: SecureStore): Promise<Stored> {
  return inTurn(() => load(store));
}
