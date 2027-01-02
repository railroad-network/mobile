/**
 * @format
 *
 * Dispute detail. The assertions here pin the role→action
 * matrix — the whole point of the screen — so it can never offer the wrong action
 * for the viewer's role in a dispute: the counterparty may respond, a seated
 * juror may rule, and the raiser or an onlooker is read-only. It also checks that
 * a verdict is a deliberate two-tap action, that the station's rejection of a
 * duplicate is surfaced as plain language, and that a terminal outcome closes the
 * actions off entirely. What it says is held to the station's rules: withheld
 * votes are never a zero, each side's words are shown only once checked, no
 * juror is named, and a station of the older rules is not described by the newer.
 */
import React from 'react';
import {StyleSheet} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {DisputeDetail} from '../src/screens/main/DisputeDetail';
import type {DisputeDetail as DisputeDetailData} from '../src/network/StationClient';
import {RecordUnverifiedError, type VerifiedProposal} from '../src/wallet/verifiedRecord';
import {asWriteError} from '../src/ledger/useLedger';
import {StationClientError, type CaseCard} from '../src/network/StationClient';
import {registerRrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex} from '../src/crypto/hex';
import {disputeCopy} from '../src/screens/main/disputeCopy';
import {clearDrafts} from '../src/ledger/drafts';

const answered = (message: string, reason?: string) =>
  asWriteError(
    Object.assign(new StationClientError('method-error', message, -32602), {writeAttempted: true, reason}),
  );

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self0000000000000000000000000000000'}}),
}));

const SELF = 'rrn1self0000000000000000000000000000000';
const OTHER = 'rrn1other000000000000000000000000000000';
const JUROR2 = 'rrn1juror2000000000000000000000000000000';

const mockDispute: {
  data?: DisputeDetailData;
  error: Error | null;
  isLoading: boolean;
  isError: boolean;
  refetch: jest.Mock;
} = {error: null, isLoading: false, isError: false, refetch: jest.fn()};

const mockRespondFn = jest.fn();
const mockCastVerdictFn = jest.fn();
const mockOpenEscalationFn = jest.fn();
const mockCastBallotFn = jest.fn();
let mockVerified: {data?: VerifiedProposal; isError: boolean; error: unknown} = {
  isError: false,
  error: null,
};
let mockCases: {
  data?: {cards: CaseCard[]; more: number; allAskingRead?: boolean};
  error?: Error;
  isError: boolean;
};
const mockRefreshCases = jest.fn();

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useDispute: () => mockDispute,
  useIdentity: () => ({data: {address: SELF}}),
  useRespondToDispute: () => mockRespondFn,
  useCastVerdict: () => mockCastVerdictFn,
  useOpenEscalation: () => mockOpenEscalationFn,
  useCastEscalationBallot: () => mockCastBallotFn,
  useVerifiedProposal: () => mockVerified,
  useMyCases: () => mockCases,
  useRefreshCases: () => mockRefreshCases,
}));

