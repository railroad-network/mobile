/**
 * @format
 * @jest-environment node
 */
// What `.yarnrc.yml` refuses, shown by running the repository's own Yarn with
// that file against a registry and a git host that live inside this test.
/// <reference types="node" />
import { execFile, execFileSync } from 'child_process';
import { createHash } from 'crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

const ROOT = join(__dirname, '..');
const RC = readFileSync(join(ROOT, '.yarnrc.yml'), 'utf8');
const YARN = join(ROOT, RC.match(/^yarnPath: (.+)$/m)![1]);

const LAST_YEAR = new Date(Date.now() - 365 * 24 * 3600e3).toISOString();
const MINUTES_AGO = new Date(Date.now() - 5 * 60e3).toISOString();

type Release = {
  name: string;
  version: string;
  published?: string;
  scripts?: Record<string, string>;
};

const RELEASES: Release[] = [
  { name: 'settled', version: '1.0.0' },
  { name: 'settled', version: '1.1.0', published: MINUTES_AGO },
  { name: 'impostor', version: '1.0.0' },
  {
    name: 'scripted',
    version: '1.0.0',
    scripts: {
      postinstall:
        "node -e \"require('fs').writeFileSync(process.env.PROJECT_CWD + '/ran', '')\"",
    },
  },
];

let sandbox: string;
let server: Server;
let registry: string;
const requests: string[] = [];
const tarballs = new Map<string, Buffer>();

function pack({ name, version, scripts }: Release): Buffer {
  const dir = mkdtempSync(join(sandbox, 'pack-'));
  mkdirSync(join(dir, 'package'));
  writeFileSync(
    join(dir, 'package', 'package.json'),
    JSON.stringify({ name, version, scripts }),
  );
  execFileSync('tar', ['-czf', 'out.tgz', 'package'], { cwd: dir });
  return readFileSync(join(dir, 'out.tgz'));
}

const tarballPath = ({ name, version }: Release) =>
  `/${name}/-/${name}-${version}.tgz`;

function packument(name: string) {
  const releases = RELEASES.filter(r => r.name === name);
  return {
    name,
    'dist-tags': { latest: releases[releases.length - 1].version },
    time: Object.fromEntries(
      releases.map(r => [r.version, r.published ?? LAST_YEAR]),
    ),
    versions: Object.fromEntries(
      releases.map(r => [
        r.version,
        {
          name,
          version: r.version,
          scripts: r.scripts,
          dist: {
            tarball: registry + tarballPath(r),
            shasum: createHash('sha1')
              .update(tarballs.get(tarballPath(r))!)
              .digest('hex'),
          },
        },
      ]),
    ),
  };
}

