import {useEffect} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';

import {getSecureStore} from '../crypto/SecureStore';
import {useStationClient} from '../network/useStation';
import type {StationInquiryThread, StationMyInquiryRow} from '../network/StationClient';
import {getNotifier} from '../notifications/Notifications';
import {inquiryNotificationId} from '../notifications/inquiryNotification';
import {useWalletSession} from '../wallet/WalletSession';
import {isUnread, markInquirySeen, readInquiryNews} from './inquiryNews';

const THREADS_PER_LOOK = 20;

const newsKey = (station: string | null) => ['marketplace', 'inquiryNews', station] as const;

export function useUnreadInquiries(listed: StationMyInquiryRow[] | undefined): Set<string> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const station = client?.stationAddress ?? null;
  const {data} = useQuery({
    queryKey: [
      ...newsKey(station),
      wallet?.address,
      listed?.map(row => `${row.inquiry_id}:${row.state}:${row.last_activity_at}`),
    ],
    enabled: client !== null && wallet !== null && listed !== undefined,
    // The list is read again here: a cached one can be older than what the
    // thread screen has already marked.
    queryFn: async (): Promise<string[]> => {
      const {marks, gone} = await readInquiryNews(
        (await client!.myInquiries()).inquiries,
        id => client!.inquiryThread(id),
        station!,
        wallet!.address,
        getSecureStore(),
        {limit: THREADS_PER_LOOK},
      );
      for (const id of gone) {
        await getNotifier()?.withdraw(inquiryNotificationId(id));
      }
      return Object.keys(marks).filter(id => isUnread(marks[id]));
    },
    staleTime: 0,
  });
  return new Set(data);
}

export function useMarkInquirySeen(thread: StationInquiryThread | undefined): void {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  const station = client?.stationAddress;
  const self = wallet?.address;
  useEffect(() => {
    if (thread === undefined || station === undefined || self === undefined) {
      return;
    }
    (async () => {
      await markInquirySeen(thread, station, self, getSecureStore());
      await getNotifier()?.withdraw(inquiryNotificationId(thread.inquiry_id));
      await queryClient.invalidateQueries({queryKey: newsKey(station)});
    })().catch(() => {});
  }, [thread, station, self, queryClient]);
}
