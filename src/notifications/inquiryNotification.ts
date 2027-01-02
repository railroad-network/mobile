/**
 * Notifications about the member's conversations. Like every notification here
 * it names the other side by short address and carries nothing anyone wrote.
 */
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
  {rows, marks, gone}: InquiryNews,
  station: string,
  notifier: Notifier,
  store: SecureStore,
  now: number,
): Promise<void> {
  for (const id of gone) {
    await notifier.withdraw(inquiryNotificationId(id));
  }
  // Android drops a blocked notification without an error, and news recorded as
  // told then would never be.
  if (!(await notifier.allowed())) {
    return;
  }
  for (const row of rows) {
    const mark = marks[row.inquiry_id];
    if (mark === undefined || mark.at !== row.last_activity_at) {
      continue;
    }
    const left = mark.at + QUIET_SECS - now;
    const closing = !mark.warned && left > 0 && left <= WARNING_SECS;
    const news = isUnread(mark) && !mark.told;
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
      if (held?.at === mark.at) {
        held.told = true;
        held.warned = held.warned || closing;
      }
    });
  }
}

/** Takes down every notification, so that what is unread can be said again. */
export async function retractInquiryNotifications(
  notifier: Notifier | null,
  store: SecureStore,
): Promise<void> {
  for (const [station, marks] of Object.entries(await allInquiryMarks(store))) {
    const told = Object.keys(marks).filter(id => marks[id].told || marks[id].warned);
    for (const id of told) {
      await notifier?.withdraw(inquiryNotificationId(id));
    }
    await updateInquiryMarks(station, store, current => {
      told.forEach(id => {
        delete current[id]?.told;
        delete current[id]?.warned;
      });
    });
  }
}

/** For another identity or no station: the notifications and what was kept. */
export async function forgetInquiries(
  notifier: Notifier | null,
  store: SecureStore,
): Promise<void> {
  await retractInquiryNotifications(notifier, store);
  await forgetInquiryMarks(store);
}
