/**
 * @format
 *
 * A source-level guard for a crash Jest cannot reach. Android saves the screen
 * fragments when it destroys the activity, and react-native-screens throws if
 * they are built again from that state, so the activity must take its fragment
 * factory before the state is restored.
 */
/// <reference types="node" />
import {readFileSync} from 'fs';
import {join} from 'path';

const activity = readFileSync(
  join(__dirname, '..', 'android/app/src/main/java/org/railroadnetwork/mobile/MainActivity.kt'),
  'utf8',
);

test('screen fragments are not rebuilt from saved state', () => {
  const code = activity.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  expect(code).toMatch(
    /override fun onCreate\(savedInstanceState: Bundle\?\)\s*\{\s*supportFragmentManager\.fragmentFactory = RNScreensFragmentFactory\(\)\s*super\.onCreate\(savedInstanceState\)\s*\}/,
  );
});
