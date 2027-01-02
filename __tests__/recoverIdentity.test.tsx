/**
 * @format
 *
 * Recovering an existing identity onto a device (ADR-0016), the mobile half.
 * Drives the real onboarding recovery screens over mocked seams — the FFI-backed
 * wallet import and reconstruction ceremony, address validation, the camera
 * scanner, and the onboarding context — and asserts the behaviours the flow
 * promises:
 *   - `RecoverFromExport`: a good export + passphrase opens the identity and
 *     carries it into the shared tail; a bad one shows an error and stores
 *     nothing.
 *   - `RecoverFromCircle`: showing the request + fingerprint, gathering holder
 *     responses, refusing a response from another ceremony, and rebuilding once
 *     enough shares are in.
 *
 * As elsewhere in this suite, the native crypto cannot load under Jest, so the
 * FFI-backed pieces (`importWalletFromExport`, `RecoverySession`) are mocked; the
 * pure wire helpers stay real.
 */
import React from 'react';
import {Alert} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {RecoverChoice} from '../src/screens/onboarding/RecoverChoice';
import {RecoverFromExport} from '../src/screens/onboarding/RecoverFromExport';
import {RecoverFromCircle} from '../src/screens/onboarding/RecoverFromCircle';
import type {AddResponseResult, ReconstructResult} from '../src/wallet/recoveryRequester';
import fingerprintFixture from './fixtures/recovery_fingerprint.json';

const FINGERPRINT = fingerprintFixture.vectors[0].fingerprint;

// --- Mocked seams -----------------------------------------------------------

// RecoverFromCircle pauses its scanner via useIsFocused and guards a
// partly-gathered ceremony via usePreventRemove; outside a navigator neither has
// context, so stub useIsFocused with a value tests can change and capture
// usePreventRemove's (preventRemove, callback) args to drive the confirm.
const mockUsePreventRemove = jest.fn();
// A later screen covers this one, and Back uncovers it.
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
function mockSetFocused(next: boolean) {
  mockFocused = next;
  mockFocusListeners.forEach(changed => changed());
}
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () =>
    require('react').useSyncExternalStore(
      (changed: () => void) => {
        mockFocusListeners.add(changed);
        return () => mockFocusListeners.delete(changed);
      },
      () => mockFocused,
    ),
  usePreventRemove: (...args: unknown[]) => mockUsePreventRemove(...args),
}));

// The address-scan path parses a scanned QR through this seam.
const mockParseAddressQr = jest.fn();
jest.mock('../src/ledger/addressQr', () => ({
  parseAddressQr: (v: string) => mockParseAddressQr(v),
}));

let mockOnScan: ((value: string) => void) | undefined;
jest.mock('../src/components/QRScanner', () => {
  const ReactActual = require('react');
  const {View} = require('react-native');
  return {
    QRScanner: ({onScan}: {onScan: (value: string) => void}) => {
      mockOnScan = onScan;
      return ReactActual.createElement(View, {testID: 'qr-scanner'});
    },
  };
});

jest.mock('react-native-qrcode-svg', () => {
  const ReactActual = require('react');
  const {View} = require('react-native');
  return {
    __esModule: true,
    default: ({value}: {value: string}) =>
      ReactActual.createElement(View, {testID: 'qr-code', 'data-value': value}),
  };
});

const mockSetRecoveredWallet = jest.fn();
jest.mock('../src/screens/onboarding/OnboardingContext', () => ({
  ...jest.requireActual('../src/screens/onboarding/OnboardingContext'),
  useOnboarding: () => ({setRecoveredWallet: mockSetRecoveredWallet}),
}));

const mockImportWalletFromExport = jest.fn();
jest.mock('../src/wallet/Wallet', () => ({
  importWalletFromExport: (...args: unknown[]) => mockImportWalletFromExport(...args),
}));

let mockIsValid = (_address: string) => true;
jest.mock('../src/crypto/address', () => ({
  isValidAddress: (a: string) => mockIsValid(a),
}));

