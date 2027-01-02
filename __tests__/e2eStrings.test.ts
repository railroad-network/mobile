/**
 * @format
 *
 * The emulator run finds its way by what the app says. A string it looks for
 * that the app no longer says must fail here, not in a weekly run.
 */
import * as fs from 'fs';
import * as path from 'path';

import {shown} from '../ci/e2e/strings.json';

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
