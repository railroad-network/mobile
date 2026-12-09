/**
 * Hooks that bind the app to its paired station (T1.3.4).
 *
 * The ledger screens read through a {@link StationClient}, which needs two
 * things: the unlocked wallet (from the {@link WalletSession}) and the station
 * to talk to. This module supplies the second — the device's *active* paired
 * station — and assembles the client from both.
 *
 * The active station is the user's stored choice (see
 * {@link chooseActiveStation}): the only paired station when there is one, and
 * otherwise whichever the user picked. With several paired and none picked there
 * is no active station and the app asks.
 */
import {useCallback, useMemo} from 'react';
import {useQuery, useQueryClient, type UseQueryResult} from '@tanstack/react-query';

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

/**
 * Query keys for the station list and choice. Every other query holds data from
 * the active station, so these share a root that a switch can spare.
 */
export const stationKeys = {
  root: ['stations'] as const,
  paired: ['stations', 'paired'] as const,
  active: ['stations', 'active'] as const,
};

/** The paired stations, newest-first is not required (sorted by address). */
export function usePairedStations(): UseQueryResult<PairedStation[]> {
  return useQuery({queryKey: stationKeys.paired, queryFn: () => loadPairedStations()});
}

async function loadActiveStationChoice(): Promise<ActiveStationChoice> {
  return chooseActiveStation(await loadPairedStations(), await getActiveStationAddress());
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
    station: data?.station ?? null,
    isLoading,
    needsChoice: data?.needsChoice ?? false,
  };
}

/**
 * Returns a function that re-reads the active station after the paired list or
 * the choice changed. When the active station changed, it also drops every
 * cached station-scoped query.
 *
 * The removal and the new choice land together, with no await between them, so
 * no screen renders the previous station's data under the new station. Removing
 * rather than resetting matters: ledger query keys do not name the station, and a
 * reset would refetch at once through the previous station's client.
 */
export function useRefreshActiveStation(): () => Promise<ActiveStationChoice> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    const choice = await loadActiveStationChoice();
    const previous = queryClient.getQueryData<ActiveStationChoice>(stationKeys.active);
    if (previous === undefined || previous.station?.address !== choice.station?.address) {
      queryClient.removeQueries({
        predicate: query => query.queryKey[0] !== stationKeys.root[0],
      });
    }
    queryClient.setQueryData(stationKeys.active, choice);
    await queryClient.invalidateQueries({queryKey: stationKeys.paired});
    return choice;
  }, [queryClient]);
}

/** Returns a function that makes a paired station the active one. */
export function useSetActiveStation(): (address: string) => Promise<ActiveStationChoice> {
  const refresh = useRefreshActiveStation();
  return useCallback(
    async (address: string) => {
      await setActiveStation(address);
      return refresh();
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
