/**
 * @format
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {Pair} from '../src/screens/join/Pair';
import type {Station} from '../src/network/Discovery';
import {loadWallet} from '../src/wallet/Wallet';
import {requestPairing} from '../src/network/Pairing';
import {
  addPairedStation,
  getActiveStationAddress,
  loadPairedStations,
  setActiveStation,
  type PairedStation,
} from '../src/network/pairedStation';
import {useWalletSession} from '../src/wallet/WalletSession';

jest.mock('../src/wallet/Wallet', () => ({loadWallet: jest.fn()}));
jest.mock('../src/network/Pairing', () => ({requestPairing: jest.fn()}));
jest.mock('../src/network/pairedStation', () => ({
  addPairedStation: jest.fn(),
  chooseActiveStation: jest.requireActual('../src/network/pairedStation')
    .chooseActiveStation,
  getActiveStationAddress: jest.fn(),
  loadPairedStations: jest.fn(),
  setActiveStation: jest.fn(),
}));
jest.mock('../src/wallet/WalletSession', () => ({useWalletSession: jest.fn()}));

const mockLoadWallet = loadWallet as jest.Mock;
const mockRequestPairing = requestPairing as jest.Mock;
const mockAddPairedStation = addPairedStation as jest.Mock;
const mockLoadPaired = loadPairedStations as jest.Mock;
const mockGetActive = getActiveStationAddress as jest.Mock;
const mockSetActive = setActiveStation as jest.Mock;
const mockUseWalletSession = useWalletSession as jest.Mock;
const mockAdopt = jest.fn();
const mockRefresh = jest.fn();

const station: Station = {
  name: 'Railroad Station — Evening Ridge',
  host: 'railroad-station-evening-ridge.local.',
  port: 7500,
  origin: 'discovered',
  address: 'rrn1evening',
  version: '0.1.0',
};

const evening: PairedStation = {
  address: 'rrn1evening',
  host: station.host,
  port: station.port,
  pairedAt: 1,
  name: station.name,
};
const forest: PairedStation = {
  address: 'rrn1forest',
  host: 'forest.local',
  port: 7500,
  pairedAt: 1,
  name: 'Forest Hall',
};

const mockParentNav = {navigate: jest.fn()};
const mockNav = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  getParent: () => mockParentNav,
};

const PHONE_ADDRESS = 'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';

const fakeWallet = {address: PHONE_ADDRESS} as never;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseWalletSession.mockReturnValue({adopt: mockAdopt, refresh: mockRefresh});
  mockLoadWallet.mockResolvedValue(fakeWallet);
  mockRequestPairing.mockResolvedValue({
    ok: true,
    stationAddress: 'rrn1evening',
    code: 'E60BP-QR3NW',
    host: station.host,
    port: station.port,
  });
  mockAddPairedStation.mockResolvedValue(undefined);
  mockLoadPaired.mockResolvedValue([evening]);
  mockGetActive.mockResolvedValue('rrn1evening');
  mockSetActive.mockResolvedValue(undefined);
});

function anotherStationActive() {
  mockLoadPaired.mockResolvedValue([evening, forest]);
  mockGetActive.mockResolvedValue('rrn1forest');
}

function render(
  origin: 'onboarding' | 'settings' = 'settings',
  chosen: Station = station,
) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    tree = ReactTestRenderer.create(
      <QueryClientProvider client={new QueryClient()}>
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, left: 0, right: 0, bottom: 34},
          }}>
          <ThemeProvider>
            <Pair
              navigation={mockNav as never}
              route={
                {key: 'Pair', name: 'Pair', params: {station: chosen, origin}} as never
              }
            />
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  return tree;
}

function drawnStrings(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root
    .findAll(node => typeof node.type === 'string' && node.children.length > 0)
    .flatMap(node => node.children)
    .filter((child): child is string => typeof child === 'string');
}

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  return drawnStrings(tree).join(' ');
}

function setText(
  tree: ReactTestRenderer.ReactTestRenderer,
  label: string,
  value: string,
) {
  const input = tree.root.find(
    node => node.props.accessibilityLabel === label && node.props.onChangeText,
  );
  act(() => input.props.onChangeText(value));
}

async function pressLabelled(
  tree: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  const target = tree.root.find(
    node => node.props.accessibilityLabel === label && node.props.onPress,
  );
  await act(async () => {
    await target.props.onPress();
  });
}

/** Enter the passphrase and run the handshake to the confirm step. */
async function unlock(tree: ReactTestRenderer.ReactTestRenderer) {
  setText(tree, 'Your wallet passphrase', 'correct horse');
  await pressLabelled(tree, 'Contact station');
}

