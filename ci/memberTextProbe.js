/**
 * The member-text helper in the app's own engine. It is built on Unicode
 * property patterns, which the unit tests only exercise on Node.
 */
import {cleanMemberText} from '../src/text/memberText';

const ACUTE = '\u0301';
const FILLER = '\u3164';

const CASES = [
  [
    'stacked marks are capped',
    `a${ACUTE.repeat(40)}b`,
    `a${ACUTE.repeat(8)}b`,
  ],
  [
    'a filler does not restart the count',
    `a${ACUTE.repeat(8)}${FILLER}${ACUTE}`,
    `a${ACUTE.repeat(8)}${FILLER}`,
  ],
  ['a name of fillers is no name', `${FILLER}${FILLER}`, ''],
  ['a direction override is removed', 'paid \u2069\u202E02', 'paid 02'],
  ['line breaks become spaces', 'one\r\ntwo\u2029three', 'one two three'],
];

export function runMemberTextProbe(say) {
  for (const [name, raw, expected] of CASES) {
    const got = cleanMemberText(raw);
    say(
      got === expected
        ? `PASS text: ${name}`
        : `FAIL text: ${name} got ${JSON.stringify(got)}`,
    );
  }
}
