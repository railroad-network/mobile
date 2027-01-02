/**
 * @format
 */
import {describeFailure, failureDetails} from '../src/errors/describe';
import type {Action} from '../src/errors/copy';
import {failureFrom, revealDiagnostic} from '../src/errors/failure';
import {explainProposalRefusal} from '../src/errors/proposalRefusals';
import {deadlineLabel} from '../src/ledger/format';
import {STATION_REASONS} from '../src/errors/stationReasons';
import {StationClientError} from '../src/network/StationClient';
import refusals from './fixtures/station_refusals.json';

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

const READ_ONLY =
  'This station only shows records. Connect to your community’s main station to send this.';

const REFUSED: Partial<Record<Action, string>> = {
  'raise-dispute': 'Couldn’t raise the dispute. Your station refused it.',
  respond: 'Couldn’t file your response. Your station refused it.',
  verdict: 'Couldn’t cast your verdict. Your station refused it.',
  escalate: 'Couldn’t escalate. Your station refused it.',
  'community-ballot': 'Couldn’t cast your ballot. Your station refused it.',
  'case-ballot': 'Couldn’t cast your ballot. Your station refused it.',
  reseat: 'Couldn’t ask for a new jury. Your station refused it.',
  cosign: 'Couldn’t co-sign. Your station refused it.',
  vote: 'Couldn’t vote. Your station refused it.',
  'sign-charter': 'Couldn’t sign the charter. Your station refused it.',
  propose: 'Couldn’t send your proposal. Your station refused it.',
};

const BY_REASON: Record<string, string> = {
  'station.read_only': READ_ONLY,
  'ledger.not_confirmed': 'This payment can’t be disputed now.',
  'ledger.not_disputed': 'This dispute is no longer open.',
  'ledger.dispute_window_closed':
    'The time to dispute this payment has passed.',
  'ledger.dispute_reason_too_long':
    'Your text is too long. Shorten it and send it again.',
  'ledger.already_responded': 'You’ve already responded to this dispute.',
  'dispute.not_disputed':
    'There’s no open dispute here for you. It may be over, or your part in it may have ended.',
  'dispute.not_seated':
    'You haven’t been called to this case, or its jury is already complete.',
  'dispute.already_voted': 'You’ve already voted.',
  'dispute.not_escalatable': 'This dispute can’t be escalated right now.',
  'dispute.already_escalated':
    'This dispute has already gone to the community.',
  'dispute.voter_not_established':
    'Only members who were established when this went to the community can vote.',
  'dispute.not_reseatable': 'This case can’t get a new jury right now.',
  'governance.proposal.window_closed':
    'Co-signing on this proposal has closed.',
  'governance.proposal.cosigner_not_established':
    'Only members who were established when this proposal opened can co-sign.',
  'governance.proposal.already_cosigned':
    'You’ve already co-signed this proposal.',
  'governance.vote.outside_voting_window':
    'Voting on this proposal has closed.',
  'governance.vote.voter_not_established':
    'Only members who were established when the voter list for this proposal was fixed can vote.',
  'governance.vote.already_voted': 'You’ve already voted on this proposal.',
  'governance.charter.non_founder_signer':
    'Only the declared founders can sign this charter.',
  'governance.charter.bad_signature':
    'The charter you signed doesn’t match the station’s. Open it again and sign.',
  'governance.charter.already_signed': 'You’ve already signed this charter.',
};

const failureOf = (code: number, message: string, reason?: string) =>
  failureFrom(
    Object.assign(new StationClientError('method-error', message, code), {
      writeAttempted: true,
      reason,
    }),
  );

const cases = refusals.map(c => [c.action as Action, c.refusal, c] as const);

test('the list holds every refusal that was collected', () => {
  expect(cases).toHaveLength(80);
});

describe('from a station that sends no reason', () => {
  test.each(cases)('%s: %s', (action, _refusal, {code, message}) => {
    const failure = failureOf(code, message);
    expect(failure.outcome).toBe('refused');
    expect(describeFailure(failure, action)).toBe(
      code === -32010 ? READ_ONLY : REFUSED[action],
    );
  });
});

describe('from a station that sends a reason', () => {
  test.each(cases)('%s: %s', (action, _refusal, {code, message, reason}) => {
    const failure = failureOf(code, message, reason ?? undefined);
    expect(describeFailure(failure, action)).toBe(
      reason === null ? REFUSED[action] : BY_REASON[reason],
    );
  });
});

