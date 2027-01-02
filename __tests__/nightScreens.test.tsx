/**
 * @format
 *
 * Every label on a dark screen can be read. Renders the screens painted on the
 * night canvas, and the shared pieces under a dark system theme, and measures
 * each piece of text against what is drawn behind it (WCAG 2.1, 4.5:1).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {StyleSheet, View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {Badge, Banner, Button, Card, Field, ScreenHeader, Text} from '../src/components';
import {Lock} from '../src/screens/main/Lock';
import {Welcome} from '../src/screens/onboarding/Welcome';
import {ThemeProvider, useTheme} from '../src/theme';
import type {UnlockResult} from '../src/wallet/WalletSession';

let mockScheme: 'light' | 'dark' = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme,
}));

const mockUnlock = jest.fn<Promise<UnlockResult>, [string]>();
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({unlock: mockUnlock}),
}));
jest.mock('../src/screens/onboarding/OnboardingContext', () => ({
  useOnboarding: () => ({setRecoveredWallet: jest.fn()}),
}));
jest.mock('../src/ledger/drafts', () => ({hasDrafts: () => true}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Json = ReactTestRenderer.ReactTestRendererJSON;
type Label = {text: string; color: string; behind: string};

/** Every string drawn, with its colour and the nearest fill behind it. */
function labels(node: Json | string, behind: string, color: string, out: Label[]): Label[] {
  if (typeof node === 'string') {
    out.push({text: node, color, behind});
    return out;
  }
  const style = StyleSheet.flatten(node.props.style) ?? {};
  // WCAG asks no contrast of a control that cannot be used.
  if (node.props.accessibilityState?.disabled === true) {
    return out;
  }
  const fill = typeof style.backgroundColor === 'string' ? style.backgroundColor : undefined;
  const nextBehind = fill !== undefined && fill !== 'transparent' ? fill : behind;
  const nextColor = typeof style.color === 'string' ? style.color : color;
  if (node.type === 'TextInput') {
    out.push({text: `input ${node.props.accessibilityLabel}`, color: nextColor, behind: nextBehind});
  }
  for (const child of node.children ?? []) {
    labels(child, nextBehind, nextColor, out);
  }
  return out;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function unreadable(r: ReactTestRenderer.ReactTestRenderer): string[] {
  const roots = ([] as (Json | string)[]).concat(r.toJSON() ?? []);
  const all = roots.flatMap(root => labels(root, 'nothing', 'nothing', []));
  expect(all.length).toBeGreaterThan(0);
  return all
    .filter(({color, behind}) => !(ratio(color, behind) >= 4.5))
    .map(l => `${l.text}: ${l.color} on ${l.behind}`);
}

async function render(element: React.ReactElement) {
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>{element}</ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

const navigation = {navigate: jest.fn()} as any;

async function lockScreenAfter(result: UnlockResult) {
  mockUnlock.mockResolvedValue(result);
  const r = await render(<Lock navigation={navigation} route={{} as any} />);
  const field = () => r.root.find(n => typeof n.props.onChangeText === 'function');
  await act(async () => field().props.onChangeText('correct horse battery'));
  await act(async () => field().props.onSubmitEditing());
  // A wrong passphrase is cleared, which disables the button again.
  await act(async () => field().props.onChangeText('x'));
  await act(async () => field().props.onChangeText('correct horse battery'));
  await act(async () => field().props.onSubmitEditing());
  return r;
}

describe.each(['light', 'dark'] as const)('the night screens, %s system theme', scheme => {
  beforeEach(() => {
    mockScheme = scheme;
  });

  test('the lock screen, typing', async () => {
    const r = await render(<Lock navigation={navigation} route={{} as any} />);
    await act(async () =>
      r.root.find(n => typeof n.props.onChangeText === 'function').props.onChangeText('abc'),
    );
    expect(unreadable(r)).toEqual([]);
  });

  test.each(['wrong-passphrase', 'unreadable', 'prompt-not-passed'] as const)(
    'the lock screen after %s',
    async result => {
      expect(unreadable(await lockScreenAfter(result))).toEqual([]);
    },
  );

  test('the welcome screen', async () => {
    const r = await render(<Welcome navigation={navigation} route={{} as any} />);
    expect(unreadable(r)).toEqual([]);
  });
});

function Pieces() {
  const {colors} = useTheme();
  const tones = ['info', 'success', 'warning', 'danger'] as const;
  return (
    <View style={{backgroundColor: colors.bg}}>
      <ScreenHeader title="Title" subtitle="Subtitle" onBack={() => {}} />
      {(['primary', 'secondary', 'ghost', 'danger', 'accent'] as const).map(variant => (
        <Button key={variant} variant={variant}>
          {`${variant} button`}
        </Button>
      ))}
      {tones.map(tone => (
        <Banner key={tone} variant={tone} title={`${tone} banner`}>
          Banner body
        </Banner>
      ))}
      {[...tones, 'neutral' as const, 'accent' as const].map(tone => (
        <Badge key={tone} variant={tone}>{`${tone} badge`}</Badge>
      ))}
      <Card>
        <Text color={colors.textSecondary}>secondary in a card</Text>
        <Text color={colors.textMuted}>muted in a card</Text>
        <Text color={colors.primary}>primary in a card</Text>
        <Field label="Label" hint="Hint" value="typed" onChangeText={() => {}} />
        <Field label="Label" error="Error" value="typed" onChangeText={() => {}} />
      </Card>
    </View>
  );
}

test('the shared pieces under a dark system theme', async () => {
  mockScheme = 'dark';
  expect(unreadable(await render(<Pieces />))).toEqual([]);
});
