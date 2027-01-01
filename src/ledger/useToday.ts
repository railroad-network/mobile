import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

const CHECK_MS = 30_000;

const startOfToday = () => new Date(Date.now()).setHours(0, 0, 0, 0);

/**
 * Local midnight at the start of today, in milliseconds. Re-renders the caller
 * when the day changes, so a screen left open does not keep yesterday's "Today".
 */
export function useToday(): number {
  const today = startOfToday();
  const [, setSeen] = useState(today);
  useEffect(() => {
    const check = () => setSeen(startOfToday());
    const timer = setInterval(check, CHECK_MS);
    // A timer does not run while the phone sleeps.
    const appState = AppState.addEventListener('change', check);
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, []);
  return today;
}
