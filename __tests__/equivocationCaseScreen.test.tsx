/**
 * @format
 *
 * One equivocation case (ADR-0025). The screen renders the station-signed
 * record the core opened, never the station's JSON, and offers a ballot or a
 * re-seat only over that opened record: a seated juror rules on it in the
 * view's round, a non-subject member re-seats a lapsed case at the view's
 * next round, and without an opened record nothing is offered. The one
 * exception is evidence the station keeps private from this member, who may
 * still ask for a new jury. No juror but the member is named.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {EquivocationCase} from '../src/screens/main/EquivocationCase';
import {shortAddress} from '../src/ledger/format';
import {
  StationClientError,
  type CaseCard,
  type EquivocationCaseView,
} from '../src/network/StationClient';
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

const mockView: {
  data?: EquivocationCaseView;
  error: Error | null;
  isError: boolean;
  refetch: jest.Mock;
} = {
  error: null,
  isError: false,
  refetch: jest.fn(),
};
let mockVerified: {
  data?: VerifiedEquivocation;
  isError: boolean;
  error: unknown;
  isFetching?: boolean;
  refetch?: jest.Mock;
};
const mockCast = jest.fn();
let mockCases: {data?: {cards: CaseCard[]; more: number}; isError: boolean} = {isError: false};
const mockReseat = jest.fn();

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useEquivocationCase: () => mockView,
  useVerifiedEquivocation: () => mockVerified,
  useIdentity: () => ({data: {address: SELF}}),
  useCastEquivocationBallot: () => mockCast,
  useReseatEquivocation: () => mockReseat,
  useMyCases: () => mockCases,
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

const element = () => (
  <SafeAreaProvider initialMetrics={metrics}>
    <ThemeProvider>
      <EquivocationCase
        navigation={{goBack: jest.fn()} as any}
        route={{params: {caseId: CASE_ID}} as any}
      />
    </ThemeProvider>
  </SafeAreaProvider>
);

async function render(): Promise<Renderer> {
  let r!: Renderer;
  await act(async () => {
    r = ReactTestRenderer.create(element());
  });
  current = r;
  return r;
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
function hidden(node: Instance): boolean {
  for (let n: Instance | null = node; n !== null; n = n.parent) {
    if (StyleSheet.flatten(n.props.style)?.display === 'none') {
      return true;
    }
  }
  return false;
}
const allText = (r: Renderer): string =>
  r.root
    .findAll(n => (n.type as unknown as string) === 'Text' && !hidden(n))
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
  mockView.error = null;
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
  expect(mockReseat).toHaveBeenCalledWith(CASE_ID, 2);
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
    ['dispute.not_seated', 'You haven’t been called to this case, or its jury is already complete.'],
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

/** What the station answers a member who may not read a case's evidence. */
const refused = () =>
  new StationClientError('method-error', 'no servable record with that id', -32602);

const PRIVATE = 'The evidence is private';

test('evidence kept private still lets this member ask for a new jury', async () => {
  mockView.data = view({
    resolution: 'lapsed',
    next_reseat_round: 1,
    panel: [],
    votes_hidden: true,
  });
  mockVerified = {isError: true, error: refused()};
  const r = await render();

  expect(hasText(r, PRIVATE)).toBe(true);
  expect(hasText(r, 'This couldn’t be checked')).toBe(false);
  expect(hasText(r, 'without having seen the evidence')).toBe(true);
  await press(button(r, 'Seat a new jury')?.onPress);
  expect(mockReseat).toHaveBeenCalledWith(CASE_ID, 1);
});

test('a newly seated juror asks again only once the read in flight has answered', async () => {
  const refetch = jest.fn();
  mockView.data = view({votes_hidden: true});
  mockVerified = {isError: true, error: refused(), isFetching: true, refetch};
  const r = await render();
  expect(refetch).not.toHaveBeenCalled();

  mockVerified = {isError: true, error: refused(), isFetching: false, refetch};
  await act(async () => {
    r.update(element());
  });
  expect(refetch).toHaveBeenCalledTimes(1);
});

test('the accused is not offered a new jury on evidence they are refused', async () => {
  mockView.data = view({
    subject: SELF,
    resolution: 'lapsed',
    next_reseat_round: 1,
    panel: [],
    votes_hidden: true,
  });
  mockVerified = {isError: true, error: refused()};
  const r = await render();
  expect(button(r, 'Seat a new jury')).toBeUndefined();
});

