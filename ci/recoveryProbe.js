import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {registerNativeRrnCryptoFfi} from '../src/crypto/registerNativeFfi';
import {
  decodeRequestQr,
  encodeResponseQr,
} from '../src/wallet/recoveryCeremony';
import {MAX_RESPONSES, RecoverySession} from '../src/wallet/recoveryRequester';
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
        session.reconstruct().kind === 'need-more',
        'one wrong and one current piece rebuilt something',
      );
      await answer(session, holders[2], current[2]);
      const result = session.reconstruct();
      check(result.kind === 'recovered', 'the identity was not rebuilt');
      check(result.wallet.address === owner.address, 'the wrong identity');
    },
  ],
  [
    'a full request of pieces that fit nothing is refused',
    async say => {
      const owner = identity();
      const holders = Array.from({length: MAX_RESPONSES}, identity);
      const session = RecoverySession.begin(owner.address);
      await answerFromUnrelatedSplits(session, owner, holders);
      check(session.responses === MAX_RESPONSES, 'not every piece was held');

      const started = Date.now();
      const result = session.reconstruct();
      say(`TIME recovery: worst case ${Date.now() - started} ms`);
      check(result.kind === 'need-more', 'pieces that fit nothing rebuilt it');

      const oneMore = await piecesOfNewSplit(owner, holders);
      const refused = await answer(session, holders[0], oneMore[0]);
      check(
        refused.kind !== 'added' && session.responses === MAX_RESPONSES,
        'a piece past the limit was taken',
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
