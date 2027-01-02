/**
 * What a member has typed and not yet sent. It is held in memory and nowhere
 * else: it is still there after the app locks, and gone when the app is closed,
 * when it is sent, or when another identity takes the phone. A draft is kept
 * under the address that typed it, so no other wallet is shown it.
 */
import {useCallback, useState} from 'react';

import {useWalletSession} from '../wallet/WalletSession';

export const PROPOSAL_DRAFT = 'proposal';

const drafts = new Map<string, {owner: string; value: unknown}>();
const keyOf = (owner: string, name: string) => `${owner} ${name}`;

/** A form's state that outlives its screen. `empty` is what a new one holds. */
export function useDraft<T>(name: string, empty: T): [T, (value: T) => void] {
  const owner = useWalletSession().wallet?.address ?? '';
  const [value, setValue] = useState<T>(
    () => (drafts.get(keyOf(owner, name))?.value as T | undefined) ?? empty,
  );
  const keep = useCallback(
    (next: T) => {
      drafts.set(keyOf(owner, name), {owner, value: next});
      setValue(next);
    },
    [owner, name],
  );
  return [value, keep];
}

export function dropDraft(owner: string, name: string): void {
  drafts.delete(keyOf(owner, name));
}

/** Drops every draft but those `staying` typed. */
export function clearDrafts(staying?: string): void {
  for (const [key, draft] of drafts) {
    if (draft.owner !== staying) {
      drafts.delete(key);
    }
  }
}