describe('Pairing screen', () => {
  it('shows which station it will pair with', () => {
    const tree = render();
    expect(textOf(tree)).toContain('Railroad Station — Evening Ridge');
    expect(textOf(tree)).toContain('railroad-station-evening-ridge.local.');
    // The station card carries a station avatar (StarMark tile).
    const avatar = tree.root.find(
      node =>
        node.props.accessibilityLabel === 'Station' &&
        node.props.accessibilityRole === 'image',
    );
    expect(avatar).toBeTruthy();
  });

  it('names which passphrase to enter, not the station’s', () => {
    // A tester entered the station's passphrase here; the field and its hint
    // now say plainly it wants the wallet passphrase.
    const text = textOf(render());
    expect(text).toContain('Your wallet passphrase');
    expect(text).toContain('The one you unlock this app with — not the station’s.');
  });

  it('runs the handshake and shows the confirmation code', async () => {
    const tree = render();
    await unlock(tree);

    expect(mockLoadWallet).toHaveBeenCalledWith('correct horse');
    expect(mockRequestPairing).toHaveBeenCalledWith(station, fakeWallet);
    const text = textOf(tree);
    expect(text).toContain('Check the code');
    expect(text).toContain('E60BP-QR3NW');
    // Nothing is persisted until the user confirms.
    expect(mockAddPairedStation).not.toHaveBeenCalled();
  });

  it('the confirm step shows the code and the phone’s own address', async () => {
    const tree = render();
    await unlock(tree);

    const text = textOf(tree);
    expect(text).toContain('Show this code and your phone’s address to whoever runs the station.');
    expect(text).not.toContain('pair-mobile');
    expect(text).toContain('Your phone');
    expect(text).toContain('rrn190u2l…l67ar');
    expect(text).toContain(PHONE_ADDRESS);
    expect(
      tree.root.find(node => node.props.children === PHONE_ADDRESS && node.props.selectable)
        .props.selectable,
    ).toBe(true);
    expect(
      tree.root.find(
        node =>
          node.props.accessibilityLabel === 'Confirmation code E 6 0 B P Q R 3 N W',
      ).props.children,
    ).toBe('E60BP-QR3NW');
  });

  it('persists the station on confirm and lands on the paired step', async () => {
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    expect(mockAddPairedStation).toHaveBeenCalledTimes(1);
    const saved = mockAddPairedStation.mock.calls[0][0];
    expect(saved).toMatchObject({
      address: 'rrn1evening',
      host: station.host,
      port: station.port,
    });
    expect(typeof saved.pairedAt).toBe('number');
    expect(textOf(tree)).toContain('Paired');
  });

  it('adopts the wallet into the app when paired during onboarding', async () => {
    const tree = render('onboarding');
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    // The onboarding hand-off: the paired step enters the app rather than
    // returning to the tabs.
    const text = textOf(tree);
    expect(text).toContain('You’re all set');
    await pressLabelled(tree, 'Enter Railroad');

    expect(mockAdopt).toHaveBeenCalledWith(fakeWallet);
    expect(mockNav.navigate).not.toHaveBeenCalled();
  });

  it('finishes with one button when the new station is the active one', async () => {
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    const text = textOf(tree);
    expect(text).not.toContain('Keep using the other station');
    await pressLabelled(tree, 'Done');
    expect(mockParentNav.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Settings'});
  });

  it('asks which station to use when another is already active', async () => {
    anotherStationActive();
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    const text = textOf(tree);
    expect(text).toContain('“\u2068Railroad Station — Evening Ridge\u2069”');
    expect(text).toContain('“\u2068Forest Hall\u2069”');
    expect(text).toContain('rrn1forest');
    expect(text).not.toContain('Done');

    await pressLabelled(tree, 'Use this station now');
    expect(mockSetActive).toHaveBeenCalledWith('rrn1evening');
    expect(mockParentNav.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Settings'});
  });

  it('never puts a station’s name inside the app’s own sentence', async () => {
    const tree = render();
    const named = () =>
      drawnStrings(tree).filter(line => line.includes(station.name));
    const quoted = ['“\u2068Railroad Station — Evening Ridge\u2069”'];

    expect(named()).toEqual(quoted);
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');
    expect(named()).toEqual(quoted);
    expect(textOf(tree)).toContain('rrn1evening');
  });

  it('quotes no name for a station the member typed in', async () => {
    const tree = render('settings', {
      name: '192.168.1.10',
      host: '192.168.1.10',
      port: 7500,
      origin: 'manual',
    });

    expect(textOf(tree)).not.toContain('“');
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');
    expect(textOf(tree)).not.toContain('“');
  });

  it('keeps the current station when asked to', async () => {
    anotherStationActive();
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    await pressLabelled(tree, 'Keep using the other station');
    expect(mockSetActive).not.toHaveBeenCalled();
    expect(mockParentNav.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Settings'});
  });

  it('stays on the paired step and says so when the switch fails', async () => {
    anotherStationActive();
    mockSetActive.mockRejectedValue(new Error('keystore write failed'));
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    await pressLabelled(tree, 'Use this station now');

    expect(textOf(tree)).toContain('Couldn’t switch to this station.');
    expect(mockParentNav.navigate).not.toHaveBeenCalled();
  });

  it('a saved pairing whose choice cannot be re-read still finishes', async () => {
    anotherStationActive();
    mockGetActive.mockRejectedValue(new Error('keystore read failed'));
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    const text = textOf(tree);
    expect(mockAddPairedStation).toHaveBeenCalledTimes(1);
    expect(text).not.toContain('Couldn’t save the pairing');
    expect(text).not.toContain('Keep using the other station');
    await pressLabelled(tree, 'Done');
    expect(mockParentNav.navigate).toHaveBeenCalledWith('Tabs', {screen: 'Settings'});
  });

  it('never asks during onboarding', async () => {
    anotherStationActive();
    const tree = render('onboarding');
    await unlock(tree);
    await pressLabelled(tree, 'Codes match — pair');

    expect(textOf(tree)).not.toContain('Keep using the other station');
    await pressLabelled(tree, 'Enter Railroad');
    expect(mockAdopt).toHaveBeenCalledWith(fakeWallet);
  });

  it('does not persist and backs out when the codes do not match', async () => {
    const tree = render();
    await unlock(tree);
    await pressLabelled(tree, 'They don’t match');

    expect(mockAddPairedStation).not.toHaveBeenCalled();
    expect(mockNav.goBack).toHaveBeenCalled();
  });

  it('warns and stays put when the station cannot be verified', async () => {
    mockRequestPairing.mockResolvedValue({ok: false, error: 'unverified'});
    const tree = render();
    await unlock(tree);

    const text = textOf(tree);
    expect(text).toContain('didn’t prove it holds its identity key');
    expect(text).not.toContain('Check the code');
    expect(mockAddPairedStation).not.toHaveBeenCalled();
  });

  it('warns not to pair when a different station answered', async () => {
    mockRequestPairing.mockResolvedValue({ok: false, error: 'station-mismatch'});
    const tree = render();
    await unlock(tree);

    const text = textOf(tree);
    expect(text).toContain(
      'A different station answered than the one you chose. Don’t pair — check the network and try again.',
    );
    expect(text).not.toContain('Check the code');
  });

  it('says the station needs updating when it predates this pairing', async () => {
    mockRequestPairing.mockResolvedValue({ok: false, error: 'station-outdated'});
    const tree = render();
    await unlock(tree);

    expect(textOf(tree)).toContain(
      'This station needs updating before it can pair with this app.',
    );
  });

  it('says to choose the station again when its host is not valid', async () => {
    mockRequestPairing.mockResolvedValue({ok: false, error: 'invalid-host'});
    const tree = render();
    await unlock(tree);

    const text = textOf(tree);
    expect(text).toContain(
      'That station address isn’t valid. Go back and choose the station again.',
    );
    expect(text).not.toContain('Check the code');
  });

  it.each([
    [400, 'clock-skew', 'ask whoever runs your station'],
    [400, 'app-outdated', 'too old for this station'],
    [503, 'busy', 'busy or restarting'],
    [422, null, 'The station refused the request (code 422).'],
  ] as const)('words a %i %s refusal itself', async (status, refusal, words) => {
    mockRequestPairing.mockResolvedValue({ok: false, error: 'rejected', status, refusal});
    const tree = render();
    await unlock(tree);

    expect(textOf(tree)).toContain(words);
  });

  it('reports when no wallet is on the device', async () => {
    mockLoadWallet.mockResolvedValue(null);
    const tree = render();
    await unlock(tree);

    expect(textOf(tree)).toContain('No wallet found on this device.');
    expect(mockRequestPairing).not.toHaveBeenCalled();
  });

  it('reports a failed unlock without leaking why', async () => {
    mockLoadWallet.mockRejectedValue(new Error('biometric cancelled'));
    const tree = render();
    await unlock(tree);

    const text = textOf(tree);
    expect(text).toContain('That didn’t unlock your wallet');
    expect(text).not.toContain('biometric cancelled');
  });
});
