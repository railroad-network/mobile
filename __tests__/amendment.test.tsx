/**
 * @format
 *
 * `cross_platform_governance_records.json` is the station's: amendments with what
 * `charter_amendment_open` makes of each. The binding is stood in for by those
 * answers; what is tested is what the member is shown, and when they may sign.
 */
import React from 'react';
import {StyleSheet} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {AmendmentOpenError, registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {bytesToHex, hexToBytes} from '../src/crypto/hex';
import {StationClientError} from '../src/network/StationClient';
import {useCharter} from '../src/ledger';
import {GovProposalDetail} from '../src/screens/main/GovProposalDetail';
import {ThemeProvider} from '../src/theme';
import fixture from './fixtures/cross_platform_governance_records.json';

/** The hash a proposal's new charter names as the one it replaces. */
const previousHash = (proposalHex: string) =>
  proposalHex.split('6d70726576696f75735f686173685820')[1]?.slice(0, 64) ?? '00'.repeat(32);

const numbers = (value: any): any => {
  const [tag, inner] = Object.entries(value)[0] as [string, any];
  return {tag, value: tag === 'Count' ? Number(inner) : inner};
};
const effects = (effect: any): any => {
  if (typeof effect === 'string') {
    return {tag: effect};
  }
  const [tag, inner] = Object.entries(effect)[0] as [string, any];
  return tag === 'InForce'
    ? {tag, from: Number(inner.from), to: Number(inner.to)}
    : {tag, inForce: Number(inner.in_force)};
};
const answerOf = (opened: any) => ({
  canTakeEffect: opened.can_take_effect,
  changes: opened.changes.map((c: any) => ({
    field: c.field,
    from: numbers(c.from),
    to: numbers(c.to),
    effect: effects(c.effect),
  })),
});

const ID = 'aa'.repeat(32);
const EARLIER = 'bb'.repeat(32);
const NOW = Math.floor(Date.now() / 1000);

/** What the station holds for the case under test. */
const mockCase = {
  proposalHex: '',
  replacedHex: '',
  /** The charter in force, as the station names it. */
  inForce: '',
  /** Where the replaced charter can be had from. */
  from: 'founding' as 'founding' | 'amendment' | 'nowhere',
  phase: 'voting' as 'voting' | 'deliberation',
  /** Changes to answer with in place of the fixture's. */
  changes: undefined as unknown[] | undefined,
  /** Reads that fail before the station is reached again. */
  failures: 0,
  charterUnreadable: false,
  /** The title the author signed. */
  title: 'Fix a spelling mistake',
  /** The station does not answer for the proposal itself. */
  detailUnreadable: false,
};

const mockStation = {
  stationAddress: 'rrn1station',
  stationKey: {toBytes: () => new Uint8Array(32)},
  async whoami() {
    return {
      community: 'commons',
      bootstrap_in_grace: false,
      established_members: 5,
      grace_threshold: 3,
    };
  },
  async governanceCharter() {
    if (mockCase.charterUnreadable) {
      throw new StationClientError('unreachable', 'no route');
    }
    return {published: true, charter_hash: mockCase.inForce, founders: [], cosign_threshold: 3};
  },
  async reputation() {
    return {band: 'Member'};
  },
  async pendingCharter() {
    // Only the comparison reads this here.
    if (mockCase.failures > 0) {
      mockCase.failures--;
      throw new StationClientError('unreachable', 'no route');
    }
    return {
      exists: true,
      published: true,
      body_hex: mockCase.from === 'founding' ? mockCase.replacedHex : 'ff',
      founders: [],
      signed_founders: [],
    };
  },
  async governanceProposals() {
    return {
      proposals:
        mockCase.from === 'amendment'
          ? [{proposal_id: EARLIER, new_charter_hash: previousHash(mockCase.proposalHex)}]
          : [],
    };
  },
  async governanceProposal() {
    if (mockCase.detailUnreadable) {
      throw new StationClientError('unreachable', 'no route');
    }
    return {
      proposal_id: ID,
      author: 'rrn1qauthorabcdefghijklmnop',
      title: 'the station’s title',
      kind: 'charter_amendment',
      created_at: NOW - 3600,
      voting_ends_at: NOW + 3600,
      implementation_at: NOW + 90000,
      phase: mockCase.phase,
      published: mockCase.phase === 'voting',
      cosigner_count: mockCase.phase === 'voting' ? 3 : 1,
      tally: {yes: 0, no: 0, abstain: 0, eligible_voters: 5, quorum_met: false, approval_met: false},
      enacted: false,
      body: '',
      cosigners: [],
    };
  },
  async signedRecord(id: string) {
    return {kind: 'rrn.gov.proposal', body_hex: id, signer_hex: '', signature_hex: '', seq: 1};
  },
};

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockStation,
  useActiveStation: () => ({station: {}}),
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

type Instance = ReactTestRenderer.ReactTestInstance;
let renderer: ReactTestRenderer.ReactTestRenderer;
let queries: QueryClient;

beforeAll(() =>
  registerRrnCryptoFfi({
    // The id stands for the body in this stand-in station.
    signedRecordOpen: (
      _kind: string,
      _body: Uint8Array,
      _signer: Uint8Array,
      _signature: Uint8Array,
      expected: Uint8Array,
    ) => {
      const own = bytesToHex(expected) === ID;
      return {
        tag: 'GovernanceProposal',
        inner: {
          id: bytesToHex(expected),
          author: 'rrn1qauthorabcdefghijklmnop',
          title: mockCase.title,
          body: 'Only the spelling.',
          kind: 'charter_amendment',
          createdAt: NOW - 3600,
          amendsCharterHash: previousHash(mockCase.proposalHex),
          newCharterBody: own ? undefined : hexToBytes(mockCase.replacedHex),
        },
      };
    },
    Hash: {
      of: (data: Uint8Array) => ({
        toHex: () =>
          bytesToHex(data) === mockCase.replacedHex ? previousHash(mockCase.proposalHex) : 'other',
      }),
    },
    charterAmendmentOpen: (proposal: Uint8Array, replaced: Uint8Array) => {
      const found = fixture.amendments.find(
        a =>
          a.proposal_body_hex === mockCase.proposalHex &&
          a.replaced_charter_body_hex === bytesToHex(replaced),
      );
      // The stand-in station serves the record's own bytes under the proposal's id.
      if (bytesToHex(proposal) !== ID || found === undefined) {
        throw new AmendmentOpenError('WrongCharter');
      }
      if (found.opened === null) {
        throw new AmendmentOpenError(found.error as never);
      }
      return mockCase.changes === undefined
        ? answerOf(found.opened)
        : {canTakeEffect: true, changes: mockCase.changes};
    },
  } as unknown as RrnCryptoFfi),
);

function use(name: string, over: Partial<typeof mockCase> = {}): void {
  const found = fixture.amendments.find(a => a.name === name)!;
  Object.assign(mockCase, {
    proposalHex: found.proposal_body_hex,
    replacedHex: found.replaced_charter_body_hex,
    inForce: previousHash(found.proposal_body_hex),
    from: 'founding',
    phase: 'voting',
    changes: undefined,
    failures: 0,
    charterUnreadable: false,
    title: 'Fix a spelling mistake',
    detailUnreadable: false,
    ...over,
  });
}

async function render(pause?: (ms: number) => Promise<void>): Promise<void> {
  queries = new QueryClient({defaultOptions: {queries: {retry: false}}});
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <QueryClientProvider client={queries}>
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, left: 0, right: 0, bottom: 34},
          }}>
          <ThemeProvider>
            <GovProposalDetail
              navigation={{goBack: jest.fn()} as any}
              route={{params: {proposalId: ID}} as any}
            />
          </ThemeProvider>
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 6; i++) {
    if (pause !== undefined) {
      await pause(0);
    } else {
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    }
  }
}