test('a station of the older rules keeps no evidence private', async () => {
  mockView.data = view({resolution: 'lapsed', next_reseat_round: 1, panel: []});
  mockVerified = {isError: true, error: refused()};
  const r = await render();
  expect(hasText(r, PRIVATE)).toBe(false);
  expect(hasText(r, 'This couldn’t be checked')).toBe(true);
  expect(button(r, 'Seat a new jury')).toBeUndefined();
});

test('a member drawn after being refused the evidence fetches it again', async () => {
  const refetch = jest.fn();
  mockView.data = view({panel: [], votes_hidden: true});
  mockVerified = {isError: true, error: refused(), refetch};
  const r = await render();
  expect(refetch).not.toHaveBeenCalled();

  mockView.data = view({
    round: 1,
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
    votes_hidden: true,
  });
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
  expect(refetch).toHaveBeenCalled();
});

test('a jury this member is not shown is not a jury with nobody on it', async () => {
  mockView.data = view({panel: [], votes_hidden: true});
  const r = await render();
  expect(hasText(r, 'No jurors')).toBe(false);
  expect(hasText(r, 'The other jurors and how they rule are not shown.')).toBe(true);
});

test('no juror is named, even by a station that sends them all', async () => {
  const r = await render();
  expect(hasText(r, 'You')).toBe(true);
  // CAROL also signed a piece of the evidence, which is not a seat.
  expect(allText(r).split(shortAddress(CAROL)).length - 1).toBe(1);
});

test('a replica says it only shows records', async () => {
  mockView.data = undefined;
  mockView.isError = true;
  mockView.error = new StationClientError('method-error', 'read-replica', -32010);
  mockVerified = {isError: true, error: mockView.error};
  const r = await render();
  expect(hasText(r, 'This station only shows records, so it can’t show this.')).toBe(true);
  expect(hasText(r, PRIVATE)).toBe(false);
  expect(hasText(r, 'This couldn’t be checked')).toBe(false);
});

test('a seat nobody voted from is not still awaited once the round is over', async () => {
  for (const resolution of ['confirmed', 'lapsed'] as const) {
    mockView.data = view({
      resolution,
      panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
      votes_hidden: true,
    });
    const r = await render();
    expect(hasText(r, 'Did not vote')).toBe(true);
    expect(hasText(r, 'Awaiting')).toBe(false);
    act(() => r.unmount());
    current = undefined;
  }
});

test('the private evidence names only the latest round’s jurors as readers', async () => {
  mockView.data = view({panel: [], votes_hidden: true});
  mockVerified = {isError: true, error: refused(), refetch: jest.fn()};
  const r = await render();
  expect(hasText(r, 'the jurors of its latest round')).toBe(true);
});

test('a juror is told they were drawn by lot, by when, and who sees the votes', async () => {
  mockView.data = view();
  const due = Math.floor(new Date(2027, 0, 1, 14, 30).getTime() / 1000);
  mockCases = {
    isError: false,
    data: {
      cards: [
        {
          case_id: CASE_ID,
          kind: 'equivocation',
          role: 'juror',
          stage: 'jury',
          your_move: 'rule',
          move_by: due,
          ends_at: due + 1,
          outcome: null,
        },
      ],
      more: 0,
    },
  };
  const r = await render();
  expect(hasText(r, 'You were chosen by lot to judge this case.')).toBe(true);
  expect(
    hasText(r, 'Rule by Fri, Jan 1 at 14:30. That is the last day a ruling can be given.'),
  ).toBe(true);
  expect(hasText(r, 'The person who runs your station can see the votes.')).toBe(true);
});

const readFails = () => {
  mockView.isError = true;
  mockView.error = new StationClientError('unreachable', 'timeout');
};

test('a read that fails takes the old case off the screen', async () => {
  const r = await render();
  readFails();
  await act(async () => r.update(element()));

  expect(hasText(r, 'Can’t reach your station')).toBe(true);
  for (const old of ['round 0', BOB, 'Round closes in', 'You’ve been drawn onto the jury']) {
    expect([old, hasText(r, old)]).toEqual([old, false]);
  }
});

test('a ruling picked outlasts a read that fails and then works', async () => {
  const r = await render();
  await press(button(r, 'Confirm')?.onPress);

  readFails();
  await act(async () => r.update(element()));
  mockView.isError = false;
  mockView.error = null;
  await act(async () => r.update(element()));

  expect(hasText(r, 'Cast “Confirm”')).toBe(true);
});
