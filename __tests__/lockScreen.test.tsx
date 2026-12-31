/**
 * @format
 *
 * The lock screen says whether it was the passphrase or the phone that refused.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {Lock} from '../src/screens/main/Lock';
import type {UnlockResult} from '../src/wallet/WalletSession';

const mockUnlock = jest.fn<Promise<UnlockResult>, [string]>();
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({unlock: mockUnlock}),
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

async function submit(result: UnlockResult) {
  mockUnlock.mockResolvedValue(result);
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <Lock navigation={{navigate: jest.fn()} as any} route={{} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  const field = () =>
    r.root.find(
      n => n.props.accessibilityLabel === 'Passphrase' && typeof n.props.onChangeText === 'function',
    );
  await act(async () => {
    field().props.onChangeText('correct horse battery');
  });
  await act(async () => {
    field().props.onSubmitEditing();
  });
  return {shown: JSON.stringify(r.toJSON()), typed: field().props.value as string};
}

test('a wrong passphrase is said so, and cleared', async () => {
  const after = await submit('wrong-passphrase');

  expect(after.shown).toContain('That passphrase didn’t unlock your wallet.');
  expect(after.typed).toBe('');
});

test('a phone that will not release the wallet is not blamed on the passphrase', async () => {
  const after = await submit('unreadable');

  expect(after.shown).toContain('your passphrase was not checked');
  expect(after.shown).not.toContain('That passphrase');
  expect(after.typed).toBe('correct horse battery');
});
