/**
 * @format
 *
 * One equivocation case (ADR-0025). The screen renders the station-signed
 * record the core opened, never the station's JSON, and offers a ballot or a
 * re-seat only over that opened record: a seated juror rules on it in the
 * view's round, a non-subject member re-seats a lapsed case at the view's
 * next round, and without an opened record nothing is offered.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {EquivocationCase} from '../src/screens/main/EquivocationCase';
import {shortAddress} from '../src/ledger/format';
import {StationClientError, type EquivocationCaseView} from '../src/network/StationClient';
import {RecordUnverifiedError, type VerifiedEquivocation} from '../src/wallet/verifiedRecord';
import {asWriteError} from '../src/ledger/useLedger';

const answered = (message: string, reason?: string) =>
  asWriteError(
    Object.assign(new StationClientError('method-error', message, -32602), {writeAttempted: true, reason}),
  );

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

const SELF = 'rrn1selfaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaself';
const ALICE = 'rrn1alicebbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbalice';
const BOB = 'rrn1bobcccccccccccccccccccccccccccccccccccccccccccccccccccbob';
const CAROL = 'rrn1carolddddddddddddddddddddddddddddddddddddddddddddddcarol';
const CASE_ID = 'ca'.repeat(32);

const mockView: {data?: EquivocationCaseView; isError: boolean; refetch: jest.Mock} = {
  isError: false,
  refetch: jest.fn(),
};
let mockVerified: {data?: VerifiedEquivocation; isError: boolean; error: unknown};
const mockCast = jest.fn();
const mockReseat = jest.fn();

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useEquivocationCase: () => mockView,
  useVerifiedEquivocation: () => mockVerified,
  useIdentity: () => ({data: {address: SELF}}),
  useCastEquivocationBallot: () => mockCast,
  useReseatEquivocation: () => mockReseat,
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

function view(overrides: Partial<EquivocationCaseView> = {}): EquivocationCaseView {
  const now = Math.floor(Date.now() / 1000);
  return {
    case_id: CASE_ID,
    subject: BOB,
    basis: 'outbox_fork',
    position: 4,
    attached: [CASE_ID],
    round: 0,
    round_opened_at: now - 600,
    round_closes_at: now + 3600,
    panel: [
      {juror: SELF, seated_at: now - 600, verdict: 'awaiting'},
      {juror: CAROL, seated_at: now - 600, verdict: 'confirm'},
    ],
    eligible_pool_size: 6,
    resolution: 'pending',
    next_reseat_round: null,
    ...overrides,
  };
}

function record(overrides: Partial<VerifiedEquivocation> = {}): VerifiedEquivocation {
  return {
    id: CASE_ID,
    subject: BOB,
    basis: 'outbox_fork',
    certId: undefined,
    position: 4,
    recordedAt: 1_700_000_000,
    evidence: [
      {signer: BOB, kind: 'rrn.dtn.outbox', recordKind: 'rrn.tx.proposal', recordSigner: BOB},
      {
        signer: BOB,
        kind: 'rrn.dtn.outbox',
        recordKind: 'rrn.tx.proposal',
        recordSigner: CAROL,
        amountCenti: 1500,
        receiver: SELF,
      },
    ],
    ...overrides,
  } as VerifiedEquivocation;
}

let current: Renderer | undefined;

async function render(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <EquivocationCase
            navigation={{goBack: jest.fn()} as any}
            route={{params: {caseId: CASE_ID}} as any}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  current = r;
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const allText = (r: Renderer): string =>
  r.root
    .findAll(n => (n.type as unknown as string) === 'Text')
    .map(textOf)
    .join('\n');
const hasText = (r: Renderer, text: string): boolean => allText(r).includes(text);

function button(r: Renderer, label: string): {onPress?: () => void} | undefined {
  return r.root.findAll(
    n => n.props?.accessibilityRole === 'button' && n.props?.accessibilityLabel === label,
  )[0]?.props;
}
async function press(fn?: () => void): Promise<void> {
  await act(async () => {
    fn?.();
  });
}

afterEach(() => {
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  mockView.data = view();
  mockView.isError = false;
  mockVerified = {data: record(), isError: false, error: null};
  mockCast.mockReset().mockResolvedValue({ok: true});
  mockReseat.mockReset().mockResolvedValue({ok: true});
});

test('a juror rules on the verified case', async () => {
  const r = await render();
  expect(button(r, 'Pick a ruling')?.onPress).toBeUndefined();

  await press(button(r, 'Overturn')?.onPress);
  expect(mockCast).not.toHaveBeenCalled();
  await press(button(r, 'Cast “Overturn”')?.onPress);

  expect(mockCast).toHaveBeenCalledWith(mockVerified.data, 0, 'overturn');
  expect(hasText(r, 'Ballot cast')).toBe(true);
});

test("the case shown is the signed record, not the station's JSON", async () => {
  mockView.data = view({subject: ALICE});
  const r = await render();
  expect(hasText(r, BOB)).toBe(true);
  expect(hasText(r, ALICE)).toBe(false);
  expect(hasText(r, shortAddress(ALICE))).toBe(false);
});

test('an evidence record another member signed says so', async () => {
  const r = await render();
  expect(hasText(r, `signed by ${shortAddress(CAROL)}, not the accused`)).toBe(true);
  expect(hasText(r, `signed by ${shortAddress(BOB)}`)).toBe(false);
});

test('a certificate overspend does not claim the cap was crossed', async () => {
  mockVerified.data = record({basis: 'cert_overspend', certId: 'ce'.repeat(32), position: undefined});
  const r = await render();
  expect(hasText(r, 'It can’t check the certificate’s cap')).toBe(true);
});

test('no verified record, no ballot or re-seat', async () => {
  const lapsed = view({resolution: 'lapsed', next_reseat_round: 1, panel: []});
  for (const error of [
    new StationClientError('unreachable', 'timeout'),
    new RecordUnverifiedError('IdMismatch'),
  ]) {
    for (const v of [view(), lapsed]) {
      mockView.data = v;
      mockVerified = {isError: true, error};
      const r = await render();
      expect(hasText(r, 'This couldn’t be checked')).toBe(true);
      expect(button(r, 'Overturn')).toBeUndefined();
      expect(button(r, 'Confirm')).toBeUndefined();
      expect(button(r, 'Seat a new jury')).toBeUndefined();
      act(() => r.unmount());
      current = undefined;
    }
  }
});

test('read-only when the station lacks the binding', async () => {
  mockVerified = {
    isError: true,
    error: new StationClientError('method-error', 'unknown record kind'),
  };
  const r = await render();
  expect(hasText(r, 'Ask your operator to update the station')).toBe(true);
  expect(button(r, 'Overturn')).toBeUndefined();
  expect(mockCast).not.toHaveBeenCalled();
});

test('while the record is being opened the ruling buttons are disabled', async () => {
  mockVerified = {isError: false, error: null};
  const r = await render();
  expect(button(r, 'Overturn')?.onPress).toBeUndefined();
  expect(button(r, 'Pick a ruling')?.onPress).toBeUndefined();
});

test('a juror redrawn in the next round can rule again', async () => {
  const r = await render();
  await press(button(r, 'Overturn')?.onPress);
  await press(button(r, 'Cast “Overturn”')?.onPress);
  expect(hasText(r, 'Ballot cast')).toBe(true);

  // The round lapses, a new jury is seated, and this member is drawn again.
  mockView.data = view({round: 1});
  await act(async () => {
    r.update(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <EquivocationCase
            navigation={{goBack: jest.fn()} as any}
            route={{params: {caseId: CASE_ID}} as any}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });

  expect(hasText(r, 'Ballot cast')).toBe(false);
  await press(button(r, 'Confirm')?.onPress);
  await press(button(r, 'Cast “Confirm”')?.onPress);
  expect(mockCast).toHaveBeenLastCalledWith(mockVerified.data, 1, 'confirm');
});

test('a lapsed case offers re-seat at next_reseat_round to a non-subject only', async () => {
  mockView.data = view({resolution: 'lapsed', round: 1, next_reseat_round: 2, panel: []});
  let r = await render();
  await press(button(r, 'Seat a new jury')?.onPress);
  expect(mockReseat).toHaveBeenCalledWith(mockVerified.data, 2);
  expect(hasText(r, 'A new jury is being seated')).toBe(true);
  act(() => r.unmount());

  mockView.data = view({resolution: 'pending', next_reseat_round: null, panel: []});
  r = await render();
  expect(button(r, 'Seat a new jury')).toBeUndefined();
  act(() => r.unmount());

  mockView.data = view({resolution: 'lapsed', round: 1, next_reseat_round: 2, panel: []});
  mockVerified.data = record({subject: SELF});
  r = await render();
  expect(button(r, 'Seat a new jury')).toBeUndefined();
});

test('the subject sees no ballot or re-seat button', async () => {
  mockVerified.data = record({subject: SELF});
  for (const v of [view(), view({resolution: 'lapsed', next_reseat_round: 1})]) {
    mockView.data = v;
    const r = await render();
    expect(button(r, 'Overturn')).toBeUndefined();
    expect(button(r, 'Seat a new jury')).toBeUndefined();
    act(() => r.unmount());
    current = undefined;
  }
});

test("the station's refusals read as plain language", async () => {
  const cases: [string | undefined, string][] = [
    ['dispute.already_voted', 'You’ve already voted.'],
    ['dispute.not_seated', 'You don’t hold a seat on this panel.'],
    ['dispute.window_closed', 'The time for this has passed.'],
    [undefined, 'Couldn’t cast your ballot. Your station refused it.'],
  ];
  for (const [reason, copy] of cases) {
    mockCast.mockReset().mockResolvedValue(answered('the station’s words', reason));
    const r = await render();
    await press(button(r, 'Confirm')?.onPress);
    await press(button(r, 'Cast “Confirm”')?.onPress);
    expect([reason, hasText(r, copy)]).toEqual([reason, true]);
    expect(hasText(r, 'the station’s words')).toBe(false);
    act(() => r.unmount());
    current = undefined;
  }

  mockView.data = view({resolution: 'lapsed', next_reseat_round: 1, panel: []});
  mockReseat.mockResolvedValue(
    answered('this equivocation case cannot be re-seated right now', 'dispute.not_reseatable'),
  );
  const r = await render();
  await press(button(r, 'Seat a new jury')?.onPress);
  expect(hasText(r, 'This case can’t get a new jury right now.')).toBe(true);
});