jest.mock('../src/marketplace/useMarketplace', () => ({
  useListingDetail: () => ({data: {title: 'Seasoned oak'}}),
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

const TX_ID = 'bb'.repeat(32);

/** What the core makes of each signed body; any other is refused. */
const signed = new Map<string, {author: string; text: string}>();

registerRrnCryptoFfi({
  disputeStatementOpen: (body: Uint8Array) => {
    const opened = signed.get(bytesToHex(body));
    if (opened === undefined) {
      throw new Error('BadSignature');
    }
    return {...opened, evidenceHash: undefined, signedAt: Math.floor(Date.now() / 1000) - 60};
  },
} as any);

/** A statement the station serves, which opens as `author` writing `text`. */
function statement(body: string, author: string, text: string) {
  signed.set(body, {author, text});
  return {body_hex: body, signer_hex: '11', signature_hex: '22'};
}

const GRIEVANCE = () => statement('a0', OTHER, 'goods never arrived');

function detail(overrides: Partial<DisputeDetailData> = {}): DisputeDetailData {
  const now = Math.floor(Date.now() / 1000);
  return {
    tx_id: TX_ID,
    sender: OTHER,
    receiver: SELF,
    raiser: OTHER,
    reason: 'goods never arrived',
    opened_at: now - 3600,
    window_ends_at: now + 3600,
    tally: {uphold: 0, reject: 0, awaiting: 3, panel_size: 3, votes_hidden: true},
    resolution: 'pending',
    responses: [],
    panel: [],
    eligible_pool_size: 8,
    statements: [GRIEVANCE()],
    ...overrides,
  };
}

/** The same dispute as a station of the older rules serves it. */
function olderStation(overrides: Partial<DisputeDetailData> = {}): DisputeDetailData {
  const data = detail({
    tally: {uphold: 0, reject: 0, awaiting: 3, panel_size: 3},
    ...overrides,
  });
  delete data.statements;
  return data;
}

/** A tally the station shows once the jury has ruled. */
const ruled = (uphold: number, reject: number) => ({
  uphold,
  reject,
  awaiting: 3 - uphold - reject,
  panel_size: 3,
  votes_hidden: false,
});

function verifiedRequest(overrides: Partial<VerifiedProposal> = {}): VerifiedProposal {
  return {
    id: TX_ID,
    sender: OTHER,
    receiver: SELF,
    amountCenti: -2000,
    memo: 'Firewood delivery',
    effectiveTier: 1,
    nonce: 2,
    proposedAt: 1_700_000_000,
    expiresAt: 1_700_086_400,
    ...overrides,
  } as VerifiedProposal;
}

let current: Renderer | undefined;

function element(): React.ReactElement {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DisputeDetail
          navigation={{goBack: jest.fn()} as any}
          route={{params: {txId: TX_ID}} as any}
        />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

async function renderDetail(): Promise<Renderer> {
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
/** Whether the node, or a view around it, is taken off the screen. */
function hidden(node: Instance): boolean {
  for (let n: Instance | null = node; n !== null; n = n.parent) {
    if (StyleSheet.flatten(n.props.style)?.display === 'none') {
      return true;
    }
  }
  return false;
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text) && !hidden(n),
  ).length > 0;

/** Finds a pressable by accessibility label and returns its (maybe-undefined) onPress. */
function pressableByLabel(r: Renderer, label: string): {onPress?: () => void} {
  const nodes = r.root.findAll(
    n => typeof n.props?.onPress !== 'undefined' && n.props?.accessibilityLabel === label,
  );
  return nodes[0]?.props ?? {};
}
async function press(fn?: () => void): Promise<void> {
  await act(async () => {
    fn?.();
  });
}
/** Types into the first (multiline) TextInput on screen. */
async function type(r: Renderer, value: string): Promise<void> {
  const input = r.root.findAll(n => (n.type as unknown as string) === 'TextInput')[0];
  await act(async () => {
    input.props.onChangeText?.(value);
  });
}

afterEach(() => {
  // Unmount so the Countdown's interval is cleared (no leaked timers).
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  clearDrafts();
  signed.clear();
  mockDispute.data = detail();
  mockDispute.error = null;
  mockDispute.isLoading = false;
  mockDispute.isError = false;
  mockDispute.refetch = jest.fn();
  mockRespondFn.mockReset();
  mockCastVerdictFn.mockReset();
  mockOpenEscalationFn.mockReset();
  mockCastBallotFn.mockReset();
  mockVerified = {data: verifiedRequest(), isError: false, error: null};
  mockCases = {isError: false, data: {cards: [], more: 0}};
  mockRefreshCases.mockReset();
});

/** An open escalation view, as the station's read surface returns it. */
function escalation(
  overrides: Partial<NonNullable<DisputeDetailData['escalation']>> = {},
): NonNullable<DisputeDetailData['escalation']> {
  const now = Math.floor(Date.now() / 1000);
  return {
    reason: 'appeal',
    initiator: OTHER,
    opened_at: now - 600,
    closes_at: now + 3600,
    uphold: 1,
    reject: 0,
    eligible: 5,
    quorum_met: false,
    approval_met: true,
    ...overrides,
  };
}

test('the counterparty (a party who did not raise it) is offered a response', async () => {
  // SELF is the receiver; OTHER raised it — so SELF is the counterparty.
  const r = await renderDetail();
  expect(hasText(r, 'Respond to this dispute')).toBe(true);
  expect(hasText(r, 'You’ve been called to this jury')).toBe(false);
});

test('filing a response types, submits, and confirms', async () => {
  mockRespondFn.mockResolvedValue({ok: true});
  const r = await renderDetail();

  // Disabled until a statement is entered.
  expect(pressableByLabel(r, 'File response').onPress).toBeUndefined();

  await type(r, 'tracking shows delivered');
  await press(pressableByLabel(r, 'File response').onPress);

  expect(mockRespondFn).toHaveBeenCalledWith(mockVerified.data, 'tracking shows delivered');
  expect(hasText(r, 'Response filed')).toBe(true);
});

test('a party who already responded sees no response form', async () => {
  mockDispute.data = detail({
    responses: [{responder: SELF, statement: 'my side', responded_at: 1}],
  });
  const r = await renderDetail();
  expect(hasText(r, 'Respond to this dispute')).toBe(false);
  expect(hasText(r, 'Response filed')).toBe(true);
});

test('a seated juror is offered a verdict — not a response', async () => {
  // Neither party; drawn onto the panel with the seat still awaiting.
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    panel: [
      {juror: SELF, seated_at: 1, verdict: 'awaiting'},
      {juror: JUROR2, seated_at: 1, verdict: 'uphold'},
    ],
  });
  const r = await renderDetail();
  expect(hasText(r, 'You’ve been called to this jury')).toBe(true);
  expect(hasText(r, 'Respond to this dispute')).toBe(false);
});

test('casting a verdict takes two taps and records success', async () => {
  mockCastVerdictFn.mockResolvedValue({ok: true});
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });
  const r = await renderDetail();

  // Disabled until a ruling is picked.
  expect(pressableByLabel(r, 'Pick a verdict').onPress).toBeUndefined();

  await press(pressableByLabel(r, 'Cancel the payment').onPress);
  await press(pressableByLabel(r, 'Cast “Cancel the payment”').onPress);

  expect(mockCastVerdictFn).toHaveBeenCalledWith(mockVerified.data, true);
  expect(hasText(r, 'Verdict cast')).toBe(true);
});

test('a duplicate verdict is surfaced in plain language', async () => {
  mockCastVerdictFn.mockResolvedValue(
    answered('juror has already voted on this dispute', 'dispute.already_voted'),
  );
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Let the payment stand').onPress);
  await press(pressableByLabel(r, 'Cast “Let the payment stand”').onPress);
  expect(hasText(r, 'You’ve already voted.')).toBe(true);
});

test('the raiser is read-only — no response, no verdict', async () => {
  mockDispute.data = detail({sender: SELF, receiver: OTHER, raiser: SELF});
  const r = await renderDetail();
  expect(hasText(r, 'Waiting for a ruling')).toBe(true);
  expect(hasText(r, 'Respond to this dispute')).toBe(false);
  expect(hasText(r, 'You’ve been called to this jury')).toBe(false);
});

test('a terminal outcome closes the actions and shows the result', async () => {
  // Even a seated juror gets no action once the dispute is upheld.
  mockDispute.data = detail({
    resolution: 'upheld',
    tally: {uphold: 2, reject: 1, awaiting: 0, panel_size: 3},
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
  });
  const r = await renderDetail();
  expect(hasText(r, 'This dispute has reached an outcome')).toBe(true);
  expect(hasText(r, 'You’ve been called to this jury')).toBe(false);
  expect(hasText(r, 'Payment cancelled')).toBe(true);
});