test('every code the station publishes gives a sentence of the app’s', () => {
  for (const {reason} of STATION_REASONS.reasons) {
    const shown = describeFailure(
      failureOf(-32602, 'words of the station', reason),
      'pay',
    );
    expect(shown).not.toContain('words of the station');
    expect(shown.length).toBeGreaterThan(0);
  }
});

test('a code this app has never heard of is chosen by number', () => {
  const unknown = (code: number) =>
    describeFailure(failureOf(code, 'words', 'ledger.something_new'), 'pay');
  expect(unknown(-32602)).toBe('Couldn’t send. Your station refused it.');
  expect(unknown(-32603)).toBe(
    'Your station had a problem. Tell whoever runs it. This may already have gone through.',
  );
  expect(unknown(-32010)).toBe(READ_ONLY);
  expect(
    describeFailure(failureOf(-32602, 'words', 'constructor'), 'pay'),
  ).toBe('Couldn’t send. Your station refused it.');
});

test('a reason whose numbers are unusable falls back rather than print them', () => {
  const failure = failureFrom(
    Object.assign(
      new StationClientError('method-error', 'debt floor', -32602),
      {
        writeAttempted: true,
        reason: 'ledger.debt_floor_exceeded',
        params: {floor_centi: '-2000'},
      },
    ),
  );
  expect(describeFailure(failure, 'pay')).toBe(
    'Couldn’t send. Your station refused it.',
  );
});

test('details are offered only where the app has no sentence, or the station is at fault', () => {
  expect(
    failureDetails(failureOf(-32602, 'words', 'ledger.expired')),
  ).toBeUndefined();
  expect(failureDetails(failureOf(-32010, 'words'))).toBeUndefined();
  expect(failureDetails(failureOf(-32602, 'no such thing'))).toEqual({
    code: undefined,
    number: -32602,
    text: 'no such thing',
  });
  expect(
    failureDetails(failureOf(-32603, 'disk full', 'station.internal')),
  ).toEqual({
    code: 'station.internal',
    number: -32603,
    text: 'disk full',
  });
});

test('the diagnostic holds no address and no quoted text', () => {
  const failure = failureOf(
    -32602,
    'vote signed by rrn1qqqsyqcyq5rqwzqf, but its memo is "for Maria"',
  );
  expect(revealDiagnostic(failure.diagnostic)).toBe(
    'vote signed by rrn1…, but its memo is "…"',
  );
});

test.each([
  ['publish-listing', 'marketplace.lifecycle.already_created', 'You’ve already published this listing.'],
  ['inquire', 'marketplace.inquiry.already_opened', 'You’ve already sent this inquiry.'],
  ['load', 'station.own_ledger_only', 'You can only see your own balance and payments.'],
  ['escalate', 'dispute.ruled_for_you', 'The jury ruled your way, so only the other side can appeal.'],
  ['escalate', 'dispute.too_few_voters', 'Too few members can vote to change anything, so no vote was opened.'],
  ['take-back', 'marketplace.inquiry.already_signed_up', 'The buyer has already signed up, so this yes can’t be taken back.'],
  ['create-contract', 'marketplace.contract.agreement_lapsed', 'The time to sign up has passed. Ask the seller again.'],
] as const)('%s says %s in the app’s words', (action, reason, sentence) => {
  const failure = failureOf(-32602, 'words', reason);
  expect(describeFailure(failure, action)).toBe(sentence);
  expect(failureDetails(failure)).toBeUndefined();
});

const ALLOWANCE =
  'You have sent your station as much as it takes from one member for now. Try again after ';
const ALWAYS = ' You can still confirm, dispute and vote.';

describe('a member who has used up their daily allowance', () => {
  beforeEach(() => jest.useFakeTimers({now: 1_800_000_000_000}));
  afterEach(() => jest.useRealTimers());

  const spent = (params: Record<string, unknown>) =>
    failureFrom(
      Object.assign(new StationClientError('method-error', 'write allowance', -32012), {
        writeAttempted: true,
        reason: 'station.write_allowance_exhausted',
        params,
      }),
    );

  test.each([
    [3_600, 1_800_003_600],
    [3_601, 1_800_003_660],
    [1, 1_800_000_060],
  ])('is told when, rounded up to the minute: after %i seconds', (retry_after_secs, at) => {
    const failure = spent({retry_after_secs});
    expect(failure.outcome).toBe('refused');
    expect(describeFailure(failure, 'vouch')).toBe(`${ALLOWANCE}${deadlineLabel(at)}.${ALWAYS}`);
  });

  test('is told the same time however late the sentence is read', () => {
    const failure = spent({retry_after_secs: 3_600});
    const first = describeFailure(failure, 'pay');
    jest.advanceTimersByTime(7_200_000);
    expect(describeFailure(failure, 'pay')).toBe(first);
  });

  test.each([undefined, -5, 'soon'])('with a wait of %s, is told to try later', retry_after_secs => {
    expect(describeFailure(spent({retry_after_secs}), 'message')).toBe(
      `You have sent your station as much as it takes from one member for now. Try again later.${ALWAYS}`,
    );
  });
});