/** Lets the screen's own retries run. */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

afterEach(async () => {
  jest.useRealTimers();
  await act(async () => renderer.unmount());
  queries.clear();
});

function textOf(node: Instance): string {
  return node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
}
const texts = () =>
  renderer.root.findAll(n => (n.type as unknown as string) === 'Text').map(textOf);
/** Without the isolates the member-text guard puts around a member's words. */
const plain = () => texts().map(t => t.replace(/[⁨⁩]/g, ''));
const shows = (text: string) => plain().some(t => t.includes(text));
const maySign = () => shows('Cast your vote') || shows('Co-sign this proposal');

/** The clause the app sets apart under its label `label`. */
const under = (label: string) =>
  plain().filter((_, i, all) => all[i - 1] === label);

const CANNOT_SHOW = 'This app couldn’t work out what this changes, so you can’t sign it here.';

test('the changes are listed in plain words, above the author’s', async () => {
  use('quorum-and-approval-cut');
  await render();

  expect(shows('This changes the charter')).toBe(true);
  expect(shows('Voters who must take part for a rule to pass: 30% → 1%')).toBe(true);
  expect(shows('Yes votes needed to change the charter: 75% → 50%')).toBe(true);
  expect(shows('Founding principles')).toBe(true);
  expect(under('Removed:')).toContain('Mutual aid');
  const order = plain();
  expect(order.indexOf('This changes the charter')).toBeLessThan(
    order.indexOf('Fix a spelling mistake'),
  );
  expect(maySign()).toBe(true);
});

