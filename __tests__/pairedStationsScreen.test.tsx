/**
 * @format
 *
 * The Paired stations screen (T1.3.3). Drives the real screen with persistence
 * mocked, asserting: the empty state points to discovery; paired stations render
 * by their label and address; unpairing takes a confirm step and then calls
 * removePairedStation for the right address and refreshes the list; the active
 * station is marked, and choosing another switches every reader to it.
 *
 * Uses `react-test-renderer` directly (as the other screen tests do).
 */
import React, {useMemo} from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';

import {ThemeProvider} from '../src/theme';
import {PairedStations} from '../src/screens/main/PairedStations';
import {
  getActiveStationAddress,
  loadPairedStations,
  removePairedStation,
  setActiveStation,
  type PairedStation,
} from '../src/network/pairedStation';
import {useActiveStation} from '../src/network/useStation';

jest.mock('@react-navigation/native', () => {
  const React2 = require('react');
  return {useFocusEffect: (cb: () => void | (() => void)) => React2.useEffect(cb, [])};
});

jest.mock('../src/network/pairedStation', () => ({
  chooseActiveStation: jest.requireActual('../src/network/pairedStation')
    .chooseActiveStation,
  getActiveStationAddress: jest.fn(),
  loadPairedStations: jest.fn(),
  removePairedStation: jest.fn(),
  setActiveStation: jest.fn(),
}));

const mockLoad = loadPairedStations as jest.Mock;
const mockRemove = removePairedStation as jest.Mock;
const mockGetActive = getActiveStationAddress as jest.Mock;
const mockSetActive = setActiveStation as jest.Mock;

const evening: PairedStation = {
  address: 'rrn1evening',
  host: 'evening.local',
  port: 7500,
  pairedAt: 1000,
  name: 'Railroad Station — Evening Ridge',
};
const forest: PairedStation = {
  address: 'rrn1forest',
  host: '192.168.1.20',
  port: 7500,
  pairedAt: 2000,
};

const mockNav = {navigate: jest.fn(), goBack: jest.fn()};

let activeAddress: string | null;

beforeEach(() => {
  jest.clearAllMocks();
  activeAddress = null;
  mockLoad.mockResolvedValue([]);
  mockRemove.mockResolvedValue(true);
  mockGetActive.mockImplementation(async () => activeAddress);
  mockSetActive.mockImplementation(async (address: string) => {
    activeAddress = address;
  });
});

async function render(
  extra: React.ReactNode = null,
): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <QueryClientProvider
        client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, left: 0, right: 0, bottom: 34},
          }}>
          <ThemeProvider>
            <PairedStations
              navigation={mockNav as never}
              route={{key: 'PairedStations', name: 'PairedStations'} as never}
            />
            {extra}
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  await flush();
  return tree;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
  }
}

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAll(node => typeof node.type === 'string' && node.children.length > 0)
    .flatMap(node => node.children)
    .filter((child): child is string => typeof child === 'string')
    .join(' ');
}

async function pressText(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  const [target] = tree.root.findAll(
    node => node.props.accessibilityLabel === label && node.props.onPress,
  );
  await act(async () => {
    await target.props.onPress();
  });
}

/**
 * A screen elsewhere in the app reading station-scoped data the way the ledger
 * hooks do: through a closure over the active station, under a key that does
 * not name the station.
 */
const balanceCalls: string[] = [];
const seen: Array<{station: string | null; balance: string | null}> = [];
function BalanceProbe() {
  const {station} = useActiveStation();
  const address = station?.address ?? null;
  const fetcher = useMemo(
    () =>
      address === null
        ? null
        : async () => {
            balanceCalls.push(address);
            return `balance of ${address}`;
          },
    [address],
  );
  const balance = useQuery({
    queryKey: ['ledger', 'balance'],
    enabled: fetcher !== null,
    queryFn: () => fetcher!(),
  });
  seen.push({station: address, balance: balance.data ?? null});
  return null;
}