// A controllable stand-in for the Rust-backed reconstruction session.
interface FakeSession {
  requestQr: jest.Mock<string, []>;
  fingerprint: jest.Mock<string, []>;
  addResponseQr: jest.Mock<AddResponseResult, [string]>;
  reconstruct: jest.Mock<Promise<ReconstructResult>, []>;
}
let mockSession: FakeSession;
const mockBegin = jest.fn((_addr: string) => mockSession);
let mockMaxResponses = 16;
jest.mock('../src/wallet/recoveryRequester', () => ({
  RecoverySession: {begin: (addr: string) => mockBegin(addr)},
  maxResponses: () => mockMaxResponses,
}));

// --- Harness ----------------------------------------------------------------

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

function nav() {
  return {
    navigate: jest.fn(() => mockSetFocused(false)),
    goBack: jest.fn(),
    dispatch: jest.fn(),
    // Returns an unsubscribe, like the real navigation prop.
    addListener: jest.fn(() => jest.fn()),
  } as any;
}

// The (preventRemove, callback) the screen last passed to usePreventRemove.
function lastPreventRemove(): [boolean, (o: {data: {action: unknown}}) => void] {
  const calls = mockUsePreventRemove.mock.calls;
  return calls[calls.length - 1] as [
    boolean,
    (o: {data: {action: unknown}}) => void,
  ];
}

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

async function render(ui: React.ReactElement): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>{ui}</ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await flush();
  return r;
}

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}

const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text),
  ).length > 0;

/** The rendered ceremony fingerprint: its whole text, its spoken label, and how
 * many text runs (one per group) it is drawn in. */
function shownFingerprint(r: Renderer): {text: string; label: string; runs: number} {
  const [node] = r.root.findAll(
    n => n.props.testID === 'ceremony-fingerprint' && typeof n.type === 'string',
  );
  const runs = node.findAll(n => (n.type as unknown as string) === 'Text');
  for (const run of runs) {
    expect(run.props.numberOfLines).toBeUndefined();
  }
  return {text: textOf(node), label: node.props.accessibilityLabel, runs: runs.length};
}

const byLabel = (r: Renderer, label: string): Instance =>
  r.root.find(n => n.props.accessibilityLabel === label);

const button = (r: Renderer, name: string): Instance =>
  r.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      (n.props.accessibilityLabel === name || textOf(n).includes(name)),
  );

async function press(node: Instance): Promise<void> {
  await act(async () => {
    node.props.onPress?.();
  });
  await flush();
}

async function type(node: Instance, value: string): Promise<void> {
  await act(async () => {
    node.props.onChangeText?.(value);
  });
}

async function scan(value: string): Promise<void> {
  await act(async () => {
    mockOnScan?.(value);
  });
  await flush();
}

const NEED_MORE: ReconstructResult = {kind: 'need-more'};

const recovered = (wallet: object, leftOut = false): ReconstructResult => ({
  kind: 'recovered',
  wallet: wallet as any,
  leftOut,
});

