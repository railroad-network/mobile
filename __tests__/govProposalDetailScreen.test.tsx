/**
 * @format
 *
 * Governance proposal detail (T1.9.8). The assertions here pin the phase→action
 * matrix — the whole point of the screen — so it can never offer the wrong action
 * for a proposal's state: co-sign only while deliberating-and-unpublished, vote
 * only while voting-and-published, read-only once concluded. It also checks that
 * a cast ballot is a deliberate two-tap action and that the station's rejection
 * of a duplicate is surfaced as plain language.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ThemeProvider} from '../src/theme';
import {GovProposalDetail} from '../src/screens/main/GovProposalDetail';
import type {StationProposalDetail} from '../src/network/StationClient';
import {RecordUnverifiedError, type VerifiedGovProposal} from '../src/wallet/verifiedRecord';
import {asWriteError} from '../src/ledger/useLedger';
import {deadlineLabel} from '../src/ledger/format';
import {StationClientError} from '../src/network/StationClient';

const answered = (message: string, reason?: string) =>
  asWriteError(
    Object.assign(new StationClientError('method-error', message, -32602), {writeAttempted: true, reason}),
  );

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

const mockProposal: {
  data?: StationProposalDetail;
  isLoading: boolean;
  isError: boolean;
  refetch: jest.Mock;
} = {isLoading: false, isError: false, refetch: jest.fn()};

const mockCosignFn = jest.fn();
const mockCastVoteFn = jest.fn();
let mockVerified: {data?: VerifiedGovProposal; isError: boolean; error: unknown} = {
  isError: false,
  error: null,
};

// Member context feeding ADR-0015 vote eligibility. Default: an established
// member not in grace, so the phase→action tests below see the ballot as before.
const mockIdentity: {data?: any} = {};
const mockReputation: {data?: any} = {};
const mockCharter: {data?: any} = {};

jest.mock('../src/ledger', () => ({
  ...jest.requireActual('../src/ledger'),
  useProposal: () => mockProposal,
  useCharter: () => mockCharter,
  useCosignProposal: () => mockCosignFn,
  useCastVote: () => mockCastVoteFn,
  useIdentity: () => mockIdentity,
  useReputation: () => mockReputation,
  useVerifiedGovProposal: () => mockVerified,
  // No comparison could be made; `amendment.test.tsx` covers the ones that can.
  useAmendment: () => ({data: undefined, errorUpdateCount: 1}),
}));

const metrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 47, left: 0, right: 0, bottom: 34},
};

type Renderer = ReactTestRenderer.ReactTestRenderer;
type Instance = ReactTestRenderer.ReactTestInstance;

function detail(overrides: Partial<StationProposalDetail> = {}): StationProposalDetail {
  return {
    proposal_id: 'aa'.repeat(32),
    author: 'rrn1qauthorabcdefghijklmnop',
    title: 'Adopt a quiet-hours norm',
    kind: 'statute',
    created_at: Math.floor(Date.now() / 1000) - 3600,
    voting_ends_at: Math.floor(Date.now() / 1000) + 3600,
    implementation_at: Math.floor(Date.now() / 1000) + 90000,
    phase: 'voting',
    published: true,
    cosigner_count: 3,
    tally: {
      yes: 2,
      no: 1,
      abstain: 0,
      eligible_voters: 5,
      quorum_met: false,
      approval_met: true,
    },
    enacted: false,
    body: 'The full text of the proposal.',
    cosigners: ['rrn1a', 'rrn1b', 'rrn1c'],
    ...overrides,
  };
}

function verifiedGov(overrides: Partial<VerifiedGovProposal> = {}): VerifiedGovProposal {
  return {
    id: 'aa'.repeat(32),
    author: 'rrn1qauthorabcdefghijklmnop',
    title: 'Adopt a quiet-hours norm',
    body: 'The full text of the proposal.',
    kind: 'statute',
    createdAt: Math.floor(Date.now() / 1000) - 3600,
    ...overrides,
  } as VerifiedGovProposal;
}

let current: Renderer | undefined;

function element(): React.ReactElement {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GovProposalDetail
          navigation={{goBack: jest.fn()} as any}
          route={{params: {proposalId: 'aa'.repeat(32)}} as any}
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

/** Re-render with the current `mockProposal.data`, standing in for a poll tick. */
async function poll(r: Renderer): Promise<void> {
  await act(async () => {
    r.update(element());
  });
}

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const hasText = (r: Renderer, text: string): boolean =>
  r.root.findAll(n => (n.type as unknown as string) === 'Text' && textOf(n).includes(text))
    .length > 0;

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

afterEach(() => {
  // Unmount so the Countdown's interval is cleared (no leaked timers).
  act(() => current?.unmount());
  current = undefined;
});