test('a party can appeal a jury ruling in its appeal window', async () => {
  // SELF is a party; the jury has ruled and the appeal window is open.
  mockOpenEscalationFn.mockResolvedValue({ok: true});
  mockDispute.data = detail({resolution: 'awaiting_appeal'});
  mockCases = {isError: false, data: {cards: [ruledCard('appeal')], more: 0}};
  const r = await renderDetail();
  expect(hasText(r, 'The jury has ruled')).toBe(true);

  await press(pressableByLabel(r, 'Appeal to the community').onPress);
  expect(mockOpenEscalationFn).toHaveBeenCalledWith(mockVerified.data, 'appeal');
  expect(hasText(r, 'Put to the community')).toBe(true);
});

test('a party can escalate when the jury pool is too small to seat a panel', async () => {
  // Pending, with a pool of 1 — below the majority of a 3-seat panel.
  mockOpenEscalationFn.mockResolvedValue({ok: true});
  mockDispute.data = detail({resolution: 'pending', eligible_pool_size: 1});
  const r = await renderDetail();
  expect(hasText(r, 'Too few members for a jury')).toBe(true);

  await press(pressableByLabel(r, 'Ask the community').onPress);
  expect(mockOpenEscalationFn).toHaveBeenCalledWith(mockVerified.data, 'cannot_seat');
});