function heldCheck() {
  let finish!: (result: ReconstructResult) => void;
  const promise = new Promise<ReconstructResult>(resolve => {
    finish = resolve;
  });
  return {
    promise,
    finish: async (result: ReconstructResult) => {
      await act(async () => finish(result));
      await flush();
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOnScan = undefined;
  mockFocused = true;
  // Screens left mounted by earlier tests must not render again.
  mockFocusListeners.clear();
  mockIsValid = () => true;
  mockMaxResponses = 16;
  mockParseAddressQr.mockReturnValue(null);
  mockSession = {
    requestQr: jest.fn(() => 'rrnrecover-req:AAAA'),
    fingerprint: jest.fn(() => FINGERPRINT),
    addResponseQr: jest.fn(),
    reconstruct: jest.fn(async () => NEED_MORE),
  };
});

// --- B1: restore from an export ---------------------------------------------

describe('RecoverFromExport', () => {
  // The first test to render pays for transforming React Native when Jest's cache
  // is empty, as on every CI run. That has taken over 5 s on a slow runner; the
  // same test takes under 100 ms once the files are cached.
  test('a good export + passphrase opens it and carries it into the tail', async () => {
    const wallet = {address: 'rrn1recovered'} as any;
    mockImportWalletFromExport.mockResolvedValue(wallet);
    const navigation = nav();
    const r = await render(<RecoverFromExport navigation={navigation} route={{} as any} />);

    await type(byLabel(r, 'Wallet export'), 'BASE64WALLET');
    await type(byLabel(r, 'Export passphrase'), 'correct horse');
    await press(button(r, 'Continue'));

    expect(mockImportWalletFromExport).toHaveBeenCalledWith('BASE64WALLET', 'correct horse');
    expect(mockSetRecoveredWallet).toHaveBeenCalledWith(wallet);
    expect(navigation.navigate).toHaveBeenCalledWith('Passphrase');
  }, 15_000);

  test('a wrong passphrase / corrupt export shows an error and stores nothing', async () => {
    mockImportWalletFromExport.mockRejectedValue(new Error('decrypt'));
    const navigation = nav();
    const r = await render(<RecoverFromExport navigation={navigation} route={{} as any} />);

    await type(byLabel(r, 'Wallet export'), 'garbage');
    await type(byLabel(r, 'Export passphrase'), 'wrong');
    await press(button(r, 'Continue'));

    expect(hasText(r, "That didn't open")).toBe(true);
    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});

// --- B2: rebuild from the recovery circle -----------------------------------

describe('RecoverFromCircle', () => {
  async function startCeremony(navigation = nav()): Promise<Renderer> {
    const r = await render(<RecoverFromCircle navigation={navigation} route={{} as any} />);
    await type(byLabel(r, 'Your address'), 'rrn1lostidentity');
    await press(button(r, 'Start recovery'));
    return r;
  }

  test('shows the request QR and the fingerprint for holders to match', async () => {
    const r = await startCeremony();
    expect(mockBegin).toHaveBeenCalledWith('rrn1lostidentity');
    expect(r.root.findAll(n => n.props.testID === 'qr-code').length).toBeGreaterThan(0);
    // Shown exactly as the core rendered it, one run per group, read out group
    // by group.
    const shown = shownFingerprint(r);
    expect(shown.text).toBe(FINGERPRINT);
    expect(shown.runs).toBe(4);
    expect(shown.label).toBe(`Ceremony fingerprint: ${FINGERPRINT.split('-').join(', ')}`);
    expect(hasText(r, 'must see this exact code')).toBe(true);
    expect(hasText(r, 'scans this request from your screen, in person')).toBe(true);
    expect(hasText(r, 'reads the code back to you by voice')).toBe(true);
    expect(hasText(r, 'Never send the code with the request.')).toBe(true);
  });

  test('a malformed address does not start a ceremony', async () => {
    mockIsValid = () => false;
    const r = await render(<RecoverFromCircle navigation={nav()} route={{} as any} />);
    await type(byLabel(r, 'Your address'), 'not-an-address');
    await press(button(r, 'Start recovery'));

    expect(mockBegin).not.toHaveBeenCalled();
    expect(hasText(r, 'not a valid address')).toBe(true);
  });

  test('a response that could not be checked is not blamed on another recovery', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'fault'} as AddResponseResult);
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE');

    expect(hasText(r, 'Something went wrong on this phone')).toBe(true);
    expect(hasText(r, 'different recovery')).toBe(false);
    expect(mockSession.reconstruct).not.toHaveBeenCalled();
  });

  test('a response from another ceremony is refused, not counted', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'wrong-ceremony'});
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:OTHER');

    expect(hasText(r, 'different recovery')).toBe(true);
    expect(mockSession.reconstruct).not.toHaveBeenCalled();
    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
  });

  test('gathering enough responses rebuilds the identity and enters the tail', async () => {
    const wallet = {address: 'rrn1lostidentity'} as any;
    let count = 0;
    mockSession.addResponseQr.mockImplementation(() => {
      count += 1;
      return {kind: 'added', responses: count};
    });
    mockSession.reconstruct.mockImplementation(async () =>
      count >= 3 ? recovered(wallet) : NEED_MORE,
    );

    const navigation = nav();
    const r = await startCeremony(navigation);

    // The requester re-shows the request to each holder, then scans their reply.
    for (let i = 0; i < 3; i++) {
      await press(button(r, "Scan a holder's response"));
      await scan(`rrnrecover-resp:SHARE${i}`);
    }

    expect(mockSession.addResponseQr).toHaveBeenCalledTimes(3);
    expect(mockSetRecoveredWallet).toHaveBeenCalledWith(wallet);
    expect(navigation.navigate).toHaveBeenCalledWith('Passphrase');
  });

  test('a non-response QR shows guidance and is not counted', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'not-a-response'});
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrn1someplainaddress');

    expect(hasText(r, "isn't a recovery response")).toBe(true);
    expect(mockSession.reconstruct).not.toHaveBeenCalled();
  });

  test('once a full circle is gathered but it will not rebuild, it offers a fresh start (not a wrong verdict)', async () => {
    // K is unknown to the requester; reaching the common threshold without a
    // rebuild must read as "still rebuilding", never "these pieces are bad".
    let count = 0;
    mockSession.addResponseQr.mockImplementation(() => ({
      kind: 'added',
      responses: ++count,
    }));
    mockSession.reconstruct.mockResolvedValue(NEED_MORE);

    const r = await startCeremony();
    for (let i = 0; i < 3; i++) {
      await press(button(r, "Scan a holder's response"));
      await scan(`rrnrecover-resp:SHARE${i}`);
    }

    expect(hasText(r, 'Still rebuilding')).toBe(true);
    expect(hasText(r, 'Scan another holder')).toBe(true);
    expect(hasText(r, 'start over with a fresh request')).toBe(false);
    expect(hasText(r, "don't rebuild your key")).toBe(false);
    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
  });

  async function startCheck(navigation = nav()) {
    const held = heldCheck();
    let count = 0;
    mockSession.addResponseQr.mockImplementation(() => ({
      kind: 'added',
      responses: ++count,
    }));
    mockSession.reconstruct.mockReturnValueOnce(held.promise);
    const r = await startCeremony(navigation);
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE0');
    return {r, held, navigation};
  }

  test('says it is checking until the answer comes', async () => {
    const {r, held} = await startCheck();

    expect(hasText(r, 'Checking your pieces')).toBe(true);
    await held.finish(NEED_MORE);
    expect(hasText(r, 'Checking your pieces')).toBe(false);
  });

  test('start over during a check drops its result', async () => {
    const {r, held, navigation} = await startCheck();

    await press(button(r, 'Start over with a new request'));
    expect(mockBegin).toHaveBeenCalledTimes(2);
    await held.finish(recovered({address: 'rrn1lostidentity'}));

    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(hasText(r, 'Show this to your holders')).toBe(true);
  });

  test('cancel during a check leaves, and a late result opens nothing', async () => {
    const {r, held, navigation} = await startCheck();

    await press(button(r, 'Cancel recovery'));
    expect(navigation.goBack).toHaveBeenCalled();
    await act(async () => r.unmount());
    await held.finish(recovered({address: 'rrn1lostidentity'}));

    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  test.each([
    ['Keep going', 1],
    ['Discard and leave', 0],
  ])(
    'a check that ends behind the leave question waits for the answer: %s',
    async (choice, opened) => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const {held, navigation} = await startCheck();
      const wallet = {address: 'rrn1lostidentity'};
      mockSession.reconstruct.mockResolvedValue(recovered(wallet));

      await act(async () => {
        lastPreventRemove()[1]({data: {action: {type: 'GO_BACK'}}});
      });
      await held.finish(recovered(wallet));
      expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
      expect(navigation.navigate).not.toHaveBeenCalled();

      const buttons = alertSpy.mock.calls[0][2] as any[];
      await act(async () => buttons.find(b => b.text === choice).onPress?.());
      await flush();

      expect(mockSetRecoveredWallet).toHaveBeenCalledTimes(opened);
      expect(navigation.navigate).toHaveBeenCalledTimes(opened);
      alertSpy.mockRestore();
    },
  );

  test('a piece counted while a check runs is checked too', async () => {
    const held = heldCheck();
    mockSession.addResponseQr
      .mockReturnValueOnce({kind: 'added', responses: 1})
      .mockReturnValueOnce({kind: 'added', responses: 2});
    mockSession.reconstruct.mockReturnValueOnce(held.promise);
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    // A camera event already queued when the scanner closed.
    const queued = mockOnScan!;
    await scan('rrnrecover-resp:SHARE0');
    await act(async () => queued('rrnrecover-resp:SHARE1'));
    await flush();

    expect(mockSession.reconstruct).toHaveBeenCalledTimes(2);
  });

  test('pieces left out are said once, before going on', async () => {
    const wallet = {address: 'rrn1lostidentity'};
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 3});
    mockSession.reconstruct.mockResolvedValue(recovered(wallet, true));
    const navigation = nav();
    const r = await startCeremony(navigation);
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE2');

    expect(hasText(r, "You're back.")).toBe(true);
    expect(
      hasText(
        r,
        "Some pieces you scanned weren't used. A piece from an earlier circle looks the same as one that doesn't belong, so this isn't anyone's fault. If you've had more than one circle, give your current circle fresh pieces.",
      ),
    ).toBe(true);
    expect(mockSetRecoveredWallet).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(lastPreventRemove()[0]).toBe(true);

    await press(button(r, 'Continue'));

    expect(mockSetRecoveredWallet).toHaveBeenCalledWith(wallet);
    expect(navigation.navigate).toHaveBeenCalledWith('Passphrase');
    expect(hasText(r, "weren't used")).toBe(false);
    expect(lastPreventRemove()[0]).toBe(false);
  });

  test.each([2, 16])(
    'a fault with %i pieces is not called a shortage, and can be tried again',
    async responses => {
      mockSession.addResponseQr.mockReturnValue({kind: 'added', responses});
      mockSession.reconstruct.mockResolvedValueOnce({kind: 'fault'});
      const r = await startCeremony();
      await press(button(r, "Scan a holder's response"));
      await scan('rrnrecover-resp:SHARE0');

      expect(hasText(r, 'Something went wrong on this phone')).toBe(true);
      expect(hasText(r, 'Still rebuilding')).toBe(false);
      expect(hasText(r, 'This request is full')).toBe(false);

      await press(button(r, 'Try again'));
      expect(mockSession.reconstruct).toHaveBeenCalledTimes(2);
      expect(hasText(r, 'Something went wrong')).toBe(false);
    },
  );

  test('a request the core calls full is not called a different recovery', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'full'});
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:ONEMORE');

    expect(hasText(r, 'This request is full')).toBe(true);
    expect(hasText(r, 'different recovery')).toBe(false);
  });

  test('the limit is the one the core gives', async () => {
    mockMaxResponses = 3;
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 3});
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE2');

    expect(hasText(r, 'It holds 3 pieces')).toBe(true);
  });

  test('a request holding 16 pieces says so and offers a fresh one', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 16});
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE15');

    expect(hasText(r, 'This request is full')).toBe(true);
    expect(hasText(r, 'Scan a holder')).toBe(false);

    await press(button(r, 'Start over with a new request'));
    expect(mockBegin).toHaveBeenCalledTimes(2);
    expect(hasText(r, 'This request is full')).toBe(false);
    expect(hasText(r, "Scan a holder's response")).toBe(true);
  });

  test('start over mints a fresh ceremony', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 1});
    mockSession.reconstruct.mockResolvedValue(NEED_MORE);
    const r = await startCeremony();
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE0');
    // One piece gathered → the start-over affordance appears on the request step.
    await press(button(r, 'Start over with a new request'));

    // begin() once at ceremony start, once for the fresh request.
    expect(mockBegin).toHaveBeenCalledTimes(2);
    expect(mockBegin).toHaveBeenLastCalledWith('rrn1lostidentity');
  });

  test('the address scan accepts an address QR and starts the ceremony with it', async () => {
    mockParseAddressQr.mockReturnValue({address: 'rrn1scannedidentity'});
    const navigation = nav();
    const r = await render(<RecoverFromCircle navigation={navigation} route={{} as any} />);
    await press(button(r, 'Scan your address instead'));
    await scan('rrn1scannedidentity');
    await press(button(r, 'Start recovery'));

    expect(mockBegin).toHaveBeenCalledWith('rrn1scannedidentity');
  });

  test('the address scan rejects a non-address QR', async () => {
    mockParseAddressQr.mockReturnValue(null);
    const r = await render(<RecoverFromCircle navigation={nav()} route={{} as any} />);
    await press(button(r, 'Scan your address instead'));
    await scan('rrnrecover-resp:NOTANADDRESS');

    expect(hasText(r, "isn't an address")).toBe(true);
    expect(mockBegin).not.toHaveBeenCalled();
  });

  test('leaving with pieces gathered confirms before discarding them', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 1});
    mockSession.reconstruct.mockResolvedValue(NEED_MORE);

    const navigation = nav();
    const r = await startCeremony(navigation);
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE0'); // one piece in → the guard arms

    // The screen asks navigation to prevent removal while pieces are held.
    const [prevent, onConfirm] = lastPreventRemove();
    expect(prevent).toBe(true);

    // A prevented exit shows a confirm rather than leaving; only choosing to
    // discard replays the original navigation action.
    onConfirm({data: {action: {type: 'GO_BACK'}}});
    expect(alertSpy).toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
    const buttons = alertSpy.mock.calls[0][2] as any[];
    buttons.find(b => b.style === 'destructive')!.onPress();
    expect(navigation.dispatch).toHaveBeenCalledWith({type: 'GO_BACK'});

    alertSpy.mockRestore();
  });

  test('leaving before any piece is gathered does not arm the confirm', async () => {
    await startCeremony(); // request step, zero responses
    expect(lastPreventRemove()[0]).toBe(false);
  });

  test('the confirm is disarmed once a rebuild is carried into the tail', async () => {
    const wallet = {address: 'rrn1lostidentity'} as any;
    let count = 0;
    mockSession.addResponseQr.mockImplementation(() => ({
      kind: 'added',
      responses: ++count,
    }));
    mockSession.reconstruct.mockImplementation(async () =>
      count >= 3 ? recovered(wallet) : NEED_MORE,
    );

    const navigation = nav();
    const r = await startCeremony(navigation);
    for (let i = 0; i < 3; i++) {
      await press(button(r, "Scan a holder's response"));
      await scan(`rrnrecover-resp:SHARE${i}`);
    }

    expect(navigation.navigate).toHaveBeenCalledWith('Passphrase');
    // Rebuilt and moved to the tail — nothing left to lose, so leaving is free.
    expect(lastPreventRemove()[0]).toBe(false);
  });

  test('back from the passphrase screen, the recovered identity can still be carried on', async () => {
    mockSession.addResponseQr.mockReturnValue({kind: 'added', responses: 3});
    mockSession.reconstruct.mockResolvedValue(recovered({address: 'rrn1lostidentity'}));
    const navigation = nav();
    const r = await startCeremony(navigation);
    await press(button(r, "Scan a holder's response"));
    await scan('rrnrecover-resp:SHARE2');

    await act(async () => mockSetFocused(true));

    expect(hasText(r, "You're back.")).toBe(true);
    // Leaving now would discard the identity, so it asks first.
    expect(lastPreventRemove()[0]).toBe(true);
    await press(button(r, 'Continue'));
    expect(navigation.navigate).toHaveBeenCalledTimes(2);
    expect(navigation.navigate).toHaveBeenLastCalledWith('Passphrase');
    expect(mockSetRecoveredWallet).toHaveBeenCalledTimes(1);
  });

  test('cancel recovery leaves the ceremony', async () => {
    const navigation = nav();
    const r = await startCeremony(navigation);
    await press(button(r, 'Cancel recovery'));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});