const CANNOT_CHANGE = 'Your station won’t take this change to the charter.';
const UNREADABLE =
  'Your station couldn’t read this proposal. Ask whoever runs it to check that the app and the station are up to date.';
const NOT_THE_AUTHOR =
  'Your station doesn’t see this phone’s wallet as the author. Pair this phone with it again.';

const SENTENCE_FOR_REFUSAL: Record<string, string> = {
  EmptyTitle: 'Add a title.',
  TitleTooLong: 'The title is too long. Shorten it.',
  EmptyBody: 'Add the text of your proposal.',
  BodyTooLong: 'The text is too long. Shorten it.',
  ScopeTooLong: '“Applies to” is too long. Shorten it.',
  AuthorNotEstablished: 'Only members who can vote here can start a proposal.',
  AlreadyProposed: 'This has already been proposed.',
  TooManyOpenProposals: 'You already have 5 proposals open. Wait for one to close.',
  SignerNotAuthor: NOT_THE_AUTHOR,
  CharterFrozenByEmergency: 'The charter can’t be changed during an emergency.',
  AmendmentDoesNotChain:
    'The charter has changed since this was written. Start again from the new one.',
  AmendmentChangesFounders: CANNOT_CHANGE,
  AmendmentChangesCommunity: CANNOT_CHANGE,
  CharterTooLarge: 'The new charter is too long. Shorten it.',
  NonDirectVotingMechanism: CANNOT_CHANGE,
  InvalidReplacementCharter: CANNOT_CHANGE,
  EmergencyMeasureTooLong: 'This measure lasts too long. Choose an earlier end.',
  'read-only station': READ_ONLY,
};

const proposalSays = (message: string, code = -32602) =>
  describeFailure(explainProposalRefusal(failureOf(code, message)), 'propose');

describe('a refused proposal from a station that sends no reason', () => {
  test.each(refusals.filter(c => c.action === 'propose'))('$refusal', c => {
    expect(proposalSays(c.message, c.code)).toBe(SENTENCE_FOR_REFUSAL[c.refusal]);
  });

  // Words that are not one refusal's own: the station's request handling, and a
  // storage error passed on.
  test.each([
    [
      'storage: log payload signature failed verification',
      'Your station couldn’t check this phone’s signature. Try again.',
    ],
    ['no Charter has been published', 'The charter isn’t finished yet.'],
    ['proposal author is not the authenticated mobile', NOT_THE_AUTHOR],
    ['malformed signed proposal', UNREADABLE],
    ['signed_proposal is not hex', UNREADABLE],
    ['missing string field: signed_proposal', UNREADABLE],
    ['params not valid JSON: expected value at line 1 column 1', UNREADABLE],
    [
      'the signed proposal is 131073 bytes; the limit is 131072',
      'The proposal is too large. Shorten the text.',
    ],
  ])('%s', (message, sentence) => {
    expect(proposalSays(message)).toBe(sentence);
  });

  test('words it has never heard get the general sentence, with details', () => {
    const failure = explainProposalRefusal(failureOf(-32602, 'something else'));
    expect(describeFailure(failure, 'propose')).toBe(REFUSED.propose);
    expect(failureDetails(failure)?.text).toBe('something else');
  });

  test('a sentence of the app’s leaves no details to show', () => {
    const failure = explainProposalRefusal(failureOf(-32602, 'proposal body is empty'));
    expect(failureDetails(failure)).toBeUndefined();
  });

  test('a reason, once the station sends one, is what counts', () => {
    const failure = explainProposalRefusal(
      failureOf(-32602, 'proposal body is empty', 'station.write_allowance_exhausted'),
    );
    expect(describeFailure(failure, 'propose')).toContain('Try again later');
  });
});
