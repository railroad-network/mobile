import type {SecureStore} from '../crypto/SecureStore';
import {shortAddress} from '../ledger/format';
import {
  allInquiryMarks,
  forgetInquiryMarks,
  isUnread,
  updateInquiryMarks,
  type InquiryNews,
} from '../marketplace/inquiryNews';
import type {Notifier} from './Notifications';

/** The station closes a conversation after this long with nothing written. */
const QUIET_SECS = 7 * 86_400;
const WARNING_SECS = 86_400;

export const inquiryNotificationId = (inquiryId: string) => `inquiry-${inquiryId}`;

export const inquiryAlertCopy = {
  message: 'Wrote to you about an inquiry. Open the app to read it.',
  closing: 'Your inquiry with them closes within a day if neither of you writes.',
};

export async function announceInquiries(
  {openRows, marks, gone}: InquiryNews,
  station: string,
  notifier: Notifier,
  store: SecureStore,
  now: number,
): Promise<void> {
  for (const id of gone) {
    await notifier.withdraw(inquiryNotificationId(id));
  }
  // The app shows one station at a time, so what was said of another goes.
  await unannounceInquiries(notifier, store, other => other !== station);
  // Android drops a blocked notification without an error, and news recorded as
  // told then would never be.
  if (!(await notifier.allowed())) {
    return;
  }
  for (const row of openRows) {
    const mark = marks[row.inquiry_id];
    if (mark === undefined || mark.lastActivityAt !== row.last_activity_at) {
      continue;
    }
    const left = mark.lastActivityAt + QUIET_SECS - now;
    const closing = !mark.closingWarned && left > 0 && left <= WARNING_SECS;
    const news = isUnread(mark) && !mark.announced;
    if (!closing && !news) {
      continue;
    }
    await notifier.display({
      id: inquiryNotificationId(row.inquiry_id),
      title: shortAddress(row.counterparty),
      body: closing ? inquiryAlertCopy.closing : inquiryAlertCopy.message,
    });
    await updateInquiryMarks(station, store, current => {
      const held = current[row.inquiry_id];
      if (held?.lastActivityAt === mark.lastActivityAt) {
        held.announced = true;
        held.closingWarned = held.closingWarned || closing;
      }
    });
  }
}

/** Takes down notifications, so that what is unread can be said again. */
export async function unannounceInquiries(
  notifier: Notifier | null,
  store: SecureStore,
  of: (station: string) => boolean = () => true,
): Promise<void> {
  const marked = Object.entries(await allInquiryMarks(store)).filter(([station]) => of(station));
  for (const [station, marks] of marked) {
    const said = Object.keys(marks).filter(id => marks[id].announced || marks[id].closingWarned);
    for (const id of said) {
      await notifier?.withdraw(inquiryNotificationId(id));
    }
    await updateInquiryMarks(station, store, current => {
      said.forEach(id => {
        delete current[id]?.announced;
        delete current[id]?.closingWarned;
      });
    });
  }
}

/**
 * The notifications and what was kept: of one station that is unpaired, or of
 * all of them for another identity or an erased phone.
 */
export async function forgetInquiries(
  notifier: Notifier | null,
  store: SecureStore,
  station?: string,
): Promise<void> {
  await unannounceInquiries(notifier, store, of => station === undefined || of === station);
  await forgetInquiryMarks(store, station);
}
