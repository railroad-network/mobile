import {useCallback, useEffect, useRef, useState} from 'react';

import {useWalletSession} from '../wallet/WalletSession';

export const PROPOSAL_DRAFT = 'proposal';
export const MEASURE_DRAFT = 'measure';
export const EMERGENCY_DRAFT = 'emergency';

const drafts = new Map<string, {owner: string; value: unknown}>();
const onRestore = new Map<string, Set<(value: unknown) => void>>();
const keyOf = (owner: string, name: string) => `${owner} ${name}`;
let cleared = 0;
/** The latest send from each draft, so that an earlier one puts nothing back. */
const latestSend = new Map<string, number>();
let sends = 0;

type Keep<T> = (next: T | ((was: T) => T)) => void;
type SendDraft<T> = <R extends {ok: boolean}>(
  send: () => Promise<R>,
  /** What to put back, where a failed send leaves more to keep than was typed. */
  refused?: (was: T, result: R) => T,
) => Promise<R>;

export function useDraft<T>(name: string, empty: T): [T, Keep<T>, SendDraft<T>] {
  const owner = useWalletSession().wallet?.address ?? '';
  const key = keyOf(owner, name);
  const [value, setValue] = useState<T>(() => (drafts.get(key)?.value as T | undefined) ?? empty);
  const latest = useRef(value);
  const onScreen = useRef(true);
  const show = useCallback((next: T) => {
    latest.current = next;
    setValue(next);
  }, []);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  // A send begun on a screen the lock took away can fail after this one opened.
  useEffect(() => {
    const readers = onRestore.get(key) ?? new Set();
    const read = (restored: unknown) => show(restored as T);
    onRestore.set(key, readers.add(read));
    return () => {
      readers.delete(read);
    };
  }, [key, show]);
  const keep = useCallback(
    (next: T | ((was: T) => T)) => {
      // A screen the lock took away may still hear from the station, and must
      // not write over what was typed on the one that replaced it.
      if (!onScreen.current) {
        return;
      }
      show(typeof next === 'function' ? (next as (was: T) => T)(latest.current) : next);
      drafts.set(key, {owner, value: latest.current});
    },
    [key, owner, show],
  );
  const sendDraft = useCallback<SendDraft<T>>(
    (send, refused) => dropWhileSending(key, () => onScreen.current, send, refused),
    [key],
  );
  return [value, keep, sendDraft];
}

/**
 * Keeps nothing of a draft while the station has it, so that a lock cannot bring
 * back text that has already gone. It returns if the station did not take it.
 */
async function dropWhileSending<T, R extends {ok: boolean}>(
  key: string,
  stillShown: () => boolean,
  send: () => Promise<R>,
  refused?: (was: T, result: R) => T,
): Promise<R> {
  const draft = drafts.get(key);
  const before = cleared;
  const mine = ++sends;
  latestSend.set(key, mine);
  drafts.delete(key);
  let result: R | undefined;
  try {
    result = await send();
    return result;
  } finally {
    if (result?.ok) {
      // What was touched on the way goes with what was sent.
      if (stillShown()) {
        drafts.delete(key);
      }
    } else if (
      latestSend.get(key) === mine &&
      draft !== undefined &&
      !drafts.has(key) &&
      before === cleared
    ) {
      const value =
        result !== undefined && refused ? refused(draft.value as T, result) : draft.value;
      drafts.set(key, {owner: draft.owner, value});
      onRestore.get(key)?.forEach(read => read(value));
    }
  }
}

const written = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.trim() !== ''
    : typeof value === 'object' && value !== null && Object.values(value).some(written);

export function hasDrafts(): boolean {
  return [...drafts.values()].some(draft => written(draft.value));
}

export function dropDraft(owner: string, name: string): void {
  drafts.delete(keyOf(owner, name));
}

export function clearDrafts(staying?: string): void {
  cleared += 1;
  for (const [key, draft] of drafts) {
    if (draft.owner !== staying) {
      drafts.delete(key);
    }
  }
}