test('an eligible non-party member is offered an escalation ballot', async () => {
  mockCastBallotFn.mockResolvedValue({ok: true});
  // SELF is neither party; an escalation is open and the sub-window is running.
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    resolution: 'escalation_pending',
    escalation: escalation({reason: 'cannot_seat'}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Cast your ballot')).toBe(true);

  // Two taps, like a juror verdict.
  expect(pressableByLabel(r, 'Pick a ballot').onPress).toBeUndefined();
  await press(pressableByLabel(r, 'Cancel the payment').onPress);
  await press(pressableByLabel(r, 'Cast “Cancel the payment”').onPress);

  expect(mockCastBallotFn).toHaveBeenCalledWith(mockVerified.data, true);
  expect(hasText(r, 'Ballot cast')).toBe(true);
});

test('a party is recused from voting in an open escalation', async () => {
  // SELF is the receiver — a party — so no ballot, just a recusal note.
  mockDispute.data = detail({
    resolution: 'escalation_pending',
    escalation: escalation(),
  });
  const r = await renderDetail();
  expect(hasText(r, 'You’re a party — recused')).toBe(true);
  expect(hasText(r, 'Cast your ballot')).toBe(false);
});

/** A seated panel with the given verdicts, one juror each. */
function panel(...verdicts: Array<'uphold' | 'reject' | 'awaiting'>) {
  const now = Math.floor(Date.now() / 1000);
  return verdicts.map((verdict, i) => ({
    juror: `rrn1juror${i}00000000000000000000000000000`,
    seated_at: now - 1200,
    verdict,
  }));
}

test('a decided escalation is read-only and shows the outcome', async () => {
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    resolution: 'escalation_upheld',
    panel: panel('uphold', 'uphold', 'reject'),
    escalation: escalation({uphold: 4, reject: 1, quorum_met: true}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Cast your ballot')).toBe(false);
});

test('an appeal that overturns the jury reads as won', async () => {
  // Jury rejected (2–1); the community upheld the dispute — the appeal overturned it.
  mockDispute.data = detail({
    resolution: 'escalation_upheld',
    tally: ruled(1, 2),
    escalation: escalation({reason: 'appeal', uphold: 3, reject: 1, quorum_met: true}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Appeal won — the community overturned the jury')).toBe(true);
});

test('an appeal the community agrees with reads as lost', async () => {
  // Jury rejected; the community also rejected — the appeal did not change the ruling.
  mockDispute.data = detail({
    resolution: 'escalation_rejected',
    tally: ruled(1, 2),
    escalation: escalation({reason: 'appeal', uphold: 1, reject: 3, quorum_met: true}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Appeal lost — the jury’s ruling stands')).toBe(true);
});

test('a lapsed vote says the payment stands', async () => {
  mockDispute.data = detail({
    resolution: 'escalation_lapsed',
    escalation: escalation({reason: 'cannot_seat', uphold: 1, reject: 0, quorum_met: false}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'The vote didn’t cancel the payment')).toBe(true);
  expect(hasText(r, 'gives way')).toBe(false);
});

const appealUnderWay = (overrides: Partial<NonNullable<DisputeDetailData['escalation']>>) =>
  detail({
    resolution: 'escalation_pending',
    tally: ruled(2, 1),
    escalation: escalation({eligible: 20, ...overrides}),
  });

test('a vote under way says what it takes and what closing now would do', async () => {
  // Enough against the ruling that cancels, and then a tie, which leaves it.
  mockDispute.data = appealUnderWay({uphold: 3, reject: 6, quorum_met: true});
  let r = await renderDetail();
  expect(hasText(r, 'at least 6 votes to let it stand')).toBe(true);
  expect(hasText(r, 'If the vote closed now, the payment would stand.')).toBe(true);
  act(() => r.unmount());

  mockDispute.data = appealUnderWay({uphold: 6, reject: 6, quorum_met: true});
  r = await renderDetail();
  expect(hasText(r, 'If the vote closed now, the payment would be cancelled.')).toBe(true);
  expect(hasText(r, 'Leaning')).toBe(false);
  expect(hasText(r, 'Quorum')).toBe(false);
  expect(hasText(r, 'Vote closes in')).toBe(true);
  expect(hasText(r, 'The jury has until')).toBe(false);
});

test('a vote too small to change anything says so', async () => {
  mockDispute.data = detail({
    resolution: 'escalation_pending',
    escalation: escalation({reason: 'cannot_seat', eligible: 1, uphold: 0, reject: 0}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Too few members can vote to change anything.')).toBe(true);
  expect(hasText(r, 'Too few members could be called to form a jury.')).toBe(true);
  expect(hasText(r, 'Votes are hidden')).toBe(false);
});

test('a vote on a station of the older rules is counted, not judged', async () => {
  mockDispute.data = olderStation({
    resolution: 'escalation_pending',
    escalation: escalation({uphold: 3, reject: 1, quorum_met: true}),
  });
  const r = await renderDetail();
  expect(hasText(r, '3 to cancel · 1 to let it stand · 5 can vote')).toBe(true);
  expect(hasText(r, 'If the vote closed now')).toBe(false);
  expect(hasText(r, 'Leaning')).toBe(false);
  expect(hasText(r, 'Quorum')).toBe(false);
});

test('withheld votes read as hidden, never as none', async () => {
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    tally: {uphold: 0, reject: 0, awaiting: 0, panel_size: 3, votes_hidden: true},
  });
  const r = await renderDetail();
  expect(hasText(r, 'Votes are hidden until the jury has ruled.')).toBe(true);
  expect(hasText(r, 'to cancel')).toBe(false);
  expect(hasText(r, 'still to rule')).toBe(false);
  expect(hasText(r, 'No jurors')).toBe(false);
});

test('no juror is named, even by a station that sends them all', async () => {
  mockDispute.data = olderStation({
    sender: OTHER,
    receiver: JUROR2,
    tally: {uphold: 1, reject: 0, awaiting: 2, panel_size: 3},
    panel: [
      {juror: SELF, seated_at: 1, verdict: 'awaiting'},
      {juror: 'rrn1zzzzzzz00000000000000000000zzzzzzz', seated_at: 1, verdict: 'uphold'},
    ],
  });
  const r = await renderDetail();
  expect(hasText(r, 'zzzz')).toBe(false);
  expect(hasText(r, 'You')).toBe(true);
  expect(hasText(r, '1 to cancel the payment · 0 to let it stand · 2 still to rule')).toBe(true);
});

test('each side’s words are shown from the signed statements, quoted', async () => {
  mockDispute.data = detail({
    reason: 'what the station says',
    responses: [{responder: SELF, statement: 'station says too', responded_at: 1}],
    statements: [
      statement('a1', OTHER, 'the crate\u202E never arrived'),
      statement('b2', SELF, 'I left it on the porch'),
    ],
  });
  const r = await renderDetail();
  expect(hasText(r, '“\u2068the crate never arrived\u2069”')).toBe(true);
  expect(hasText(r, '“\u2068I left it on the porch\u2069”')).toBe(true);
  expect(hasText(r, 'The payee wrote')).toBe(true);
  expect(hasText(r, 'You wrote')).toBe(true);
  expect(hasText(r, 'station says')).toBe(false);
});

const NOT_CHECKED = 'This couldn’t be checked on this phone, so it isn’t shown.';

test('a statement that fails the check is not shown as theirs', async () => {
  const forged = {body_hex: 'ff', signer_hex: '11', signature_hex: '22'};
  const byAStranger = statement('c3', JUROR2, 'a stranger’s words');
  for (const served of [forged, byAStranger]) {
    mockDispute.data = detail({reason: 'unchecked words', statements: [served]});
    const r = await renderDetail();
    expect(hasText(r, NOT_CHECKED)).toBe(true);
    expect(hasText(r, 'unchecked words')).toBe(false);
    expect(hasText(r, 'a stranger’s words')).toBe(false);
    act(() => r.unmount());
  }
});

test('no words are shown before the payment they are about is checked', async () => {
  mockVerified = {data: undefined, isError: true, error: new RecordUnverifiedError('BadSignature')};
  const r = await renderDetail();
  expect(hasText(r, NOT_CHECKED)).toBe(true);
  expect(hasText(r, 'goods never arrived')).toBe(false);
});

test('a station that sends no signed words has none shown as theirs', async () => {
  mockDispute.data = olderStation({
    reason: 'unsigned grievance',
    responses: [{responder: SELF, statement: 'unsigned answer', responded_at: 1}],
  });
  const r = await renderDetail();
  expect(hasText(r, NOT_CHECKED)).toBe(true);
  expect(hasText(r, 'unsigned')).toBe(false);
});

test('the jury’s limit is not shown as the end of an appeal', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: false, data: {cards: [ruledCard('appeal')], more: 0}};
  const r = await renderDetail();
  expect(hasText(r, 'closes in')).toBe(false);
  expect(hasText(r, 'The jury has until')).toBe(false);
  expect(hasText(r, 'You have two days from the ruling')).toBe(true);
  expect(hasText(r, 'at least three of them (two where fewer than five members can vote)')).toBe(true);
  expect(hasText(r, 'at least 30%')).toBe(true);
  expect(hasText(r, 'The vote runs five days.')).toBe(true);
});

test('a station of the older rules is not described by the newer ones', async () => {
  mockDispute.data = olderStation({resolution: 'awaiting_appeal'});
  mockCases = {isError: true, error: new StationClientError('method-error', 'no', -32601)};
  let r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(true);
  expect(hasText(r, 'two days')).toBe(false);
  expect(hasText(r, '30%')).toBe(false);
  act(() => r.unmount());

  mockDispute.data = olderStation({eligible_pool_size: 1});
  r = await renderDetail();
  expect(hasText(r, 'Ask the community')).toBe(true);
  expect(hasText(r, 'at least two vote')).toBe(false);
  act(() => r.unmount());

  mockDispute.data = olderStation({resolution: 'upheld'});
  r = await renderDetail();
  expect(hasText(r, 'The payment will be cancelled.')).toBe(true);
  expect(hasText(r, 'standing')).toBe(false);
});

test('asking the community says what it cannot do', async () => {
  mockDispute.data = detail({eligible_pool_size: 1});
  const r = await renderDetail();
  expect(
    hasText(r, 'It can’t cancel the payment unless at least two vote to.'),
  ).toBe(true);
  expect(hasText(r, 'Waiting for a ruling')).toBe(false);
});

test('a cancelled payment names who may lose standing', async () => {
  mockDispute.data = detail({resolution: 'upheld', tally: ruled(2, 0)});
  const r = await renderDetail();
  expect(
    hasText(r, 'Whoever accepted the payment may lose some standing, unless they raised the dispute.'),
  ).toBe(true);
  expect(hasText(r, 'confirmer')).toBe(false);
});

test('a dispute the station will not show says so without claiming it is over', async () => {
  mockDispute.data = undefined;
  mockDispute.isError = true;
  mockDispute.error = new StationClientError('method-error', 'no live dispute', -32602);
  let r = await renderDetail();
  expect(hasText(r, 'no open dispute for you')).toBe(true);
  act(() => r.unmount());

  mockDispute.error = new StationClientError('method-error', 'read-replica', -32010);
  r = await renderDetail();
  expect(hasText(r, 'This station only shows records, so it can’t show this.')).toBe(true);
});

const jurorDetail = () =>
  detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });

const voterDetail = () =>
  detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    resolution: 'escalation_pending',
    escalation: escalation({reason: 'cannot_seat'}),
  });

test('a juror sees the verified amount before ruling', async () => {
  mockCastVerdictFn.mockResolvedValue({ok: true});
  mockDispute.data = jurorDetail();
  mockVerified.data = verifiedRequest({receiver: JUROR2});
  const r = await renderDetail();

  expect(hasText(r, 'What this dispute is about')).toBe(true);
  expect(hasText(r, '20.00')).toBe(true);
  expect(hasText(r, 'Firewood delivery')).toBe(true);
  const row = (label: string) =>
    r.root.findAll(
      n =>
        (n.type as unknown as string) === 'View' &&
        n.children.length === 2 &&
        textOf(n).startsWith(label),
    )[0];
  expect(textOf(row('Payer'))).toContain('rrn1juror');
  expect(textOf(row('Payee'))).toContain('rrn1other');

  await press(pressableByLabel(r, 'Let the payment stand').onPress);
  await press(pressableByLabel(r, 'Cast “Let the payment stand”').onPress);
  expect(mockCastVerdictFn).toHaveBeenCalledWith(mockVerified.data, false);
});

test('a voter sees the verified amount before casting a ballot', async () => {
  mockDispute.data = voterDetail();
  const r = await renderDetail();
  expect(hasText(r, 'Cast your ballot')).toBe(true);
  expect(hasText(r, 'What this dispute is about')).toBe(true);
  expect(hasText(r, '20.00')).toBe(true);
});

test('no verdict or ballot without a verified record', async () => {
  for (const error of [
    new Error('method not found: signed_record'),
    new RecordUnverifiedError('BadSignature'),
    new RecordUnverifiedError('wrong-variant'),
  ]) {
    mockVerified = {data: undefined, isError: true, error};
    for (const data of [jurorDetail(), voterDetail()]) {
      mockDispute.data = data;
      const r = await renderDetail();
      expect(hasText(r, 'This couldn’t be checked')).toBe(true);
      expect(hasText(r, 'What this dispute is about')).toBe(false);
      expect(pressableByLabel(r, 'Cancel the payment').onPress).toBeUndefined();
      expect(pressableByLabel(r, 'Pick a verdict').onPress).toBeUndefined();
      expect(pressableByLabel(r, 'Pick a ballot').onPress).toBeUndefined();
      act(() => r.unmount());
    }
  }
  expect(mockCastVerdictFn).not.toHaveBeenCalled();
  expect(mockCastBallotFn).not.toHaveBeenCalled();
});

test('while the record is being checked, a ruling cannot be cast', async () => {
  mockVerified = {data: undefined, isError: false, error: null};
  mockDispute.data = jurorDetail();
  const r = await renderDetail();
  expect(hasText(r, 'Checking the signed transaction')).toBe(true);
  await press(pressableByLabel(r, 'Cancel the payment').onPress);
  expect(pressableByLabel(r, 'Cast “Cancel the payment”').onPress).toBeUndefined();
});

test('a response past 2,048 bytes is stopped at the field', async () => {
  const r = await renderDetail();
  await type(r, 'é'.repeat(1025));

  expect(hasText(r, 'Your text is too long. Shorten it and send it again.')).toBe(true);
  expect(pressableByLabel(r, 'File response').onPress).toBeUndefined();
});

test('a dispute just raised is not said to be with a jury nobody has drawn', async () => {
  mockDispute.data = detail({sender: SELF, receiver: OTHER, raiser: SELF});
  const r = await renderDetail();
  expect(hasText(r, 'Waiting for a ruling')).toBe(true);
  expect(hasText(r, 'Now with the jury')).toBe(false);
  expect(hasText(r, 'With the jury')).toBe(false);
});

test('a juror past the jury’s limit is not offered a ruling', async () => {
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    raiser: OTHER,
    resolution: 'awaiting_appeal',
    tally: ruled(2, 0),
    window_ends_at: Math.floor(Date.now() / 1000) - 60,
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });
  const r = await renderDetail();
  expect(hasText(r, 'You’ve been called to this jury')).toBe(false);
  expect(hasText(r, 'Did not rule')).toBe(true);
  expect(hasText(r, 'Still to rule')).toBe(false);
});

test('a ruling stops being offered when the limit passes with the screen open', async () => {
  jest.useFakeTimers();
  try {
    mockDispute.data = detail({
      sender: OTHER,
      receiver: JUROR2,
      raiser: OTHER,
      window_ends_at: Math.floor(Date.now() / 1000) + 60,
      panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
    });
    const r = await renderDetail();
    expect(hasText(r, 'You’ve been called to this jury')).toBe(true);

    await act(async () => {
      jest.advanceTimersByTime(62_000);
    });
    expect(hasText(r, 'You’ve been called to this jury')).toBe(false);
    expect(hasText(r, 'Did not rule')).toBe(true);
    act(() => r.unmount());
    current = undefined;
  } finally {
    jest.useRealTimers();
  }
});

const cardDue = (move_by: number, ends_at: number): CaseCard => ({
  case_id: TX_ID,
  kind: 'payment',
  role: 'juror',
  stage: 'jury',
  your_move: 'rule',
  move_by,
  ends_at,
  outcome: null,
});

const DUE = Math.floor(new Date(2027, 0, 1, 14, 30).getTime() / 1000);

test('a juror is told they were drawn by lot, by when, and what each choice does', async () => {
  mockDispute.data = jurorDetail();
  mockVerified.data = verifiedRequest({receiver: JUROR2, listingId: 'cd'.repeat(32)});
  mockCases = {isError: false, data: {cards: [cardDue(DUE, DUE + 86_400)], more: 0}};
  const r = await renderDetail();

  expect(hasText(r, 'You were chosen by lot to judge this contested payment.')).toBe(true);
  expect(
    hasText(r, 'Rule by Fri, Jan 1 at 14:30. After that someone else may be asked too.'),
  ).toBe(true);
  expect(hasText(r, '“\u2068Firewood delivery\u2069”')).toBe(true);
  expect(hasText(r, '“\u2068Seasoned oak\u2069”')).toBe(true);
  expect(hasText(r, 'No Commons move.')).toBe(true);
  expect(hasText(r, '20.00 Commons go to the payee.')).toBe(true);
  expect(hasText(r, 'Your ruling is final.')).toBe(true);
  expect(hasText(r, 'Votes are hidden until the jury has ruled.')).toBe(true);
  expect(hasText(r, 'The person who runs your station can see the votes.')).toBe(true);
  expect(hasText(r, 'The payer has not answered.')).toBe(true);
  expect(hasText(r, 'couldn’t be checked on this phone. Bear that in mind')).toBe(false);
});

test('once one more has been called, the date is the last one', async () => {
  mockDispute.data = jurorDetail();
  mockCases = {isError: false, data: {cards: [cardDue(DUE, DUE)], more: 0}};
  const r = await renderDetail();
  expect(
    hasText(r, 'Rule by Fri, Jan 1 at 14:30. That is the last day a ruling can be given.'),
  ).toBe(true);
  expect(hasText(r, 'someone else may be asked')).toBe(false);
});

test('a juror is told before ruling that some words could not be checked', async () => {
  mockDispute.data = {
    ...jurorDetail(),
    statements: [{body_hex: 'ff', signer_hex: '11', signature_hex: '22'}],
  };
  const r = await renderDetail();
  expect(hasText(r, 'couldn’t be checked on this phone. Bear that in mind')).toBe(true);
});

test('a silent juror is not still to rule once an appeal vote is open', async () => {
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    resolution: 'escalation_pending',
    tally: ruled(2, 0),
    escalation: escalation({reason: 'appeal'}),
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });
  const r = await renderDetail();
  expect(hasText(r, 'Did not rule')).toBe(true);
  expect(hasText(r, 'Still to rule')).toBe(false);
});

