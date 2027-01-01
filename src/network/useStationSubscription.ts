/**
 * Wires the subscribe long-poll (T1.3.5) into the app's lifecycle.
 *
 * Runs {@link runSubscription} for the active paired station whenever the wallet
 * is unlocked (so a {@link StationClient} exists) and a station is paired, and
 * tears it down otherwise. The event handler is deliberately minimal for M1.3:
 * any event may change the balance or the transaction view, so it invalidates the
 * ledger queries and lets Home/History refetch through their normal read path.
 * Local/background notifications are T1.3.6.
 *
 * The loop is gated implicitly on the foreground: {@link WalletSession} drops the
 * unlocked wallet when the app backgrounds, which nulls the client here and
 * aborts the poll. Mount {@link StationSubscription} once, high in the tree.
 */
import {useEffect} from 'react';
import {useQueryClient} from '@tanstack/react-query';

import {recheckUnseenPayments} from '../ledger/attempts';
import {caseKeys, ledgerKeys} from '../ledger/useLedger';
import {subscribeRestores} from '../ledger/walletMemory';
import {reportPass, resetReachability} from './connectivityStore';
import {runSubscription} from './stationSubscription';
import {useActiveStation, useStationClient} from './useStation';

/**
 * Starts/stops the subscribe loop as the unlocked wallet and active station come
 * and go. Returns nothing — it is a side-effect hook.
 */
export function useStationSubscription(): void {
  const client = useStationClient();
  const {station} = useActiveStation();
  const queryClient = useQueryClient();
  const address = station?.address ?? null;

  useEffect(() => {
    if (client === null || address === null) {
      // No unlocked client / no station: nothing to be reachable *to*. Clear any
      // stale verdict so the indicator reads online (nothing to be offline from).
      resetReachability();
      return;
    }
    const controller = new AbortController();
    // Refetch balance + activity; the read path renders the change.
    const refetch = () => {
      queryClient.invalidateQueries({queryKey: ledgerKeys.root}).catch(() => {});
    };
    let recheckFailed = false;
    const recheck = () => {
      recheckFailed = false;
      recheckUnseenPayments(client).catch(() => {
        recheckFailed = true;
      });
    };
    // A restore can leave no event behind to refetch on.
    const stopWatching = subscribeRestores(() => {
      refetch();
      recheck();
    });
    // One noticed while the app was locked had no one here to tell.
    recheck();
    runSubscription(client, address, {
      signal: controller.signal,
      onEvent: refetch,
      // The subscribe loop is the app's live connection to the station, so its
      // round-trips drive the connectivity indicator (no competing probe).
      // `reportPass` debounces failures, so a single reconnect blip doesn't flap
      // the pill — only a sustained run of failures reads as offline.
      onStatus: (reachable, tooLarge) => {
        reportPass(reachable, tooLarge);
        // A case can start to need the member with no event to say so
        // (ADR-0048), so every reply is a reason to ask.
        if (reachable) {
          queryClient
            .invalidateQueries({queryKey: caseKeys.list(address)}, {cancelRefetch: false})
            .catch(() => {});
        }
        if (reachable && recheckFailed) {
          recheck();
        }
      },
    }).catch(() => {});
    return () => {
      stopWatching();
      controller.abort();
      // The verdict is only meaningful while this loop runs.
      resetReachability();
    };
  }, [client, address, queryClient]);
}

/** A render-nothing component that runs {@link useStationSubscription}. */
export function StationSubscription(): null {
  useStationSubscription();
  return null;
}