beforeEach(() => {
  mockProposal.data = detail();
  mockProposal.isLoading = false;
  mockProposal.isError = false;
  mockProposal.refetch = jest.fn();
  mockCosignFn.mockReset();
  mockCastVoteFn.mockReset();
  // Default member: established, community out of grace → eligible to vote.
  mockCharter.data = {cosign_threshold: 3, founders: []};
  mockIdentity.data = {
    address: 'rrn1self',
    bootstrap: {inGrace: false, established: 5, threshold: 3},
  };
  mockReputation.data = {band: 'Member'};
  mockVerified = {data: verifiedGov(), isError: false, error: null};
});

test('a deliberating, unpublished proposal offers co-sign — not voting', async () => {
  mockProposal.data = detail({phase: 'deliberation', published: false, cosigner_count: 1});
  const r = await renderDetail();
  expect(hasText(r, 'Co-sign this proposal')).toBe(true);
  expect(hasText(r, 'Cast your vote')).toBe(false);
  // The co-signer progress is shown against the charter threshold.
  expect(hasText(r, '1 of 3')).toBe(true);
});

test('a published, voting proposal offers the three choices — not co-sign', async () => {
  const r = await renderDetail();
  expect(hasText(r, 'Cast your vote')).toBe(true);
  expect(hasText(r, 'Co-sign this proposal')).toBe(false);
  expect(hasText(r, 'Yes')).toBe(true);
  expect(hasText(r, 'Abstain')).toBe(true);
});

test('a concluded proposal is read-only and shows the outcome', async () => {
  mockProposal.data = detail({
    phase: 'concluded',
    tally: {
      yes: 4,
      no: 1,
      abstain: 0,
      eligible_voters: 5,
      quorum_met: true,
      approval_met: true,
      outcome: 'passed',
    },
  });
  const r = await renderDetail();
  expect(hasText(r, 'Passed')).toBe(true);
  expect(hasText(r, 'Cast your vote')).toBe(false);
  expect(hasText(r, 'Co-sign this proposal')).toBe(false);
});

test('casting a vote takes two taps and records success', async () => {
  mockCastVoteFn.mockResolvedValue({ok: true});
  const r = await renderDetail();

  // The cast button is disabled until a choice is picked.
  expect(pressableByLabel(r, 'Pick a choice').onPress).toBeUndefined();

  await press(pressableByLabel(r, 'Yes').onPress);
  await press(pressableByLabel(r, 'Cast “Yes”').onPress);

  expect(mockCastVoteFn).toHaveBeenCalledWith(mockVerified.data, 'yes');
  expect(hasText(r, 'Vote cast')).toBe(true);
});

test('a duplicate vote is surfaced in plain language', async () => {
  mockCastVoteFn.mockResolvedValue(
    answered('rrn1me has already voted on proposal ab', 'governance.vote.already_voted'),
  );
  const r = await renderDetail();
  await press(pressableByLabel(r, 'No').onPress);
  await press(pressableByLabel(r, 'Cast “No”').onPress);
  expect(hasText(r, 'You’ve already voted on this')).toBe(true);
});

test('co-signing calls the hook and confirms', async () => {
  mockProposal.data = detail({phase: 'deliberation', published: false});
  mockCosignFn.mockResolvedValue({ok: true, cosignerCount: 2});
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Co-sign this proposal').onPress);
  expect(mockCosignFn).toHaveBeenCalledWith(mockVerified.data);
  expect(hasText(r, 'Co-signed')).toBe(true);
});

test('after co-signing, a poll into voting reveals the ballot without leaving', async () => {
  mockProposal.data = detail({phase: 'deliberation', published: false, cosigner_count: 0});
  mockCosignFn.mockResolvedValue({ok: true, cosignerCount: 1});
  const r = await renderDetail();

  await press(pressableByLabel(r, 'Co-sign this proposal').onPress);
  // Immediately after, the confirmation shows and no ballot yet.
  expect(hasText(r, 'Co-signed')).toBe(true);
  expect(hasText(r, 'Cast your vote')).toBe(false);

  // The co-sign opened voting; the next poll observes it.
  mockProposal.data = detail({phase: 'voting', published: true, cosigner_count: 1});
  await poll(r);

  // The confirmation yields to the ballot in place — no back-and-forth.
  expect(hasText(r, 'Cast your vote')).toBe(true);
  expect(hasText(r, 'Co-signed')).toBe(false);
});

test('a cast ballot stays confirmed even as the tally keeps polling', async () => {
  mockCastVoteFn.mockResolvedValue({ok: true});
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Yes').onPress);
  await press(pressableByLabel(r, 'Cast “Yes”').onPress);
  expect(hasText(r, 'Vote cast')).toBe(true);

  // A later poll brings a moved tally but must not re-offer the ballot.
  mockProposal.data = detail({
    tally: {yes: 3, no: 1, abstain: 0, eligible_voters: 5, quorum_met: true, approval_met: true},
  });
  await poll(r);
  expect(hasText(r, 'Vote cast')).toBe(true);
  expect(hasText(r, 'Cast your vote')).toBe(false);
});