test('a read that fails takes the old dispute off the screen', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockDispute.isError = true;
  mockDispute.error = new StationClientError('method-error', 'no live dispute', -32602);
  const r = await renderDetail();
  expect(hasText(r, 'no open dispute for you')).toBe(true);
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'Ruled · appeal open')).toBe(false);
});

test('what was typed outlasts a read that fails and then works', async () => {
  const r = await renderDetail();
  await type(r, 'it was on the porch');
  mockDispute.isError = true;
  mockDispute.error = new StationClientError('unreachable', 'timeout');
  await act(async () => r.update(element()));
  expect(hasText(r, 'Respond to this dispute')).toBe(false);
  mockDispute.isError = false;
  await act(async () => r.update(element()));
  const input = r.root.findAll(n => (n.type as unknown as string) === 'TextInput')[0];
  expect(input.props.value).toBe('it was on the porch');
});

test('an appeal counts down to the instant the station gives', async () => {
  const now = Math.floor(Date.now() / 1000);
  mockDispute.data = detail({
    resolution: 'awaiting_appeal',
    tally: ruled(2, 0),
    appeal_closes_at: now + 3 * 86_400 + 60,
  });
  const r = await renderDetail();
  expect(hasText(r, 'Appeal closes in')).toBe(true);
  expect(hasText(r, '3d')).toBe(true);
  expect(hasText(r, 'doesn’t say when they end')).toBe(false);
});

