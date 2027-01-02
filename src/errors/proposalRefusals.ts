/**
 * Refusals of a new proposal. The station gives most of them no reason code yet,
 * so they are told apart by what it says. A reason, once it sends one, is what
 * counts. `station_refusals.json` holds the station's words, and CI checks them
 * against its source.
 */
import {revealDiagnostic, type Failure} from './failure';

const CANNOT_CHANGE = 'Your station won’t take this change to the charter.';
const UNREADABLE =
  'Your station couldn’t read this proposal. Ask whoever runs it to check that the app and the station are up to date.';

type Sentence = string | ((found: RegExpMatchArray) => string);

const REFUSALS: readonly [RegExp, Sentence][] = [
  [/^proposal title is empty/, 'Add a title.'],
  [/^proposal title is \d+ bytes/, 'The title is too long. Shorten it.'],
  [/^proposal body is empty/, 'Add the text of your proposal.'],
  [/^proposal body is \d+ bytes/, 'The text is too long. Shorten it.'],
  [/^rule scope is \d+ bytes/, '“Applies to” is too long. Shorten it.'],
  [
    /^the signed proposal is \d+ bytes/,
    'The proposal is too large. Shorten the text.',
  ],
  [
    /^author .* is not an established member/,
    'Only members who can vote here can start a proposal.',
  ],
  [/^proposal \S+ is already on the log/, 'This has already been proposed.'],
  [
    /already has (\d+) open proposals/,
    ([, open]) => `You already have ${open} proposals open. Wait for one to close.`,
  ],
  [/^no Charter has been published/, 'The charter isn’t finished yet.'],
  [
    /^proposal signed by .*, but its author|^proposal author is not the authenticated/,
    'Your station doesn’t see this phone’s wallet as the author. Pair this phone with it again.',
  ],
  [
    /^log payload signature failed/,
    'Your station couldn’t check this phone’s signature. Try again.',
  ],
  [
    /^malformed signed proposal|^signed_proposal is not hex|^missing string field|^params not valid JSON/,
    UNREADABLE,
  ],
  [/^the charter is frozen/, 'The charter can’t be changed during an emergency.'],
  [
    /^the replacement charter must be version/,
    'The charter has changed since this was written. Start again from the new one.',
  ],
  [/^a replacement charter is limited/, 'The new charter is too long. Shorten it.'],
  [
    /^a charter amendment must keep|^a charter amendment may not|^the replacement charter is invalid/,
    CANNOT_CHANGE,
  ],
  [
    /^emergency measure expires_at/,
    'This measure lasts too long. Choose an earlier end.',
  ],
];

export function explainProposalRefusal(failure: Failure): Failure {
  if (
    !('cause' in failure) ||
    failure.cause.from !== 'station' ||
    failure.cause.reason !== undefined
  ) {
    return failure;
  }
  const words = revealDiagnostic(failure.diagnostic);
  for (const [says, sentence] of REFUSALS) {
    const found = words.match(says);
    if (found !== null) {
      return {
        ...failure,
        cause: {
          ...failure.cause,
          sentence: typeof sentence === 'string' ? sentence : sentence(found),
        },
      };
    }
  }
  return failure;
}
