/**
 * Hooks that bind the app to its paired station (T1.3.4).
 *
 * The ledger screens read through a {@link StationClient}, which needs two
 * things: the unlocked wallet (from the {@link WalletSession}) and the station
 * to talk to. This module supplies the second — the device's *active* paired
 * station — and assembles the client from both.
 */
import {useCallback, useMemo} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';

import {useWalletSession} from '../wallet/WalletSession';
import {
  chooseActiveStation,
  getActiveStationAddress,
  loadPairedStations,
  setActiveStation,
  type ActiveStationChoice,
  type PairedStation,
} from './pairedStation';
import {StationClient} from './StationClient';

export const stationKeys = {
  root: ['stations'] as const,
  active: ['stations', 'active'] as const,
};

export type ActiveStationRead = ActiveStationChoice | {kind: 'unreadable'};

async function loadActiveStationChoice(): Promise<ActiveStationChoice> {
  return chooseActiveStation(await loadPairedStations(), await getActiveStationAddress());
}

function activeAddressOf(choice: ActiveStationChoice): string | null {
  return choice.kind === 'chosen' ? choice.station.address : null;
}

/**
 * The active paired station, or `null` if there is none. The `isLoading` flag
 * distinguishes "still checking" from "definitely none" so a screen can tell a
 * first-run empty state from a spinner; `needsChoice` says several are paired
 * and the user has to pick one.
 */
export function useActiveStation(): {
  station: PairedStation | null;
  isLoading: boolean;
  needsChoice: boolean;
} {
  const {data, isLoading} = useQuery({
    queryKey: stationKeys.active,
    queryFn: loadActiveStationChoice,
  });
  return {
    station: data?.kind === 'chosen' ? data.station : null,
    isLoading,
    needsChoice: data?.kind === 'needsChoice',
  };
}

/**
 * Returns a function that re-reads the active station after the paired list or
 * the choice changed, and drops every cached query outside `stationKeys.root`
 * when the active station changed. Resolves to `unreadable` when the choice could
 * not be read; the choice is then refetched.
 */
export function useRefreshActiveStation(): () => Promise<ActiveStationRead> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    let choice: ActiveStationChoice;
    try {
      choice = await loadActiveStationChoice();
    } catch {
      queryClient.invalidateQueries({queryKey: stationKeys.root}).catch(() => {});
      return {kind: 'unreadable'};
    }
    // A fetch that read the choice before the write would otherwise land later and undo it.
    await queryClient.cancelQueries({queryKey: stationKeys.active});
    const previous = queryClient.getQueryData<ActiveStationChoice>(stationKeys.active);
    if (previous === undefined || activeAddressOf(previous) !== activeAddressOf(choice)) {
      queryClient.removeQueries({
        predicate: query => query.queryKey[0] !== stationKeys.root[0],
      });
    }
    queryClient.setQueryData(stationKeys.active, choice);
    return choice;
  }, [queryClient]);
}

/**
 * Returns a function that makes a paired station the active one. It throws only
 * when the choice was not saved; once saved, a failed re-read is left to the
 * next fetch of the active station.
 */
export function useSetActiveStation(): (address: string) => Promise<void> {
  const refresh = useRefreshActiveStation();
  return useCallback(
    async (address: string) => {
      await setActiveStation(address);
      await refresh();
    },
    [refresh],
  );
}

/**
 * A {@link StationClient} bound to the unlocked wallet and the active station, or
 * `null` when either is missing (locked, or no active station). Memoized on the
 * wallet identity and station so it is stable across renders.
 */
export function useStationClient(): StationClient | null {
  const {wallet} = useWalletSession();
  const {station} = useActiveStation();
  return useMemo(() => {
    if (wallet === null || station === null) {
      return null;
    }
    return new StationClient(wallet, station.address);
  }, [wallet, station]);
}
