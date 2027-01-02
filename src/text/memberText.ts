/**
 * How the app draws text it did not write: a note, a statement, a saved name
 * (ADR-0037 and its clarification on member text). Display only. Nothing that is
 * signed, hashed, compared or sent goes through here.
 */

const FIRST_STRONG_ISOLATE = '\u2068';
const POP_DIRECTIONAL_ISOLATE = '\u2069';

/** Embeddings, overrides and isolates, which can reach outside their own run. */
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
/** Everything that ends a line or a paragraph, and every other run of space. */
// eslint-disable-next-line no-control-regex
const GAPS = /[\s\u001C-\u001E\u0085]+/g;
const CONTROLS = /[\p{Cc}\uFFF9-\uFFFB]/gu;

/** Room for every script tried. A taller pile draws over the neighbouring lines. */
const MARKS_PER_CHARACTER = 8;
const STACKING_MARK = /[\p{Mn}\p{Me}]/u;
/** Spacing marks and characters that draw nothing do not restart the count. */
const KEEPS_COUNT = /[\p{Mc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const DRAWS_SOMETHING = /[^\s\p{Default_Ignorable_Code_Point}]/u;

function capMarks(text: string): string {
  let marks = 0;
  return Array.from(text)
    .filter(c => {
      if (STACKING_MARK.test(c)) {
        marks += 1;
        return marks <= MARKS_PER_CHARACTER;
      }
      if (!KEEPS_COUNT.test(c)) {
        marks = 0;
      }
      return true;
    })
    .join('');
}

/** `raw` as one line that stays in its own place. Empty if it would draw nothing. */
export function cleanMemberText(raw: string): string {
  const oneLine = raw
    .replace(DIRECTION_CONTROLS, '')
    .replace(GAPS, ' ')
    .replace(CONTROLS, '')
    .trim();
  return DRAWS_SOMETHING.test(oneLine) ? capMarks(oneLine) : '';
}

export function cleanMemberLines(raw: string): string {
  return raw
    .split('\n')
    .map(line => {
      const cleaned = cleanMemberText(line);
      // Indentation is what makes a list or a code block.
      return cleaned === '' ? '' : /^[ \t]*/.exec(line)![0] + cleaned;
    })
    .join('\n')
    .trim();
}

/**
 * {@link cleanMemberText}, isolated so its direction does not leak into the
 * words around it. Use it wherever member text sits inside the app's sentence.
 */
export function isolateMemberText(raw: string): string {
  return `${FIRST_STRONG_ISOLATE}${cleanMemberText(raw)}${POP_DIRECTIONAL_ISOLATE}`;
}

/**
 * A clause whose layout is part of its meaning: every space and line break as
 * written, each line isolated. A long run of blank lines is counted instead, so
 * that a clause cannot push what follows it off the screen. Draw it apart from
 * the app's own words: its lines could read as the app's.
 */
export function isolateMemberClause(raw: string): string {
  return raw
    .replace(/\n{4,}/g, run => `\n⟨${run.length - 1} blank lines⟩\n`)
    .split('\n')
    .map(line => {
      const kept = capMarks(line.replace(DIRECTION_CONTROLS, '').replace(CONTROLS, ''));
      return `${FIRST_STRONG_ISOLATE}${kept}${POP_DIRECTIONAL_ISOLATE}`;
    })
    .join('\n');
}

/** {@link isolateMemberText} in quotation marks, unless `raw` would draw nothing. */
export function quoteMemberText(raw: string): string | undefined {
  return cleanMemberText(raw) === '' ? undefined : `“${isolateMemberText(raw)}”`;
}

/**
 * One label for a screen reader: what the app says, then `theirs` quoted and
 * introduced by `lead`. It comes last, so nothing the app says can follow it.
 */
export function spokenLabel(
  appSays: (string | false)[],
  lead: string,
  theirs: string,
): string {
  const quoted = quoteMemberText(theirs);
  return [...appSays, quoted !== undefined && `${lead} ${quoted}`]
    .filter(Boolean)
    .join(', ');
}
