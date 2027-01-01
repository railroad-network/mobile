import {useEffect, useState} from 'react';

/**
 * Whether the unix second `instant` is over, rendering again when it becomes so.
 * A poll whose reply has not changed renders nothing.
 */
export function usePassed(instant: number | undefined): boolean {
  const [, setRang] = useState(0);
  useEffect(() => {
    if (instant === undefined) {
      return;
    }
    const wait = (instant + 1) * 1000 - Date.now();
    if (wait <= 0) {
      return;
    }
    const timer = setTimeout(() => setRang(instant), wait);
    return () => clearTimeout(timer);
  }, [instant]);
  return instant !== undefined && Date.now() / 1000 > instant;
}
