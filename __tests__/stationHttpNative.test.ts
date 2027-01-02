/**
 * @format
 *
 * Android's guard drops a reply's headers before JavaScript sees them.
 */
import {readFileSync} from 'fs';
import {join} from 'path';

import {SEALED_REPLY_HEADER} from '../src/network/stationHttp';

test('Android lets through the one reply header the app reads', () => {
  const guard = readFileSync(
    join(__dirname, '../android/app/src/main/java/org/railroadnetwork/mobile/StationHttpClient.kt'),
    'utf8',
  );
  expect(SEALED_REPLY_HEADER).toBe('x-rrn-sealed-reply');
  expect(guard).toContain(`"${SEALED_REPLY_HEADER}"`);
});