beforeAll(async () => {
  sandbox = mkdtempSync(join(tmpdir(), 'install-guards-'));
  for (const release of RELEASES) {
    tarballs.set(tarballPath(release), pack(release));
  }
  server = createServer((request, response) => {
    const url = request.url!;
    requests.push(url);
    const name = url.slice(1);
    const body =
      tarballs.get(url) ??
      (RELEASES.some(r => r.name === name)
        ? JSON.stringify(packument(name))
        : undefined);
    response.statusCode = body ? 200 : 404;
    response.end(body);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(sandbox, { recursive: true, force: true });
});

/** A project that has this repository's `.yarnrc.yml` and no packages yet. */
function project(dependencies: Record<string, string>): string {
  const dir = mkdtempSync(join(sandbox, 'project-'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'probe', private: true, dependencies }),
  );
  writeFileSync(
    join(dir, '.yarnrc.yml'),
    [
      RC.replace(/^yarnPath: .+$/m, ''),
      `npmRegistryServer: "${registry}"`,
      'unsafeHttpWhitelist: ["127.0.0.1"]',
      `globalFolder: "${join(dir, '.global')}"`,
      'enableTelemetry: false',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'yarn.lock'), '');
  return dir;
}

/**
 * Runs `yarn install` with only the environment given, so that the CI job
 * running this test does not lend its own Yarn or GitHub settings to it.
 */
function install(cwd: string, env: Record<string, string> = {}) {
  return new Promise<{ ok: boolean; output: string }>(done => {
    execFile(
      process.execPath,
      [YARN, 'install'],
      { cwd, env: { PATH: process.env.PATH, HOME: dirname(cwd), ...env } },
      (error, stdout, stderr) => done({ ok: !error, output: stdout + stderr }),
    );
  });
}

/** What Yarn sees in the CI run of a pull request on a public repository. */
function pullRequest(): Record<string, string> {
  const event = join(sandbox, 'event.json');
  writeFileSync(event, JSON.stringify({ repository: { private: false } }));
  return {
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_EVENT_PATH: event,
  };
}

jest.setTimeout(60_000);

test('an install script does not run', async () => {
  const dir = project({ scripted: '1.0.0' });

  const result = await install(dir);

  expect(result).toMatchObject({ ok: true });
  expect(existsSync(join(dir, 'node_modules', 'scripted'))).toBe(true);
  expect(existsSync(join(dir, 'ran'))).toBe(false);
});

test('a version published minutes ago is not taken', async () => {
  const dir = project({ settled: '1.1.0' });

  const result = await install(dir);

  expect(result.output).toContain('quarantined');
  expect(result.ok).toBe(false);
});

test('a range settles on the newest version that is old enough', async () => {
  const dir = project({ settled: '^1.0.0' });

  await install(dir);

  expect(readFileSync(join(dir, 'yarn.lock'), 'utf8')).toContain(
    'resolution: "settled@npm:1.0.0"',
  );
});

test('a git dependency is refused before anything is fetched', async () => {
  const dir = project({ fromgit: `git+${registry}/fromgit.git` });

  const result = await install(dir);

  expect(result.ok).toBe(false);
  expect(requests.filter(url => url.startsWith('/fromgit.git'))).toEqual([]);
});

test('a registry that serves other bytes for a locked version is refused', async () => {
  const dir = project({ settled: '1.0.0' });
  expect(await install(dir)).toMatchObject({ ok: true });
  const path = '/settled/-/settled-1.0.0.tgz';
  const published = tarballs.get(path)!;
  tarballs.set(path, tarballs.get('/impostor/-/impostor-1.0.0.tgz')!);
  rmSync(join(dir, '.yarn'), { recursive: true, force: true });
  rmSync(join(dir, '.global'), { recursive: true, force: true });

  const result = await install(dir);
  tarballs.set(path, published);

  expect(result.output).toContain('match the expected checksum');
  expect(result.ok).toBe(false);
});

test('a pull request cannot point a lock entry at another package', async () => {
  const dir = project({ settled: '1.0.0' });
  expect(await install(dir)).toMatchObject({ ok: true });
  const lock = join(dir, 'yarn.lock');
  writeFileSync(
    lock,
    readFileSync(lock, 'utf8')
      .replace(
        'resolution: "settled@npm:1.0.0"',
        'resolution: "impostor@npm:1.0.0"',
      )
      .replace(/\n {2}checksum: .+/, ''),
  );

  const result = await install(dir, pullRequest());

  expect(result.output).toContain('hardened mode');
  expect(result.ok).toBe(false);
});

// Yarn accepts a lock entry that names a version and then says to download it
// from somewhere else (`::__archiveUrl=`), in hardened mode too. The lock's
// one-entry-per-line form is safe to read here: `--immutable` refuses any other.
const FROM_THE_REGISTRY = [
  /^(@[^@/]+\/)?[^@/]+@npm:[0-9A-Za-z.+-]+$/,
  // Yarn's own compatibility patches, applied to a registry version.
  /^([^@]+)@patch:\1@npm%3A[0-9A-Za-z.+-]+#optional!builtin<compat\/\1>::version=[0-9A-Za-z.+-]+&hash=[0-9a-f]+$/,
];
const FROM_THIS_REPOSITORY = [
  'railroad-network-mobile@workspace:.',
  'rrn-discovery@portal:./modules/rrn-discovery::locator=railroad-network-mobile%40workspace%3A.',
];

const fromElsewhere = (lock: string) =>
  [...lock.matchAll(/^ {2}resolution: "(.+)"$/gm)]
    .map(match => match[1])
    .filter(
      resolution =>
        !FROM_THIS_REPOSITORY.includes(resolution) &&
        !FROM_THE_REGISTRY.some(form => form.test(resolution)),
    );

test('yarn.lock takes every package from the registry, by name and version', () => {
  const rebound =
    'nanoid@npm:3.3.20::__archiveUrl=https%3A%2F%2Fexample.com%2Fnanoid.tgz';

  expect(fromElsewhere(readFileSync(join(ROOT, 'yarn.lock'), 'utf8'))).toEqual(
    [],
  );
  expect(fromElsewhere(`  resolution: "${rebound}"\n`)).toEqual([rebound]);
});