test('no appeal is offered past that instant', async () => {
  mockDispute.data = detail({
    resolution: 'awaiting_appeal',
    tally: ruled(2, 0),
    appeal_closes_at: Math.floor(Date.now() / 1000) - 5,
  });
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'The time to appeal has passed.')).toBe(true);
});

const closed = (overrides: Partial<DisputeDetailData> = {}) =>
  detail({
    closed_at: Math.floor(Date.now() / 1000) - 60,
    eligible_pool_size: 1,
    resolution: 'lapsed',
    ...overrides,
  });

test('a closed case offers nothing and speaks in the past tense', async () => {
  mockDispute.data = closed();
  const r = await renderDetail();
  expect(hasText(r, 'This case is closed')).toBe(true);
  expect(hasText(r, 'The payment stood.')).toBe(true);
  for (const absent of [
    'Respond to this dispute',
    'Ask the community',
    'No jurors called yet.',
    'Time left',
    'will ',
    'Payment stands',
  ]) {
    expect(hasText(r, absent)).toBe(false);
  }
});

test('a closed, cancelled payment says so as done', async () => {
  mockDispute.data = closed({resolution: 'upheld', tally: ruled(2, 0)});
  const r = await renderDetail();
  expect(hasText(r, 'The payment was cancelled.')).toBe(true);
  expect(hasText(r, 'may have lost some standing')).toBe(true);
  expect(hasText(r, 'will be cancelled')).toBe(false);
});

