/**
 * How the app draws text it did not write: a note, a statement, a saved name
 * (ADR-0037 and its clarification on member text). Display only. Nothing that is
 * signed, hashed, compared or sent goes through here.
 */

/** First strong isolate and pop directional isolate. */
const FSI = '\u2068';
const PDI = '\u2069';

/** Embeddings, overrides and isolates, which can reach outside their own run. */
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
/** Everything that ends a line or a paragraph, and every other run of space. */
// eslint-disable-next-line no-control-regex
const GAPS = /[\s\u001C-\u001E\u0085]+/g;
/** The other C0 and C1 controls, and the interlinear annotation marks. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\uFFF9-\uFFFB]/g;

/** More than this many marks on one character draw over the lines around it. */
const MARKS_PER_CHARACTER = 8;
const STACKING_MARK = /[\p{Mn}\p{Me}]/u;
/** What can sit between two marks without starting a new character. */
const SAME_CHARACTER = /[\p{Mc}\p{Cf}]/u;

function capMarks(text: string): string {
  let marks = 0;
  return Array.from(text)
    .filter(c => {
      if (STACKING_MARK.test(c)) {
        marks += 1;
        return marks <= MARKS_PER_CHARACTER;
      }
      if (!SAME_CHARACTER.test(c)) {
        marks = 0;
      }
      return true;
    })
    .join('');
}

/** `raw` as one line that stays in its own place. Empty if nothing is left. */
export function cleanMemberText(raw: string): string {
  const oneLine = raw
    .replace(DIRECTION_CONTROLS, '')
    .replace(GAPS, ' ')
    .replace(CONTROLS, '')
    .trim();
  return capMarks(oneLine);
}

/**
 * {@link cleanMemberText}, isolated so its direction does not leak into the
 * words around it. Use it wherever member text sits inside the app's sentence.
 */
export function isolateMemberText(raw: string): string {
  return `${FSI}${cleanMemberText(raw)}${PDI}`;
}
