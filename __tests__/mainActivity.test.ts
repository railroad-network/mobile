/**
 * Android saves the screen fragments when it destroys the activity, and
 * react-native-screens throws if they are built again from that state, so the
 * activity must take its fragment factory before the state is restored.
 */
/// <reference types="node" />
import {readFileSync} from 'fs';
import {join} from 'path';

const activity = readFileSync(
  join(__dirname, '..', 'android/app/src/main/java/org/railroadnetwork/mobile/MainActivity.kt'),
  'utf8',
);

test('MainActivity sets RNScreensFragmentFactory before super.onCreate', () => {
  const code = activity.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  expect(code).toContain('import com.swmansion.rnscreens.fragment.restoration.RNScreensFragmentFactory');
  expect(code).toMatch(
    /override fun onCreate\(savedInstanceState: Bundle\?\)\s*\{[^}]*fragmentFactory = RNScreensFragmentFactory\(\)[^}]*super\.onCreate\(savedInstanceState\)/,
  );
});