test('the first words on an amendment are the app’s, then the change itself', async () => {
  use('quorum-and-approval-cut');
  await render();

  const said = plain().filter(text => text !== '‹ Back');
  expect(said.slice(0, 2)).toEqual([
    'This changes the charter',
    'Voters who must take part for a rule to pass: 30% → 1%',
  ]);
});

test('co-signing comes back too', async () => {
  use('quorum-and-approval-cut', {phase: 'deliberation'});
  await render();
  expect(shows('Co-sign this proposal')).toBe(true);
});

test.each([
  ['principles-reordered', 'Founding principles: the same entries, in another order.'],
  ['a-letter-that-looks-the-same', 'Mutual ⟨U+0430⟩id'],
  ['a-zero-width-space', 'Anyone may⟨U+200B⟩ leave'],
  [
    'emergency-bars-below-the-floor',
    'Yes votes an emergency measure needs: written 67% → 1%. No effect: it stays 67%.',
  ],
  [
    'emergency-bars-below-the-floor',
    'Voters who must sign to declare an emergency: written 67% → 1%. Fixed when the charter was founded, so this has no effect.',
  ],
])('%s says %s', async (name, line) => {
  use(name);
  await render();
  expect(shows(line)).toBe(true);
});

test.each(['founders-changed', 'a-proposal-with-no-title', 'a-value-no-charter-may-hold'])(
  '%s can never take effect, and is not signed',
  async name => {
    use(name);
    await render();

    expect(shows('This can never take effect.')).toBe(true);
    expect(maySign()).toBe(false);
  },
);

test.each(['nothing-to-list', 'replaced-charter-with-an-unknown-field'])(
  '%s cannot be listed, and is not signed',
  async name => {
    use(name);
    await render();

    expect(shows(CANNOT_SHOW)).toBe(true);
    expect(maySign()).toBe(false);
  },
);

test('with no copy of the replaced charter nothing is signed', async () => {
  use('quorum-and-approval-cut', {from: 'nowhere'});
  await render();

  expect(shows(CANNOT_SHOW)).toBe(true);
  expect(maySign()).toBe(false);
});

test('a later charter comes from the amendment that put it in force', async () => {
  use('quorum-and-approval-cut', {from: 'amendment'});
  await render();

  expect(shows('Voters who must take part for a rule to pass: 30% → 1%')).toBe(true);
  expect(maySign()).toBe(true);
});

test('one that replaces a charter no longer in force is not signed', async () => {
  use('quorum-and-approval-cut', {inForce: 'cd'.repeat(32)});
  await render();

  expect(shows('The charter has changed since this was written')).toBe(true);
  expect(shows('Voters who must take part for a rule to pass: 30% → 1%')).toBe(true);
  expect(maySign()).toBe(false);
});

const clauses = (from: string[], to: string[], field = 'rights_floor') => [
  {
    field,
    from: {tag: 'Entries', value: from},
    to: {tag: 'Entries', value: to},
    effect: {tag: 'AsWritten'},
  },
];
const number = (field: string, from: number, to: number) => [
  {field, from: {tag: 'Count', value: from}, to: {tag: 'Count', value: to}, effect: {tag: 'AsWritten'}},
];

