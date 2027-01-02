/**
 * What is new in the member's conversations, from the station's list: when each
 * was last written to, and by whom. The time is the one the writer's own phone
 * put on the message, and never before the conversation opened, so a later
 * message can carry an earlier time or leave it as it was.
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

export interface InquiryNews {
  openRows: StationMyInquiryRow[];
  marks: InquiryMarks;
  gone: string[];
}

export async function readInquiryNews(
  list: () => Promise<StationMyInquiryRow[]>,
  station: string,
  self: string,
  store: SecureStore,
): Promise<InquiryNews> {
  // Read first: a mark that changes while the list is on its way is the thread
  // screen's, which has seen what the list holds or more.
  const before = await updateInquiryMarks(station, store, () => {});
  const rows = (await list()).filter(row => row.state === 'open');
  const open = new Set(rows.map(row => row.inquiry_id));
  let gone: string[] = [];
  const marks = await updateInquiryMarks(station, store, current => {
    const untouched = (id: string) =>
      JSON.stringify(current[id]) === JSON.stringify(before[id]);
    for (const {inquiry_id: id, last_sender: sender, last_activity_at: at} of rows) {
      if (sender === undefined || !untouched(id)) {
        continue;
      }
      const theirs = sender !== self;
      if (current[id]?.lastActivityAt !== at || current[id].otherSideWroteLast !== theirs) {
        current[id] = {lastActivityAt: at, otherSideWroteLast: theirs, seen: false};
      }
    }
    // Only what was marked before the list was read can be missing from it.
    gone = Object.keys(current).filter(id => !open.has(id) && untouched(id));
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

/** Forgets one station's marks, or every station's. */
export function forgetInquiryMarks(store: SecureStore, station?: string): Promise<void> {
  return inTurn(async () => {
    if (station === undefined) {
      await store.delete(SecureStoreKeys.INQUIRY_MARKS);
      return;
    }
    const stored = await load(store);
    delete stored[station];
    await store.save(SecureStoreKeys.INQUIRY_MARKS, utf8ToBytes(JSON.stringify(stored)), {
      requireBiometric: false,
    });
  });
}

export function allInquiryMarks(store: SecureStore): Promise<Stored> {
  return inTurn(() => load(store));
}
