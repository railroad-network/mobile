import {useEffect, useState} from 'react';

/** A poll whose reply has not changed renders nothing. */
export function usePassed(unixSeconds: number | undefined): boolean {
  const [, setRang] = useState(0);
  useEffect(() => {
    if (unixSeconds === undefined) {
      return;
    }
    const wait = (unixSeconds + 1) * 1000 - Date.now();
    if (wait <= 0) {
      return;
    }
    const timer = setTimeout(() => setRang(unixSeconds), wait);
    return () => clearTimeout(timer);
  }, [unixSeconds]);
  return unixSeconds !== undefined && Date.now() / 1000 > unixSeconds;
}
