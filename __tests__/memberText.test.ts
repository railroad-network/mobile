/**
 * @format
 *
 * What the app does to text someone else wrote before drawing it (ADR-0037, the
 * clarification on member text). Display only.
 */
import {cleanMemberText, isolateMemberText} from '../src/text/memberText';

const FSI = '\u2068';
const PDI = '\u2069';

test('nothing written can close the isolate or override what follows it', () => {
  const controls = '\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069';
  expect(isolateMemberText(`lunch${controls}evil`)).toBe(`${FSI}lunchevil${PDI}`);
});

test('the marks that real scripts need to spell are kept', () => {
  const persian = '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645';
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  const directional = 'a\u200Eb\u200Fc\u061C';
  for (const text of [persian, family, directional]) {
    expect(cleanMemberText(text)).toBe(text);
  }
});

test.each([
  ['line feed', '\n'],
  ['carriage return and line feed', '\r\n'],
  ['carriage return', '\r'],
  ['line tabulation', '\u000B'],
  ['form feed', '\f'],
  ['file separator', '\u001C'],
  ['group separator', '\u001D'],
  ['record separator', '\u001E'],
  ['next line', '\u0085'],
  ['line separator', '\u2028'],
  ['paragraph separator', '\u2029'],
  ['tab', '\t'],
  ['a long run of spaces', ' '.repeat(200)],
])('a %s becomes one space', (_name, gap) => {
  expect(cleanMemberText(`${gap}paid${gap}in full${gap}`)).toBe('paid in full');
});

test('other control characters are removed', () => {
  expect(cleanMemberText('a\u0000b\u0007c\u001Fd\u007Fe\u009Bf\uFFF9g')).toBe('abcdefg');
});

test('text that would draw as nothing counts as none', () => {
  for (const blank of ['\u3164', '\u200B\u200D', '\u115F \u2060', '\u202E\u2066']) {
    expect(cleanMemberText(blank)).toBe('');
  }
});

test('there is no length cap', () => {
  const long = '\u{1F600}'.repeat(3000);
  expect(cleanMemberText(long)).toBe(long);
});

describe('a pile of combining marks', () => {
  const acute = '\u0301';

  test('is cut to eight on each base character', () => {
    expect(cleanMemberText(`e${acute.repeat(40)}f${acute.repeat(40)}`)).toBe(
      `e${acute.repeat(8)}f${acute.repeat(8)}`,
    );
  });

  test.each([
    ['zero-width joiner', '\u200D'],
    ['zero-width non-joiner', '\u200C'],
    ['zero-width space', '\u200B'],
    ['right-to-left mark', '\u200F'],
    ['spacing mark', '\u0903'],
    ['Hangul filler', '\u3164'],
    ['halfwidth Hangul filler', '\uFFA0'],
    ['unassigned invisible code point', '\u2065\uFFF0'],
  ])('is not restarted by a %s inside it', (_name, between) => {
    const out = cleanMemberText('e' + (acute.repeat(8) + between).repeat(5));
    expect(out.split(acute)).toHaveLength(9);
  });

  test.each([
    ['Burmese', 'လျှော့ လျှော်ဖွပ် မြှော်လင့် ကျွန်ုပ် မြွှော်'],
    ['Hebrew with cantillation', '\u05E9\u05C1\u05BC\u05B8\u05BD\u0596'],
    ['Tibetan', '\u0F67\u0F90\u0FB5\u0FA8\u0FB3\u0FBA\u0F83 བསྒྲུབས'],
    ['Tai Tham', 'ᨠᩖᩮᩬᩥ᩠ᩅ᩶ ᨴᩮᩬᩥ᩵ᨦ ᩈ᩠ᩅ᩵ᩁ ᨻᩕ᩠ᨿᩣ'],
    ['Khmer', 'ស្ត្រី ខ្ញុំ ព្រឹត្តិ សង្គ្រាម'],
    ['Vietnamese', 'Việt Nam ngữ'.normalize('NFD')],
    ['Devanagari', 'कार्त्स्न्य कीर्तिं'],
    ['Arabic', '\u0644\u0651\u064E\u0670\u0653'],
    ['IPA', 'ɔ̃̀ːˑ ẽ̞̠̝́'],
  ])('leaves honest %s alone', (_script, text) => {
    expect(cleanMemberText(text)).toBe(text);
  });
});