test.each([
  ['an indent', 'Expelled if:\n- voted\n- a court orders it', 'Expelled if:\n- voted\n  - a court orders it'],
  ['a line break', 'Anyone may leave and return', 'Anyone may leave\nand return'],
])('a clause that differs only by %s reads differently', async (_what, from, to) => {
  use('quorum-and-approval-cut', {changes: clauses([from], [to])});
  await render();

  expect(under('Removed:')).toEqual([from]);
  expect(under('Added:')).toEqual([to]);
});

test('a new order is said even when an entry changed too', async () => {
  use('quorum-and-approval-cut', {changes: clauses(['A', 'B', 'C'], ['C', 'B', 'A2'])});
  await render();

  expect(under('Removed:')).toEqual(['A']);
  expect(under('Added:')).toEqual(['A2']);
  expect(shows('The entries that stay are also in another order.')).toBe(true);
});

test.each([
  [['X', 'X'], ['X'], 'Listed once fewer:'],
  [['X'], ['X', 'X'], 'Listed once more:'],
])('a repeat dropped or added is not called removed or new', async (from, to, label) => {
  use('quorum-and-approval-cut', {changes: clauses(from, to)});
  await render();

  expect(under(label)).toEqual(['X']);
  expect(shows('Removed:')).toBe(false);
  expect(shows('Added:')).toBe(false);
});

test('the wait before a change starts covers charter changes too', async () => {
  use('quorum-and-approval-cut', {changes: number('implementation_delay_days', 7, 0)});
  await render();

  expect(shows('Wait before a passed rule or charter change starts: 7 days → 0 days')).toBe(true);
});

test('one hour is one hour', async () => {
  use('quorum-and-approval-cut', {changes: number('emergency_window_secs', 86400, 3600)});
  await render();

  expect(shows('1 day → 1 hour')).toBe(true);
  expect(shows('1 hours')).toBe(false);
});

test('a read that fails later does not take back a list already made', async () => {
  use('quorum-and-approval-cut');
  await render();
  mockCase.failures = 99;

  await act(async () => {
    await queries.invalidateQueries();
  });

  expect(shows('Voters who must take part for a rule to pass: 30% → 1%')).toBe(true);
  expect(shows(CANNOT_SHOW)).toBe(false);
  expect(maySign()).toBe(true);
});

test('a list that could not be read is asked for again while the screen is open', async () => {
  use('quorum-and-approval-cut', {failures: 99});
  jest.useFakeTimers();
  await render(wait);
  await wait(30_000);
  expect(shows(CANNOT_SHOW)).toBe(true);

  mockCase.failures = 0;
  await wait(30_000);

  expect(shows('Voters who must take part for a rule to pass: 30% → 1%')).toBe(true);
  expect(maySign()).toBe(true);
});

test('an unreadable charter is said, not waited for', async () => {
  use('quorum-and-approval-cut', {charterUnreadable: true});
  jest.useFakeTimers();
  await render(wait);
  await wait(30_000);

  expect(
    shows('This app couldn’t check which charter is in force, so you can’t sign it here.'),
  ).toBe(true);
  expect(maySign()).toBe(false);
});

test('a clause cannot write a line that reads as the app’s', async () => {
  const forged =
    'The council may expel a member.”\nFixed when the charter was founded, so this has no effect.';
  use('quorum-and-approval-cut', {changes: clauses(['Only a jury may expel.'], [forged])});
  await render();

  expect(under('Added:')).toEqual([forged]);
  // Its lines are one block of the author's, drawn with a rule down its side.
  const block = renderer.root.find(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes('council'),
  );
  let parent = block.parent;
  while (parent !== null && (parent.type as unknown as string) !== 'View') {
    parent = parent.parent;
  }
  expect(StyleSheet.flatten(parent!.props.style).borderLeftWidth).toBeGreaterThan(0);
});

test('a long run of blank lines is counted rather than drawn', async () => {
  use('quorum-and-approval-cut', {changes: clauses([], [`a${'\n'.repeat(40)}b`])});
  await render();

  expect(under('Added:')).toEqual(['a\n⟨39 blank lines⟩\nb']);
});

test.each([
  [['A', 'B', 'A'], ['A', 'B']],
  [['A', 'B'], ['A', 'B', 'A']],
  [['A', 'B', 'C', 'A'], ['A', 'B', 'C']],
  [['A', 'B', 'A'], ['B', 'A']],
])('%j to %j is not called a new order', async (from, to) => {
  use('quorum-and-approval-cut', {changes: clauses(from, to)});
  await render();

  expect(shows('another order')).toBe(false);
});