describe('RecoverChoice', () => {
  const choice = (navigation = nav()) =>
    render(<RecoverChoice navigation={navigation} route={{} as any} />);
  const NOBODY = 'No, nobody can open it';
  const SOMEBODY = 'Yes, somebody may';
  const NOT_SURE = 'I’m not sure';
  const NEW_WALLET = 'Create a new wallet';
  const CIRCLE = 'Rebuild your key with help';
  const offers = (r: Renderer, name: string) =>
    r.root.findAll(
      n => n.props.accessibilityRole === 'button' && textOf(n).includes(name),
    ).length > 0;

  test('asks about the old phone before it offers any way back', async () => {
    const r = await choice();
    expect(hasText(r, 'Could somebody else open your old phone or laptop?')).toBe(true);
    for (const answer of [NOBODY, SOMEBODY, NOT_SURE]) {
      expect(offers(r, answer)).toBe(true);
    }
    expect(hasText(r, CIRCLE)).toBe(false);
    expect(hasText(r, 'wallet export you saved earlier')).toBe(false);
  });

  test('keeps the fine print one tap away from the question', async () => {
    const r = await choice();
    expect(hasText(r, 'may know or guess your passphrase')).toBe(true);
    expect(hasText(r, 'Sync while the app is closed')).toBe(false);

    await press(button(r, 'What else counts as yes?'));

    expect(hasText(r, 'Sync while the app is closed')).toBe(true);
    expect(hasText(r, 'get past its lock or break into it')).toBe(true);
  });

  test.each([SOMEBODY, NOT_SURE])('"%s" says what to do and offers no way back', async answer => {
    const r = await choice();
    await press(button(r, answer));

    expect(hasText(r, 'Don’t bring this identity back')).toBe(true);
    expect(hasText(r, 'unpair the old one now')).toBe(true);
    expect(hasText(r, 'retire your old key')).toBe(true);
    expect(hasText(r, CIRCLE)).toBe(false);
  });

  test('offers no new wallet at any step', async () => {
    const r = await choice();
    expect(offers(r, NEW_WALLET)).toBe(false);
    await press(button(r, SOMEBODY));
    expect(offers(r, NEW_WALLET)).toBe(false);
    await press(button(r, 'Back to the question'));
    await press(button(r, NOBODY));
    expect(offers(r, NEW_WALLET)).toBe(false);
  });

  test('an answer can be taken back', async () => {
    const r = await choice();
    await press(button(r, SOMEBODY));
    await press(button(r, 'Back to the question'));
    await press(button(r, NOBODY));
    expect(hasText(r, CIRCLE)).toBe(true);
  });

  test('a stolen phone nobody can open is still to be unpaired', async () => {
    const r = await choice();
    await press(button(r, NOBODY));
    expect(hasText(r, 'ask whoever runs your station to unpair it')).toBe(true);
  });

  test('the circle option asks for holders in person or by voice', async () => {
    const r = await choice();
    await press(button(r, NOBODY));
    expect(hasText(r, 'enough of them with you in person')).toBe(true);
    expect(hasText(r, 'read a code back to you by voice')).toBe(true);
    expect(hasText(r, 'on a call')).toBe(false);
  });
});

describe('recovery fingerprint fixture', () => {
  // The byte-identical VALUE contract is enforced on the station side
  // (rrn-mobile-ffi's recovery_ceremony.rs). Here we only pin the copied file's
  // shape, so a hand-copy drift is visible on this side too.
  test('has the cross-platform shape the station contract produces', () => {
    // Four groups of four Crockford base32 characters (no I, L, O, U).
    const CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
    expect(typeof fingerprintFixture.construction).toBe('string');
    expect(fingerprintFixture.vectors).toHaveLength(5);
    const codes = new Set<string>();
    for (const v of fingerprintFixture.vectors) {
      expect(typeof v.label).toBe('string');
      expect(v.recovery_pubkey_hex).toMatch(/^[0-9a-f]{64}$/);
      expect(v.target_address).toMatch(/^rrn1[02-9ac-hj-np-z]+$/);
      expect(v.request_hex).toMatch(/^([0-9a-f]{2})+$/);
      expect(v.fingerprint).toMatch(CODE);
      codes.add(v.fingerprint);
    }
    // Same recovery key, different target → a different code.
    expect(codes.size).toBe(fingerprintFixture.vectors.length);
  });
});
