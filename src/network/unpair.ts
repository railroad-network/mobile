/**
 * Unpairing: what this phone forgets when the member removes a station.
 *
 * The request nonce is kept. The station never lowers a member's nonce mark, on
 * unpair or on a later pairing (ADR-0008, Clarification of 2026-10-14, Part B).
 */
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {retractAllCases} from '../notifications/caseNotification';
import {forgetInquiries} from '../notifications/inquiryNotification';
import {getNotifier} from '../notifications/Notifications';
import {getPrefs} from '../notifications/notificationPrefs';
import {disableBackgroundSync} from './backgroundCredential';
import {loadPairedStations, removePairedStation} from './pairedStation';
import {clearCursor} from './stationCursor';

export async function unpairStation(
  address: string,
  onBackgroundSyncOff: () => void,
  store: SecureStore = getSecureStore(),
): Promise<void> {
  const stations = await loadPairedStations(store);
  if (stations.every(s => s.address === address)) {
    const {backgroundSyncEnabled} = await getPrefs(store);
    await disableBackgroundSync(store);
    if (backgroundSyncEnabled) {
      onBackgroundSyncOff();
    }
  }
  await clearCursor(address, store);
  await retractAllCases(getNotifier(), store).catch(() => {});
  await forgetInquiries(getNotifier(), store, address).catch(() => {});
  await removePairedStation(address, store);
}