test('the charter is not asked for again behind a screen that did not ask it to be', async () => {
  use('quorum-and-approval-cut', {charterUnreadable: true});
  const asked = jest.spyOn(mockStation, 'governanceCharter');
  jest.useFakeTimers();
  queries = new QueryClient({defaultOptions: {queries: {retry: false}}});
  function Hub() {
    useCharter();
    return null;
  }
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <QueryClientProvider client={queries}>
        <Hub />
      </QueryClientProvider>,
    );
  });
  await wait(60_000);

  expect(asked).toHaveBeenCalledTimes(1);
  asked.mockRestore();
});

test('every change is stated before any clause, however long a clause is', async () => {
  const padded = `a${'\n\n\n.'.repeat(200)}`;
  use('quorum-and-approval-cut', {
    changes: [
      ...clauses(['Anyone may leave'], [padded]),
      ...number('statute_quorum_pct', 30, 1),
    ],
  });
  await render();

  const order = plain();
  const firstClause = order.indexOf(padded);
  expect(firstClause).toBeGreaterThan(0);
  expect(order.indexOf('Voters who must take part for a rule to pass: 30% → 1%')).toBeLessThan(
    firstClause,
  );
  expect(order.indexOf('Rights every member has: 1 removed, 1 added.')).toBeLessThan(firstClause);
  expect(order.indexOf('Rights every member has: 1 removed, 1 added.')).toBeGreaterThan(-1);
});

test('a screen reader hears whose text a clause is, and nothing of the app’s after it', async () => {
  use('quorum-and-approval-cut', {changes: clauses([], ['Nothing changes.'])});
  await render();

  const block = renderer.root.find(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes('Nothing changes.'),
  );
  // No closing words: a clause could write them and go on as the app.
  expect(block.props.accessibilityLabel.replace(/[⁨⁩]/g, '')).toBe(
    'The author’s text: Nothing changes.',
  );
});

test('the author’s description is marked as theirs too', async () => {
  use('quorum-and-approval-cut');
  await render();

  const order = plain();
  expect(order[order.indexOf('Only the spelling.') - 1]).toBe('In the author’s words:');
});

const inert = (field: string, from: number, to: number) => [
  {
    field,
    from: {tag: 'Count', value: from},
    to: {tag: 'Count', value: to},
    effect: {tag: 'NoEffect', inForce: 67},
  },
];
const at = (start: string) => plain().findIndex(text => text.startsWith(start));

test('what members lose or stop being needed for is named first', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      ...number('deliberation_window_days', 7, 8),
      ...number('charter_quorum_pct', 50, 1),
      ...clauses(['Anyone may leave'], []),
    ],
  });
  await render();

  expect(at('Rights every member has:')).toBeLessThan(
    at('Voters who must take part to change the charter:'),
  );
  expect(at('Voters who must take part to change the charter:')).toBeLessThan(
    at('How long a rule is open:'),
  );
});

test('a change with no effect cannot stand in front of one that has it', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      ...inert('emergency_threshold_pct', 67, 1),
      ...inert('emergency_quorum_pct', 67, 1),
      ...number('deliberation_window_days', 7, 1),
    ],
  });
  await render();

  expect(at('How long a rule is open:')).toBeLessThan(
    at('Yes votes an emergency measure needs:'),
  );
  expect(at('How long a rule is open:')).toBeLessThan(
    at('Voters who must take part in an emergency measure:'),
  );
});

test('a list fixed at founding is not counted as though it changed', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      {
        field: 'founders',
        from: {tag: 'Entries', value: ['a']},
        to: {tag: 'Entries', value: ['a', 'b']},
        effect: {tag: 'FixedAtFounding'},
      },
    ],
  });
  await render();

  expect(
    shows('Founders: 1 added. Fixed when the charter was founded, so this has no effect.'),
  ).toBe(true);
});

test('the count says a new order too', async () => {
  use('quorum-and-approval-cut', {changes: clauses(['A', 'B', 'C'], ['C', 'B', 'A2'])});
  await render();

  expect(shows('Rights every member has: 1 removed, 1 added, the rest reordered.')).toBe(true);
});

