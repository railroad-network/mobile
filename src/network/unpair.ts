/**
 * Unpairing: what this phone forgets when the member removes a station.
 *
 * The request nonce is kept. The station never lowers a member's nonce mark, on
 * unpair or on a later pairing (ADR-0008, Clarification of 2026-10-14, Part B).
 */
import {getSecureStore, type SecureStore} from '../crypto/SecureStore';
import {getPrefs} from '../notifications/notificationPrefs';
import {disableBackgroundSync} from './backgroundCredential';
import {loadPairedStations, removePairedStation} from './pairedStation';
import {clearCursor} from './stationCursor';

/**
 * Forgets the station at `address`: with the last station the background copy of
 * the key, which nothing can use any more, then the event bookmark, then the
 * pairing record. The record goes last because it keeps the station listed, so
 * that after a failure the member can unpair again.
 *
 * `onBackgroundSyncOff` is called if this turned background sync off, also when
 * a later step then fails.
 */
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
  await removePairedStation(address, store);
}