test('a closed case that went to a vote shows the count and no countdown', async () => {
  mockDispute.data = closed({
    resolution: 'escalation_rejected',
    tally: ruled(2, 0),
    escalation: escalation({uphold: 1, reject: 4, eligible: 6, your_ballot: 'reject'}),
  });
  const r = await renderDetail();
  expect(hasText(r, '1 to cancel · 4 to let it stand · 6 could vote')).toBe(true);
  expect(hasText(r, 'Appeal won')).toBe(true);
  expect(hasText(r, 'You voted to let the payment stand.')).toBe(true);
  expect(hasText(r, 'Vote closes in')).toBe(false);
});

test('a ballot already cast is shown, not offered again', async () => {
  mockDispute.data = {...voterDetail(), escalation: escalation({your_ballot: 'uphold'})};
  const r = await renderDetail();
  expect(hasText(r, 'You voted to cancel the payment.')).toBe(true);
  expect(pressableByLabel(r, 'Pick a ballot').onPress).toBeUndefined();
  expect(hasText(r, 'Pick a ballot')).toBe(false);
});

test('too few voters is said in its own words', async () => {
  mockOpenEscalationFn.mockResolvedValue(
    answered('too few members could vote', 'dispute.too_few_voters'),
  );
  mockDispute.data = detail({eligible_pool_size: 1});
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Ask the community').onPress);
  expect(hasText(r, 'Too few members can vote to change anything, so no vote was opened.')).toBe(true);
});

const ruledCard = (your_move: CaseCard['your_move']): CaseCard => ({
  case_id: TX_ID,
  kind: 'payment',
  role: 'payee',
  stage: 'ruled',
  your_move,
  move_by: your_move === null ? null : DUE,
  ends_at: DUE,
  outcome: null,
});

test('an appeal is offered only where the station asks the member for one', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: false, data: {cards: [ruledCard(null)], more: 0}};
  let r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'There is no appeal for you to make right now.')).toBe(true);
  act(() => r.unmount());

  mockCases = {isError: false, data: {cards: [ruledCard('appeal')], more: 0}};
  r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(true);
  expect(hasText(r, 'A dispute can go to the community only once.')).toBe(true);
});

test('a side asked to answer can, while a vote with no ruling behind it is open', async () => {
  mockRespondFn.mockResolvedValue({ok: true});
  mockDispute.data = detail({
    resolution: 'escalation_pending',
    escalation: escalation({reason: 'cannot_seat'}),
  });
  const r = await renderDetail();

  await type(r, 'it was on the porch');
  await press(pressableByLabel(r, 'File response').onPress);

  expect(mockRespondFn).toHaveBeenCalledWith(mockVerified.data, 'it was on the porch');
  expect(hasText(r, 'Response filed')).toBe(true);
});

test('what an unanswered ruling said outlasts a read that fails and then works', async () => {
  mockCastVerdictFn.mockResolvedValue(
    asWriteError(
      Object.assign(new StationClientError('unreachable', 'timeout'), {writeAttempted: true}),
    ),
  );
  mockDispute.data = jurorDetail();
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Let the payment stand').onPress);
  await press(pressableByLabel(r, 'Cast “Let the payment stand”').onPress);
  expect(hasText(r, 'may have gone through')).toBe(true);

  mockDispute.isError = true;
  mockDispute.error = new StationClientError('unreachable', 'timeout');
  await act(async () => r.update(element()));
  expect(hasText(r, 'may have gone through')).toBe(false);
  mockDispute.isError = false;
  await act(async () => r.update(element()));
  expect(hasText(r, 'may have gone through')).toBe(true);
});

test('a juror the jury ruled without is offered no ruling that could change nothing', async () => {
  mockDispute.data = detail({
    sender: OTHER,
    receiver: JUROR2,
    resolution: 'awaiting_appeal',
    tally: ruled(2, 0),
    panel: [{juror: SELF, seated_at: 1, verdict: 'awaiting'}],
  });
  const r = await renderDetail();
  expect(hasText(r, 'Pick a verdict')).toBe(false);
  expect(hasText(r, 'Commons go to the payee')).toBe(false);
  expect(hasText(r, 'Did not rule')).toBe(true);
});

test('a closed case that lost its appeal says the ruling stood', async () => {
  mockDispute.data = closed({
    resolution: 'escalation_rejected',
    tally: ruled(0, 2),
    escalation: escalation({uphold: 1, reject: 4, eligible: 6}),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Appeal lost — the jury’s ruling stood')).toBe(true);
});

test('a card from before the ruling offers no appeal, and the cases are read again', async () => {
  const behind = {...ruledCard(null), stage: 'jury' as const};
  mockCases = {isError: false, data: {cards: [behind], more: 0}};
  const r = await renderDetail();
  mockRefreshCases.mockClear();

  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  await act(async () => r.update(element()));

  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'There is no appeal for you')).toBe(false);
  expect(mockRefreshCases).toHaveBeenCalled();
});

test('no appeal is offered before the cases are first read', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: false};
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
});

test('a case past the replies that were read is asked for nothing', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: false, data: {cards: [], more: 3, allAskingRead: true}};
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'There is no appeal for you')).toBe(true);
});

