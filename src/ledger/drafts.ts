import {useCallback, useState} from 'react';

import {useWalletSession} from '../wallet/WalletSession';

export const PROPOSAL_DRAFT = 'proposal';

const drafts = new Map<string, {owner: string; value: unknown}>();
const keyOf = (owner: string, name: string) => `${owner} ${name}`;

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

export function clearDrafts(staying?: string): void {
  for (const [key, draft] of drafts) {
    if (draft.owner !== staying) {
      drafts.delete(key);
    }
  }
}
