import {SecureStoreKeys} from '../crypto/constants';
import type {SecureStore} from '../crypto/SecureStore';
import {bytesToUtf8, utf8ToBytes} from '../crypto/utf8';
import {deadlineLabel} from '../ledger/format';
import {serialQueue} from '../network/serialQueue';
import type {CasesRead} from '../network/readCases';
import type {CaseCard} from '../network/StationClient';
import {casesCopy} from '../screens/main/caseCopy';
import type {NotificationContent, Notifier} from './Notifications';

const NOTIFICATION_ID = 'cases';

interface Announced {
  keysByStation: Record<string, string[]>;
  /** Of those, the ones the last read did not list. */
  missedByStation: Record<string, string[]>;
  shownFor?: string;
}

const inTurn = serialQueue();

const lists = (byStation: Record<string, unknown> | undefined) =>
  Object.fromEntries(
    Object.entries(byStation ?? {}).filter((entry): entry is [string, string[]] =>
      Array.isArray(entry[1]),
    ),
  );

async function load(store: SecureStore): Promise<Announced> {
  const bytes = await store.load(SecureStoreKeys.ANNOUNCED_CASES);
  if (bytes === null) {
    return {keysByStation: {}, missedByStation: {}};
  }
  try {
    const parsed = JSON.parse(bytesToUtf8(bytes)) as Partial<Announced> | null;
    return {
      keysByStation: lists(parsed?.keysByStation),
      missedByStation: lists(parsed?.missedByStation),
      shownFor: typeof parsed?.shownFor === 'string' ? parsed.shownFor : undefined,
    };
  } catch {
    return {keysByStation: {}, missedByStation: {}};
  }
}

async function persist(announced: Announced, store: SecureStore): Promise<void> {
  await store.save(SecureStoreKeys.ANNOUNCED_CASES, utf8ToBytes(JSON.stringify(announced)), {
    requireBiometric: false,
  });
}

function contentFor(asking: CaseCard[]): NotificationContent {
  const dates = asking.flatMap(card => (card.move_by === null ? [] : [card.move_by]));
  const by = dates.length > 0 ? deadlineLabel(Math.min(...dates)) : undefined;
  const words =
    asking.length === 1 ? casesCopy.notification.one : casesCopy.notification.several;
  return {id: NOTIFICATION_ID, title: words.title, body: words.body(by)};
}

export function announceCases(
  {cards, askingRead, replies}: CasesRead,
  station: string,
  notifier: Notifier,
  store: SecureStore,
): Promise<void> {
  return inTurn(async () => {
    const announced = await load(store);
    const {shownFor} = announced;
    // There is one notification. One made for another station goes, and that
    // station's cases are said again on the way back.
    if (shownFor !== undefined && shownFor !== station) {
      await notifier.withdraw(NOTIFICATION_ID);
      delete announced.keysByStation[shownFor];
      delete announced.missedByStation[shownFor];
      delete announced.shownFor;
    }
    const before = announced.keysByStation[station] ?? [];
    const asking = cards.filter(card => card.your_move !== null);
    const keys = asking.map(card => `${card.case_id}:${card.your_move}`);
    if (asking.length === 0) {
      await notifier.withdraw(NOTIFICATION_ID);
      delete announced.shownFor;
    } else {
      // Android drops a blocked notification without an error, and a case
      // recorded as announced then would never be.
      if (!(await notifier.allowed())) {
        return;
      }
      const content = contentFor(asking);
      if (keys.some(key => !before.includes(key))) {
        await notifier.display(content);
        announced.shownFor = station;
      } else {
        const shown = await notifier.shown(NOTIFICATION_ID);
        if (shown && (shown.title !== content.title || shown.body !== content.body)) {
          await notifier.display({...content, quiet: true});
        }
      }
    }
    const listed = new Set(cards.map(card => card.case_id));
    const unlisted = before.filter(key => !listed.has(key.slice(0, key.indexOf(':'))));
    const missedBefore = announced.missedByStation[station] ?? [];
    // A case left off a cut read has not ended. Nor has one that a read of
    // several replies missed once: it may have moved from one to another.
    const ended = (key: string) => askingRead && (replies < 2 || missedBefore.includes(key));
    const kept = unlisted.filter(key => !ended(key));
    announced.keysByStation[station] = [...keys, ...kept];
    announced.missedByStation[station] = askingRead
      ? kept
      : kept.filter(key => missedBefore.includes(key));
    await persist(announced, store);
  });
}

export function retractAllCases(notifier: Notifier | null, store: SecureStore): Promise<void> {
  return inTurn(async () => {
    await notifier?.withdraw(NOTIFICATION_ID);
    await store.delete(SecureStoreKeys.ANNOUNCED_CASES);
  });
}
