/**
 * @format
 *
 * Community tab (T1.4.1): shows the member's community when paired, prompts to
 * pair when not, and opens the Vouch flow.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {Community} from '../src/screens/main/Community';

const mockIdentity: {data?: {address: string; community?: string}} = {};
const mockCounts: {data?: {given: number; received: number}} = {};
const mockStanding: {data?: {band: string; composite: number; anchored: boolean}} = {};
jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useIdentity: () => mockIdentity,
  useVouchCounts: () => mockCounts,
  useReputation: () => mockStanding,
}));

const mockActive = {station: null, isLoading: false, needsChoice: false};
jest.mock('../src/network/useStation', () => ({
  useActiveStation: () => mockActive,
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function renderCommunity(navigation: any): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <Community navigation={navigation} route={{} as any} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}

const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text)).length > 0;

beforeEach(() => {
  mockIdentity.data = {address: 'rrn1qme', community: 'rrn-phase0'};
  mockStanding.data = undefined;
  mockActive.needsChoice = false;
});

test('shows the community when paired', async () => {
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'member of \u2068rrn-phase0\u2069')).toBe(true);
});

test('prompts to pair when there is no community yet', async () => {
  mockIdentity.data = {address: 'rrn1qme'};
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'Pair with a station')).toBe(true);
});

test('asks for a choice, not a pairing, when several stations are paired and none is chosen', async () => {
  mockIdentity.data = {address: 'rrn1qme'};
  mockActive.needsChoice = true;
  const navigation = {navigate: jest.fn()};
  const r = await renderCommunity(navigation);
  expect(hasText(r, 'Pair with a station')).toBe(false);
  expect(hasText(r, 'Choose a station to see its community.')).toBe(true);
  const choose = r.root.find(
    n => n.props.accessibilityRole === 'button' && textOf(n) === 'Choose' && typeof n.props.onPress === 'function',
  );
  await act(async () => {
    choose.props.onPress();
  });
  expect(navigation.navigate).toHaveBeenCalledWith('PairedStations');
});

test('the standing row shows the band and composite once known (T1.5.9)', async () => {
  mockStanding.data = {band: 'Member', composite: 2.1, anchored: true};
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'Member · 2.10')).toBe(true);
  expect(hasText(r, 'Anchored by a vouch')).toBe(true);
});

test('the standing row flags an unanchored member on the way in (T1.5.9)', async () => {
  // The state that otherwise reads as a broken app: real history, low score.
  mockStanding.data = {band: 'New', composite: 0.55, anchored: false};
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'Not anchored yet')).toBe(true);
});

test('the standing row never guesses a score before the station answers', async () => {
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'Your reputation')).toBe(true);
  expect(hasText(r, '0.00')).toBe(false);
});

test('the standing row opens the Standing screen', async () => {
  const navigation = {navigate: jest.fn()};
  const r = await renderCommunity(navigation);
  const row = r.root.find(n => n.props.accessibilityLabel === 'Your reputation');
  await act(async () => {
    row.props.onPress();
  });
  expect(navigation.navigate).toHaveBeenCalledWith('Standing');
});

test('the vouch row opens the Vouch flow', async () => {
  const navigation = {navigate: jest.fn()};
  const r = await renderCommunity(navigation);
  const row = r.root.find(n => n.props.accessibilityLabel === 'Vouch for someone');
  await act(async () => {
    row.props.onPress();
  });
  expect(navigation.navigate).toHaveBeenCalledWith('Vouch');
});

test('the Disputes group opens equivocation cases', async () => {
  const navigation = {navigate: jest.fn()};
  const r = await renderCommunity(navigation);
  expect(hasText(r, 'Disputes')).toBe(true);
  const row = r.root.find(
    n => n.props.accessibilityLabel === 'Equivocation cases' && typeof n.props.onPress === 'function',
  );
  await act(async () => {
    row.props.onPress();
  });
  expect(navigation.navigate).toHaveBeenCalledWith('EquivocationCases');
});

test('the vouch row speaks of no stake', async () => {
  const r = await renderCommunity({navigate: jest.fn()});
  expect(hasText(r, 'give your word on them')).toBe(true);
  expect(hasText(r, 'stake')).toBe(false);
});