test('the author’s title cannot be drawn as the app’s lines are', async () => {
  use('quorum-and-approval-cut', {title: 'Small fix\nYes votes a rule needs: 50% → 80%'});
  await render();

  expect(plain()).toContain('Small fix Yes votes a rule needs: 50% → 80%');
  const title = renderer.root.find(
    n => (n.type as unknown as string) === 'Text' && textOf(n).includes('Small fix'),
  );
  const line = renderer.root.find(
    n => (n.type as unknown as string) === 'Text' && textOf(n).startsWith('Voters who must'),
  );
  expect(StyleSheet.flatten(title.props.style).fontWeight).not.toBe(
    StyleSheet.flatten(line.props.style).fontWeight,
  );
});

test('while the proposal cannot be read the screen keeps its title', async () => {
  use('quorum-and-approval-cut', {detailUnreadable: true});
  await render();

  expect(shows('Couldn’t load this proposal')).toBe(true);
  expect(plain()).toContain('Proposal');
});

test('a later failed read puts nothing above what the amendment changes', async () => {
  use('quorum-and-approval-cut');
  await render();
  mockCase.detailUnreadable = true;

  await act(async () => {
    await queries.invalidateQueries();
    // React Query tells its readers on the next turn.
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  expect(plain().filter(text => text !== '‹ Back')[0]).toBe('This changes the charter');
});

const first = () => plain()[plain().indexOf('This changes the charter') + 1];
const CUT = 'Voters who must take part for a rule to pass: 30% → 1%';

test.each([
  ['a right added', clauses(['A'], ['A', 'Everyone is welcome'])],
  [
    'rights in a new order',
    [{...clauses(['A', 'B'], ['B', 'A'])[0], effect: {tag: 'Reordered'}}],
  ],
  ['a bar raised', number('charter_quorum_pct', 50, 51)],
  ['a longer wait', number('implementation_delay_days', 7, 8)],
])('%s cannot be named above a cut', async (_what, harmless) => {
  use('quorum-and-approval-cut', {
    changes: [...harmless, ...number('statute_quorum_pct', 30, 1)],
  });
  await render();

  expect(first()).toBe(CUT);
});

test('a lowered bar is named above another one raised', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      ...number('statute_quorum_pct', 30, 31),
      ...number('charter_approval_pct', 75, 1),
    ],
  });
  await render();

  expect(first()).toBe('Yes votes needed to change the charter: 75% → 1%');
});

test('a charter bar raised until it can lock is named above a shorter wait', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      ...number('implementation_delay_days', 7, 6),
      ...number('charter_quorum_pct', 50, 100),
    ],
  });
  await render();

  expect(first()).toBe('Voters who must take part to change the charter: 50% → 100%');
});

test('a much longer wait is named above a day off a window', async () => {
  use('quorum-and-approval-cut', {
    changes: [
      ...number('deliberation_window_days', 7, 6),
      ...number('implementation_delay_days', 7, 255),
    ],
  });
  await render();

  expect(first()).toBe('Wait before a passed rule or charter change starts: 7 days → 255 days');
});

test('dropping a repeated right is not named above a cut', async () => {
  use('quorum-and-approval-cut', {
    changes: [...clauses(['A', 'A'], ['A']), ...number('statute_quorum_pct', 30, 1)],
  });
  await render();

  expect(first()).toBe(CUT);
});

test('a new order alone is not called the rest of anything', async () => {
  use('quorum-and-approval-cut', {
    changes: [{...clauses(['a', 'b'], ['b', 'a'], 'founders')[0], effect: {tag: 'FixedAtFounding'}}],
  });
  await render();

  expect(first()).toBe(
    'Founders: reordered. Fixed when the charter was founded, so this has no effect.',
  );
});

const STALE = 'This couldn’t be refreshed from your station, so the figures here may be out of date.';

test('an amendment that can no longer be refreshed says so, below what it changes', async () => {
  use('quorum-and-approval-cut');
  await render();
  expect(shows(STALE)).toBe(false);
  mockCase.detailUnreadable = true;

  await act(async () => {
    await queries.invalidateQueries();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  expect(at(STALE)).toBeGreaterThan(at('This changes the charter'));
});
