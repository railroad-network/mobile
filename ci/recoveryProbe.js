import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';
import {
  decodeRequestQr,
  encodeResponseQr,
} from '../src/wallet/recoveryCeremony';
import {maxResponses, RecoverySession} from '../src/wallet/recoveryRequester';
import {Wallet} from '../src/wallet/Wallet';

function check(holds, otherwise) {
  if (!holds) {
    throw new Error(otherwise);
  }
}

function identity() {
  return Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());
}

const THRESHOLD = 2;

async function piecesOfNewSplit(owner, holders) {
  const made = await owner.createRecoveryPackage(
    holders.map(holder => holder.address),
    THRESHOLD,
  );
  return holders.map((_holder, i) => made.shardPayload(i));
}

async function answer(session, holder, piece) {
  const response = await holder.respondToRecovery(
    piece,
    decodeRequestQr(session.requestQr()),
  );
  return session.addResponseQr(encodeResponseQr(response));
}

// No two of these belong together, so a search has to try every set of them.
async function answerFromUnrelatedSplits(session, owner, holders) {
  for (const [i, holder] of holders.entries()) {
    const pieces = await piecesOfNewSplit(owner, holders);
    await answer(session, holder, pieces[i]);
  }
}

const TICK_MS = 5;

/** Runs `work`, watching whether a timer keeps firing on this thread. */
async function timed(work) {
  const started = Date.now();
  let last = started;
  let ticks = 0;
  let longestGap = 0;
  const tick = () => {
    const now = Date.now();
    longestGap = Math.max(longestGap, now - last);
    last = now;
  };
  const timer = setInterval(() => {
    ticks += 1;
    tick();
  }, TICK_MS);
  try {
    const result = await work();
    tick();
    return {result, took: Date.now() - started, ticks, longestGap};
  } finally {
    clearInterval(timer);
  }
}

const CASES = [
  [
    'a piece from an earlier split does not stop two current ones',
    async () => {
      const owner = identity();
      const holders = [identity(), identity(), identity()];
      const earlier = await piecesOfNewSplit(owner, holders);
      const current = await piecesOfNewSplit(owner, holders);
      const session = RecoverySession.begin(owner.address);

      await answer(session, holders[0], earlier[0]);
      await answer(session, holders[1], current[1]);
      check(
        (await session.reconstruct()).kind === 'need-more',
        'one wrong and one current piece were not reported as too few',
      );
      await answer(session, holders[2], current[2]);
      const result = await session.reconstruct();
      check(result.kind === 'recovered', 'the identity was not rebuilt');
      check(result.wallet.address === owner.address, 'the wrong identity');
      check(result.leftOut, 'the earlier piece was not reported left out');
    },
  ],
  [
    'pieces that all fit leave none out',
    async () => {
      const owner = identity();
      const holders = [identity(), identity()];
      const pieces = await piecesOfNewSplit(owner, holders);
      const session = RecoverySession.begin(owner.address);

      await answer(session, holders[0], pieces[0]);
      await answer(session, holders[1], pieces[1]);
      const result = await session.reconstruct();
      check(result.kind === 'recovered', 'the identity was not rebuilt');
      check(!result.leftOut, 'a piece was reported left out');
    },
  ],
  [
    'a full request is searched without holding the JS thread',
    async say => {
      const owner = identity();
      const holders = Array.from({length: maxResponses()}, identity);
      const session = RecoverySession.begin(owner.address);
      await answerFromUnrelatedSplits(session, owner, holders);
      check(session.responses === maxResponses(), 'not every piece was held');

      const {result, took, ticks, longestGap} = await timed(() =>
        session.reconstruct(),
      );
      say(
        `TIME recovery: worst case ${took} ms, ${ticks} timer ticks, longest gap ${longestGap} ms`,
      );
      check(result.kind === 'need-more', 'pieces that fit nothing rebuilt it');
      check(ticks > 1 && longestGap < took / 2, 'the search held the timer');

      const oneMore = await piecesOfNewSplit(owner, holders);
      const refused = await answer(session, holders[0], oneMore[0]);
      check(
        refused.kind === 'full' && session.responses === maxResponses(),
        'a piece past the limit was not refused as one too many',
      );
    },
  ],
];

export async function runRecoveryProbe(say) {
  registerNativeRrnCryptoFfi();
  for (const [name, run] of CASES) {
    try {
      await run(say);
      say(`PASS recovery: ${name}`);
    } catch (error) {
      say(`FAIL recovery: ${name}: ${error.message}`);
    }
  }
}
