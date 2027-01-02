import * as fs from 'fs';
import * as path from 'path';

import {computed, shown} from '../ci/e2e/strings.json';
import {formatCommonsMagnitude} from '../src/ledger/format';

const SRC = path.join(__dirname, '..', 'src');

function sources(directory: string): string[] {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sources(full);
    }
    return /\.tsx?$/.test(entry.name) ? [fs.readFileSync(full, 'utf8')] : [];
  });
}

const app = sources(SRC).join('\n');

test.each(Object.entries(shown))('the app still says %s', (_, words) => {
  expect(app).toContain(words);
});

test('an empty balance is still said the way the run reads it', () => {
  expect(computed.zeroBalance).toBe(`${formatCommonsMagnitude(0)} Commons`);
});