test('a New non-founder in grace is not offered a ballot, but told why (ADR-0015)', async () => {
  // Under grace the electorate is the founders; this member is neither a founder
  // nor established, so the ballot must not appear.
  mockIdentity.data = {
    address: 'rrn1self',
    bootstrap: {inGrace: true, established: 0, threshold: 3},
  };
  mockReputation.data = {band: 'New'};
  mockCharter.data = {cosign_threshold: 3, founders: ['rrn1founderA', 'rrn1founderB']};

  const r = await renderDetail();
  expect(hasText(r, 'Cast your vote')).toBe(false);
  expect(hasText(r, 'Founders decide for now')).toBe(true);
});

test('a founder in grace is offered the ballot even while still New', async () => {
  // Grace lets a founder stand in for the empty established electorate.
  mockIdentity.data = {
    address: 'rrn1self',
    bootstrap: {inGrace: true, established: 0, threshold: 3},
  };
  mockReputation.data = {band: 'New'};
  mockCharter.data = {cosign_threshold: 3, founders: ['rrn1self', 'rrn1founderB']};

  const r = await renderDetail();
  expect(hasText(r, 'Cast your vote')).toBe(true);
});

test('a New member is not offered a co-sign under grace either', async () => {
  mockProposal.data = detail({phase: 'deliberation', published: false, cosigner_count: 1});
  mockIdentity.data = {
    address: 'rrn1self',
    bootstrap: {inGrace: true, established: 0, threshold: 3},
  };
  mockReputation.data = {band: 'New'};
  mockCharter.data = {cosign_threshold: 3, founders: ['rrn1founderA']};

  const r = await renderDetail();
  expect(hasText(r, 'Co-sign this proposal')).toBe(false);
  expect(hasText(r, 'Founders decide for now')).toBe(true);
});

test('vote and co-sign render from the verified proposal and refuse without it', async () => {
  mockProposal.data = detail({title: 'Station title', body: 'Station body', kind: 'statute'});
  mockVerified.data = verifiedGov({
    title: 'Signed title',
    body: 'Signed body',
    kind: 'administrative_rule',
    scope: 'tool library',
  });
  mockCastVoteFn.mockResolvedValue({ok: true});
  let r = await renderDetail();
  expect(hasText(r, 'Signed title')).toBe(true);
  expect(hasText(r, 'Signed body')).toBe(true);
  expect(hasText(r, 'scope: tool library')).toBe(true);
  expect(hasText(r, 'Admin rule')).toBe(true);
  expect(hasText(r, 'Station title')).toBe(false);
  expect(hasText(r, 'Station body')).toBe(false);
  await press(pressableByLabel(r, 'Yes').onPress);
  await press(pressableByLabel(r, 'Cast “Yes”').onPress);
  expect(mockCastVoteFn).toHaveBeenCalledWith(mockVerified.data, 'yes');
  act(() => r.unmount());

  for (const error of [
    new Error('method not found: signed_record'),
    new RecordUnverifiedError('SignerNotAuthor'),
  ]) {
    mockVerified = {data: undefined, isError: true, error};
    for (const data of [
      detail({phase: 'voting', published: true}),
      detail({phase: 'deliberation', published: false, cosigner_count: 1}),
    ]) {
      mockProposal.data = data;
      r = await renderDetail();
      expect(hasText(r, 'This couldn’t be checked')).toBe(true);
      expect(hasText(r, 'Station title')).toBe(false);
      expect(hasText(r, 'Cast your vote')).toBe(false);
      expect(hasText(r, 'Co-sign this proposal')).toBe(false);
      act(() => r.unmount());
    }
  }
  expect(mockCastVoteFn).toHaveBeenCalledTimes(1);
  expect(mockCosignFn).not.toHaveBeenCalled();
});

test('a charter amendment says it changes the charter', async () => {
  mockVerified.data = verifiedGov({kind: 'charter_amendment'});
  const r = await renderDetail();
  expect(hasText(r, 'This changes the charter')).toBe(true);
});

test('while the proposal is being checked, co-sign is disabled', async () => {
  mockVerified = {data: undefined, isError: false, error: null};
  mockProposal.data = detail({phase: 'deliberation', published: false, cosigner_count: 1});
  const r = await renderDetail();
  expect(hasText(r, 'Checking the signed proposal')).toBe(true);
  expect(pressableByLabel(r, 'Co-sign this proposal').onPress).toBeUndefined();
});

const concluded = (outcome: 'passed' | 'failed') => ({
  yes: 0,
  no: 0,
  abstain: 0,
  eligible_voters: 5,
  quorum_met: false,
  approval_met: false,
  outcome,
});
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