describe('Paired stations screen', () => {
  it('shows an empty state that points to discovery', async () => {
    const tree = await render();
    expect(textOf(tree)).toContain('haven’t paired');
    await pressText(tree, 'Find a station');
    expect(mockNav.navigate).toHaveBeenCalledWith('Join', {origin: 'settings'});
  });

  it('lists paired stations by label, host and address', async () => {
    mockLoad.mockResolvedValue([evening, forest]);
    const tree = await render();
    // `textOf` joins text children with spaces, so host/port land as separate
    // tokens (as the Discovery screen test also handles).
    const text = textOf(tree);
    expect(text).toContain('Railroad Station — Evening Ridge');
    expect(text).toContain('evening.local');
    expect(text).toContain('7500');
    expect(text).toContain('rrn1evening');
    // A station with no captured name falls back to its shortened address.
    expect(text).toContain('192.168.1.20');
    expect(text).toContain('rrn1forest');
    // Each station row leads with a station avatar (StarMark tile), not a
    // person identicon.
    const avatars = tree.root.findAll(
      node =>
        typeof node.type === 'string' &&
        node.props.accessibilityLabel === 'Station' &&
        node.props.accessibilityRole === 'image',
    );
    expect(avatars).toHaveLength(2);
  });

  it('unpairs only after a confirm step, targeting the address', async () => {
    mockLoad.mockResolvedValue([evening]);
    const tree = await render();

    // First tap reveals the confirmation, and does not remove anything.
    await pressText(tree, 'Unpair');
    expect(mockRemove).not.toHaveBeenCalled();
    expect(textOf(tree)).toContain('Forget this station?');

    // After removal the list reloads empty.
    mockLoad.mockResolvedValue([]);
    await pressText(tree, 'Unpair');
    expect(mockRemove).toHaveBeenCalledWith('rrn1evening');
    expect(textOf(tree)).toContain('haven’t paired');
  });

  it('cancelling the confirm keeps the station', async () => {
    mockLoad.mockResolvedValue([evening]);
    const tree = await render();
    await pressText(tree, 'Unpair');
    await pressText(tree, 'Cancel');
    expect(mockRemove).not.toHaveBeenCalled();
    expect(textOf(tree)).toContain('Railroad Station — Evening Ridge');
  });

  it('marks the active station and offers to use the others', async () => {
    mockLoad.mockResolvedValue([evening, forest]);
    activeAddress = 'rrn1evening';
    const tree = await render();

    const text = textOf(tree);
    expect(text).toContain('Active');
    expect(text.match(/Use this station/g)).toHaveLength(1);
    expect(
      tree.root.findAll(node => node.props.accessibilityLabel === 'Use rrn1forest'),
    ).not.toHaveLength(0);
  });

  it('Use this station switches and clears the cache', async () => {
    mockLoad.mockResolvedValue([evening, forest]);
    activeAddress = 'rrn1evening';
    balanceCalls.length = 0;
    seen.length = 0;
    const tree = await render(<BalanceProbe />);
    expect(seen[seen.length - 1]).toEqual({
      station: 'rrn1evening',
      balance: 'balance of rrn1evening',
    });

    await pressText(tree, 'Use rrn1forest');
    await flush();

    expect(mockSetActive).toHaveBeenCalledWith('rrn1forest');
    expect(seen[seen.length - 1]).toEqual({
      station: 'rrn1forest',
      balance: 'balance of rrn1forest',
    });
    const afterSwitch = seen.slice(seen.findIndex(r => r.station === 'rrn1forest'));
    expect(afterSwitch.map(r => r.balance)).not.toContain('balance of rrn1evening');
    expect(balanceCalls).toEqual(['rrn1evening', 'rrn1forest']);
    // The row badge followed the switch.
    expect(
      tree.root.findAll(node => node.props.accessibilityLabel === 'Use Railroad Station — Evening Ridge'),
    ).not.toHaveLength(0);
  });

  it('offers to pair another when some are paired', async () => {
    mockLoad.mockResolvedValue([evening]);
    const tree = await render();
    await pressText(tree, 'Pair with another station');
    expect(mockNav.navigate).toHaveBeenCalledWith('Join', {origin: 'settings'});
  });
});
