import {useCallback, useEffect, useRef, useState} from 'react';

import {useWalletSession} from '../wallet/WalletSession';

export const PROPOSAL_DRAFT = 'proposal';

const drafts = new Map<string, {owner: string; value: unknown}>();
const keyOf = (owner: string, name: string) => `${owner} ${name}`;
let cleared = 0;

export function useDraft<T>(
  name: string,
  empty: T,
): [
  T,
  (next: T | ((was: T) => T)) => void,
  <R extends {ok: boolean}>(send: () => Promise<R>) => Promise<R>,
] {
  const owner = useWalletSession().wallet?.address ?? '';
  const [value, setValue] = useState<T>(
    () => (drafts.get(keyOf(owner, name))?.value as T | undefined) ?? empty,
  );
  const latest = useRef(value);
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const keep = useCallback(
    (next: T | ((was: T) => T)) => {
      if (!onScreen.current) {
        return;
      }
      latest.current = typeof next === 'function' ? (next as (was: T) => T)(latest.current) : next;
      drafts.set(keyOf(owner, name), {owner, value: latest.current});
      setValue(latest.current);
    },
    [owner, name],
  );
  const sendDraft = useCallback(
    <R extends {ok: boolean}>(send: () => Promise<R>) => dropWhileSending(keyOf(owner, name), send),
    [owner, name],
  );
  return [value, keep, sendDraft];
}

async function dropWhileSending<R extends {ok: boolean}>(key: string, send: () => Promise<R>): Promise<R> {
  const draft = drafts.get(key);
  const before = cleared;
  drafts.delete(key);
  let taken = false;
  try {
    const result = await send();
    taken = result.ok;
    return result;
  } finally {
    if (!taken && draft !== undefined && !drafts.has(key) && before === cleared) {
      drafts.set(key, draft);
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
