import React from 'react';
import {AppRegistry, View} from 'react-native';
import * as Keychain from 'react-native-keychain';

import {name} from '../app.json';
import {
  MAX_CHANNEL_REPLY_BYTES,
  postToStation,
} from '../src/network/stationHttp';
import {runMemberTextProbe} from './memberTextProbe';
import {runRecoveryProbe} from './recoveryProbe';
import {lockedWalletStored, runWalletProbe} from './walletProbe';

const say = line => console.log(`RRN_NET_PROBE ${line}`);

AppRegistry.registerComponent(name, () => () => <View />);

// An error thrown outside a promise ends a release build.
global.ErrorUtils.setGlobalHandler(error =>
  say(`FAIL uncaught ${error.message}`),
);

const SENT = [0, 1, 127, 128, 255];
const failed = {ok: false, kind: 'network', cause: 'failed'};
const redirected = {ok: false, kind: 'redirected'};
const empty = {ok: true, body: []};

// The native cap on an unzipped reply is 16 MiB.
const UNDER_NATIVE_CAP_MIB = 12;
const OVER_NATIVE_CAP_MIB = 17;

const CASES = [
  ['/echo', {ok: true, body: SENT}],
  ['/redirect/301', redirected],
  ['/redirect/302', redirected],
  ['/redirect/303', redirected],
  ['/redirect/307', redirected],
  ['/redirect/308', redirected],
  [`/chunked/${UNDER_NATIVE_CAP_MIB}`, {ok: false, kind: 'too-large'}],
  [`/chunked/${OVER_NATIVE_CAP_MIB}`, failed],
  [`/gzip/${OVER_NATIVE_CAP_MIB}`, failed],
  ['/gzip/400', failed],
  ['/status/999', failed],
  // Discarding the refused reply reads the bad length.
  ['/status/999/-5', failed],
  [
    '/refusal',
    {ok: false, kind: 'refused', status: 401, refusal: 'not-paired'},
  ],
  ['/cookie', empty],
  // The request after a cookie is where a stored one would be read back.
  ['/echo', {ok: true, body: SENT}],
  ['/length/-5', failed],
  ['/status/-12', failed],
  // Refused or read, as long as the app is still there.
  ['/cache-control', failed, empty],
];

async function run() {
  runMemberTextProbe(say);
  const screenLock = await Keychain.isPasscodeAuthAvailable();
  const networkCasesRan = screenLock || (await lockedWalletStored());
  for (const [path, ...accepted] of networkCasesRan ? [] : CASES) {
    const reply = await postToStation({
      // The emulator's name for the machine it runs on.
      url: `http://10.0.2.2:47611${path}`,
      contentType: 'application/octet-stream',
      body: new Uint8Array(SENT),
      timeoutMs: 30_000,
      maxReplyBytes: MAX_CHANNEL_REPLY_BYTES,
    });
    const got = JSON.stringify(
      reply.ok ? {ok: true, body: Array.from(reply.body)} : reply,
    );
    say(
      accepted.some(expected => got === JSON.stringify(expected))
        ? `PASS ${path}`
        : `FAIL ${path} got ${got}`,
    );
  }
  if (!networkCasesRan) {
    await runRecoveryProbe(say);
  }
  await runWalletProbe(say, screenLock);
  say('DONE');
}

run().catch(error => say(`FAIL ${error.message}`));