test('one that never got its co-signers says it never went to a vote', async () => {
  mockProposal.data = detail({
    phase: 'concluded',
    published: false,
    cosigner_count: 1,
    tally: concluded('failed'),
  });
  const r = await renderDetail();
  expect(hasText(r, 'It never went to a vote.')).toBe(true);
  expect(hasText(r, 'Did not pass')).toBe(false);
  expect(hasText(r, 'Quorum')).toBe(false);
});

test('a measure that has ended does not say it takes effect in the past', async () => {
  mockProposal.data = detail({
    phase: 'concluded',
    kind: 'emergency',
    implementation_at: now() - 3 * DAY,
    tally: concluded('passed'),
  });
  mockVerified = {
    data: verifiedGov({kind: 'emergency', emergencyExpiresAt: now() - DAY}),
    isError: false,
    error: null,
  };
  const r = await renderDetail();
  expect(hasText(r, 'Passed. This measure has ended.')).toBe(true);
  expect(hasText(r, 'Takes effect')).toBe(false);
});

test('a passed rule the station has not put in force yet is not dated in the past', async () => {
  mockProposal.data = detail({
    phase: 'concluded',
    implementation_at: now() - DAY,
    tally: concluded('passed'),
  });
  const r = await renderDetail();
  expect(hasText(r, 'Passed. It isn’t in force yet.')).toBe(true);
  expect(hasText(r, 'Takes effect')).toBe(false);
});

test('with three voters a proposal needs two co-signers', async () => {
  mockProposal.data = detail({
    phase: 'deliberation',
    published: false,
    cosigner_count: 1,
    tally: {...detail().tally, eligible_voters: 3},
  });
  mockCosignFn.mockResolvedValue({ok: true});
  const r = await renderDetail();
  expect(hasText(r, '1 of 2')).toBe(true);
  await press(pressableByLabel(r, 'Co-sign this proposal').onPress);
  expect(hasText(r, 'Once 2 members co-sign')).toBe(true);
});

test.each([
  ['gathering co-signers', {phase: 'deliberation', published: false}],
  ['being voted on', {phase: 'voting', published: true}],
] as const)('a charter amendment %s cannot be signed here', async (_name, where) => {
  mockProposal.data = detail({...where, kind: 'charter_amendment'});
  mockVerified = {data: verifiedGov({kind: 'charter_amendment'}), isError: false, error: null};
  const r = await renderDetail();
  expect(
    hasText(r, 'This app couldn’t work out what this changes, so you can’t sign it here.'),
  ).toBe(true);
  expect(hasText(r, 'Co-sign this proposal')).toBe(false);
  expect(hasText(r, 'Cast your vote')).toBe(false);
});

test('the signed record says it is an amendment, whatever the station calls it', async () => {
  mockProposal.data = detail({kind: 'statute'});
  mockVerified = {data: verifiedGov({kind: 'charter_amendment'}), isError: false, error: null};
  const r = await renderDetail();
  expect(hasText(r, 'Cast your vote')).toBe(false);
});

const SELF = 'rrn1self';

test('an author is not asked to co-sign their own proposal', async () => {
  mockProposal.data = detail({phase: 'deliberation', published: false, author: SELF});
  mockVerified = {data: verifiedGov({author: SELF}), isError: false, error: null};
  const r = await renderDetail();
  expect(hasText(r, 'Others must co-sign it.')).toBe(true);
  expect(hasText(r, 'Co-sign this proposal')).toBe(false);
});

test('an author still votes on their own proposal', async () => {
  mockProposal.data = detail({author: SELF});
  mockVerified = {data: verifiedGov({author: SELF}), isError: false, error: null};
  const r = await renderDetail();
  expect(hasText(r, 'Cast your vote')).toBe(true);
});

test('with two voters one member co-signs', async () => {
  mockProposal.data = detail({
    phase: 'deliberation',
    published: false,
    cosigner_count: 0,
    tally: {...detail().tally, eligible_voters: 2},
  });
  mockCosignFn.mockResolvedValue({ok: true});
  const r = await renderDetail();
  await press(pressableByLabel(r, 'Co-sign this proposal').onPress);
  expect(hasText(r, 'Once 1 member co-signs, voting opens.')).toBe(true);
});

test('a measure says when it ends, from the signed record', async () => {
  const ends = now() + 3 * DAY;
  mockProposal.data = detail({kind: 'emergency'});
  mockVerified = {
    data: verifiedGov({kind: 'emergency', emergencyExpiresAt: ends}),
    isError: false,
    error: null,
  };
  const r = await renderDetail();
  expect(hasText(r, `If it passes, it lasts until ${deadlineLabel(ends)}.`)).toBe(true);
});