test('a read of the cases that failed does not say there is no appeal', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: true, data: {cards: [], more: 3, allAskingRead: true}};
  const r = await renderDetail();
  expect(hasText(r, 'There is no appeal for you')).toBe(false);
  expect(hasText(r, 'Appeal to the community')).toBe(false);
});

test('only a station that lists no cases leaves the appeal to the screen', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: true, error: new StationClientError('unreachable', 'timeout')};
  let r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  act(() => r.unmount());

  mockCases = {isError: true, error: new StationClientError('method-error', 'no', -32601)};
  r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(true);
});

test('a later failed read of the cases does not bring back an appeal not asked for', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: true, data: {cards: [ruledCard(null)], more: 0}};
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
});

test('an answer asked for during a vote is for the community, not a jury', async () => {
  const voting = {
    resolution: 'escalation_pending' as const,
    escalation: escalation({reason: 'cannot_seat'}),
  };
  mockDispute.data = detail(voting);
  mockRespondFn.mockImplementation(async () => {
    mockDispute.data = detail({
      ...voting,
      responses: [{responder: SELF, statement: 'it was on the porch', responded_at: 1}],
    });
    return {ok: true};
  });
  const r = await renderDetail();
  expect(hasText(r, 'Give the community your side.')).toBe(true);

  await type(r, 'it was on the porch');
  await press(pressableByLabel(r, 'File response').onPress);
  await act(async () => r.update(element()));

  expect(hasText(r, 'on the record for the voters to read')).toBe(true);
  expect(hasText(r, 'for the jury to weigh')).toBe(false);
});

const RULED_FOR_YOU = 'The jury ruled your way, so only the other side can appeal.';

test('a case the station lists no card for is asked for nothing', async () => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)});
  mockCases = {isError: false, data: {cards: [], more: 0}};
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, 'There is no appeal for you to make right now.')).toBe(true);
});

test.each([
  ['a station that lists no cases', () => ({isError: true, error: new StationClientError('method-error', 'no', -32601)})],
  ['a card that asks nothing', () => ({isError: false, data: {cards: [ruledCard(null)], more: 0}})],
])('the side the ruling went for is told why it has no appeal: %s', async (_, cases) => {
  mockDispute.data = detail({resolution: 'awaiting_appeal', tally: ruled(0, 2)});
  mockCases = cases();
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(false);
  expect(hasText(r, RULED_FOR_YOU)).toBe(true);
});

test('the raiser of a dispute the jury rejected may appeal on an older station', async () => {
  mockDispute.data = detail({
    sender: SELF,
    receiver: OTHER,
    raiser: SELF,
    resolution: 'awaiting_appeal',
    tally: ruled(0, 2),
  });
  mockVerified = {data: verifiedRequest({sender: SELF, receiver: OTHER}), isError: false, error: null};
  mockCases = {isError: true, error: new StationClientError('method-error', 'no', -32601)};
  const r = await renderDetail();
  expect(hasText(r, 'Appeal to the community')).toBe(true);
});

test.each([
  ['a response', () => detail(), 'File response'],
  ['an appeal', () => detail({resolution: 'awaiting_appeal', tally: ruled(2, 0)}), 'Appeal to the community'],
  ['a community vote', () => detail({sender: SELF, receiver: OTHER, raiser: SELF, eligible_pool_size: 1}), 'Ask the community'],
])('%s is not offered over a record the phone could not check', async (_, dispute, label) => {
  mockDispute.data = dispute();
  mockCases = {isError: false, data: {cards: [ruledCard('appeal')], more: 0}};
  mockVerified = {isError: true, error: new RecordUnverifiedError('BadSignature')};
  const r = await renderDetail();
  expect(pressableByLabel(r, label).onPress).toBeUndefined();
  expect(hasText(r, 'This couldn’t be checked')).toBe(true);
});

test('a signed payment between other people is reported, not shown as the one disputed', async () => {
  mockDispute.data = detail();
  mockVerified = {data: verifiedRequest({sender: OTHER, receiver: JUROR2}), isError: false, error: null};
  const r = await renderDetail();
  expect(hasText(r, 'doesn’t match the signed payment')).toBe(true);
  expect(hasText(r, disputeCopy.subject)).toBe(false);
  expect(pressableByLabel(r, 'File response').onPress).toBeUndefined();
});

test('a raiser with too few jurors is still told so while the payment is unchecked', async () => {
  mockDispute.data = detail({sender: SELF, receiver: OTHER, raiser: SELF, eligible_pool_size: 1});
  mockVerified = {isError: true, error: new RecordUnverifiedError('BadSignature')};
  const r = await renderDetail();
  expect(hasText(r, disputeCopy.tooFew.heading)).toBe(true);
  expect(hasText(r, 'The jury is drawn once')).toBe(false);
  expect(pressableByLabel(r, disputeCopy.tooFew.button).onPress).toBeUndefined();
});

test('a station that cannot be reached is not blamed for the signed copy', async () => {
  mockDispute.data = detail();
  mockVerified = {isError: true, error: new StationClientError('unreachable', 'no route')};
  const r = await renderDetail();
  expect(hasText(r, 'couldn’t reach your station to check this')).toBe(true);
  expect(hasText(r, 'Ask your operator')).toBe(false);
});

test('a response being written is there when the dispute is opened again', async () => {
  const response = (r: Renderer) =>
    r.root.find(
      n => n.props.accessibilityLabel === disputeCopy.responseLabel && n.props.onChangeText !== undefined,
    );
  mockDispute.data = detail();
  const first = await renderDetail();
  await act(async () => response(first).props.onChangeText('tracking shows delivered'));
  act(() => first.unmount());

  const again = await renderDetail();
  expect(response(again).props.value).toBe('tracking shows delivered');
});
