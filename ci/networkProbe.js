import React from 'react';
import {AppRegistry, View} from 'react-native';

import {name} from '../app.json';
import {
  MAX_CHANNEL_REPLY_BYTES,
  postToStation,
} from '../src/network/stationHttp';

const say = line => console.log(`RRN_NET_PROBE ${line}`);

AppRegistry.registerComponent(name, () => () => <View />);

// An error thrown outside a promise ends a release build.
global.ErrorUtils.setGlobalHandler(error =>
  say(`FAIL uncaught ${error.message}`),
);

const SENT = [0, 1, 127, 128, 255];
const failed = {ok: false, kind: 'network', cause: 'failed'};
const redirected = {ok: false, kind: 'redirected'};

// The native cap on an unzipped reply is 16 MiB.
const UNDER_NATIVE_CAP_MIB = 12;
const OVER_NATIVE_CAP_MIB = 32;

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
  [
    '/refusal',
    {ok: false, kind: 'refused', status: 401, refusal: 'not-paired'},
  ],
];

async function run() {
  for (const [path, expected] of CASES) {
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
      got === JSON.stringify(expected)
        ? `PASS ${path}`
        : `FAIL ${path} got ${got}`,
    );
  }
  say('DONE');
}

run().catch(error => say(`FAIL ${error.message}`));
