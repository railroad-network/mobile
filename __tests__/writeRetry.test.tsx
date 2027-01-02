/**
 * @format
 *
 * A write whose reply is lost, then pressed again. The fake station keeps what
 * it admits and answers a repeat the way the station does: a proposal it holds
 * is a duplicate, a confirmed proposal is no longer open to confirmation.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {describeFailure} from '../src/errors/describe';
import type {Action} from '../src/errors/copy';
import type {Failure} from '../src/errors/failure';
import {clearAttempts, isConfirmationUnanswered} from '../src/ledger/attempts';
import {useConfirmProposal, useSendProposal, useSettleAgreement} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';
import type {StationRefusal} from '../src/network/stationHttp';
import type {VerifiedProposal} from '../src/wallet/verifiedRecord';

let mockPaired = true;

const mockDecode = (bytes: Uint8Array) => JSON.parse(String.fromCharCode(...bytes));
const mockEncode = (value: unknown) =>
  Uint8Array.from(JSON.stringify(value), c => c.charCodeAt(0));

const mockStation = {
  stationAddress: '',
  payments: new Map<string, number>(),
  confirmations: new Map<string, string>(),
  submitted: [] as string[],
  down: false,
  loseReplies: 0,
  loseRequests: 0,
  refusal: null as string | null,
  lost: null as Error | null,
  turnAway: null as Error | null,

  async nextNonce() {
    this.reach();
    return {nonce: this.payments.size + 1};
  },

  async submitSignedRecord(method: string, _field: string, payload: Uint8Array) {
    this.reach();
    const bytes = String.fromCharCode(...payload);
    this.submitted.push(bytes);
    if (this.loseRequests > 0) {
      this.loseRequests--;
      throw new StationClientError('unreachable', 'Aborted');
    }
    if (this.turnAway !== null) {
      throw this.turnAway;
    }
    const record = mockDecode(payload);
    if (this.refusal !== null) {
      throw new StationClientError('method-error', this.refusal, -32602);
    }
    if (method === 'submit_proposal') {
      if (this.payments.has(record.id)) {
        throw new StationClientError('method-error', 'duplicate proposal', -32602);
      }
      if (record.nonce !== this.payments.size + 1) {
        throw new StationClientError('method-error', 'bad nonce for sender', -32602);
      }
      this.payments.set(record.id, record.amountCenti);
    } else {
      if (this.confirmations.has(record.proposalId)) {
        throw new StationClientError('method-error', 'not in proposed state', -32602);
      }
      this.confirmations.set(record.proposalId, bytes);
    }
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw this.lost ?? new StationClientError('unreachable', 'Aborted');
    }
    return {};
  },

  async signedRecord(id: string) {
    this.reach();
    if (!this.payments.has(id)) {
      throw new StationClientError('method-error', 'no servable record with that id', -32602);
    }
    return {};
  },

  async transactions() {
    this.reach();
    return {
      transactions: [...this.confirmations.keys()].map(id => ({id, state: 'confirmed'})),
    };
  },

  reach() {
    if (this.down) {
      throw new StationClientError('unreachable', 'Network request failed');
    }
  },
};

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => (mockPaired ? mockStation : null),
}));

jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1member'}}),
}));

let mockSignatures = 0;

jest.mock('../src/wallet/proposal', () => ({
  createSendProposal: async (
    _wallet: unknown,
    receiverAddress: string,
    amountCenti: number,
    memo: string | undefined,
    envelope: {nonce: number; proposedAt: number; expiresAt: number},
  ) => {
    const id = `tx-${++mockSignatures}`;
    return {
      id,
      memo,
      ...envelope,
      payloadBytes: mockEncode({id, receiverAddress, amountCenti, ...envelope}),
      signature: new Uint8Array(),
    };
  },
}));

jest.mock('../src/wallet/confirmation', () => ({
  createConfirmation: async (_wallet: unknown, proposalId: string, confirmedAt: number) => ({
    payloadBytes: mockEncode({proposalId, confirmedAt, signing: ++mockSignatures}),
    signature: new Uint8Array(),
  }),
}));

jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

const said = <T extends object>(result: T, action: Action) => {
  const {failure, ...rest} = result as T & {failure?: Failure};
  return failure === undefined
    ? rest
    : {...rest, outcome: failure.outcome, sentence: describeFailure(failure, action)};
};

let sendHook: ReturnType<typeof useSendProposal>;
let settleHook: ReturnType<typeof useSettleAgreement>;
let confirmHook: ReturnType<typeof useConfirmProposal>;

const send = async (...args: Parameters<typeof sendHook>): Promise<any> =>
  said(await sendHook(...args), 'pay');
const settle = async (...args: Parameters<typeof settleHook>): Promise<any> =>
  said(await settleHook(...args), 'pay');
const confirm = async (...args: Parameters<typeof confirmHook>): Promise<any> =>
  said(await confirmHook(...args), 'confirm');

let tree: ReactTestRenderer.ReactTestRenderer;
let queries: QueryClient;

const app = () => (
  <QueryClientProvider client={queries}>
    <Probe />
  </QueryClientProvider>
);

function Probe() {
  sendHook = useSendProposal();
  settleHook = useSettleAgreement();
  confirmHook = useConfirmProposal();
  return null;
}

let stations = 0;

let signedBefore = 0;

beforeEach(() => {
  signedBefore = mockSignatures;
  mockStation.stationAddress = `rrn1station${++stations}`;
  mockStation.payments.clear();
  mockStation.confirmations.clear();
  mockStation.submitted = [];
  mockStation.down = false;
  mockStation.loseReplies = 0;
  mockStation.loseRequests = 0;
  mockStation.refusal = null;
  mockStation.lost = null;
  mockStation.turnAway = null;
  mockPaired = true;
  queries = new QueryClient();
  act(() => {
    tree = ReactTestRenderer.create(app());
  });
});

const pay = () => send('rrn1maria', 500, 'grain');

function incoming(): VerifiedProposal {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: `incoming-${stations}`,
    sender: 'rrn1maria',
    receiver: 'rrn1member',
    amountCenti: 500,
    effectiveTier: 1,
    nonce: 1,
    proposedAt: now - 60,
    expiresAt: now + 3600,
  } as VerifiedProposal;
}

test('pressing again after a lost reply makes one payment', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    expect(await pay()).toMatchObject({ok: false});
    expect(await pay()).toMatchObject({ok: true});
  });
  expect(mockStation.payments.size).toBe(1);
  expect(new Set(mockStation.submitted).size).toBe(1);
});

test('pressing again after a lost payment request makes one request', async () => {
  const request = () =>
    settle({
      inquiryId: 'aabbccdd00',
      listingTitle: 'Repairs',
      providerAddress: 'rrn1maria',
      amountCenti: -500,
      listingIdHex: 'ab',
    });
  mockStation.loseReplies = 1;
  await act(async () => {
    expect(await request()).toMatchObject({ok: false});
    expect(await request()).toMatchObject({ok: true});
  });
  expect(mockStation.payments.size).toBe(1);
});

test('pressing again after a lost confirmation reply reports the confirmation', async () => {
  const proposal = incoming();
  mockStation.loseReplies = 1;
  await act(async () => {
    expect(await confirm(proposal)).toMatchObject({ok: false});
    expect(await confirm(proposal)).toMatchObject({ok: true});
  });
  expect(new Set(mockStation.submitted).size).toBe(1);
});

test('a payment that never arrived is sent by the next press', async () => {
  mockStation.loseRequests = 1;
  await act(async () => {
    expect(await pay()).toMatchObject({ok: false, outcome: 'unknown'});
    expect(await pay()).toMatchObject({ok: true, repeat: true});
  });
  expect(mockStation.payments.size).toBe(1);
  expect(new Set(mockStation.submitted).size).toBe(1);
});

test('nothing is signed or sent while the station cannot be reached', async () => {
  mockStation.down = true;
  await act(async () => {
    expect(await pay()).toMatchObject({ok: false, outcome: 'not-sent'});
  });
  expect(mockStation.submitted).toEqual([]);
});

test('a refusal is reported as one, and the next press signs afresh', async () => {
  mockStation.refusal = 'below the debt floor';
  await act(async () => {
    expect(await pay()).toEqual({
      ok: false,
      outcome: 'refused',
      sentence: 'Couldn’t send. Your station refused it.',
    });
    mockStation.refusal = null;
    expect(await pay()).toMatchObject({ok: true, repeat: false});
  });
  expect(new Set(mockStation.submitted).size).toBe(2);
});

test('a refusal the station cannot be asked about stays unanswered', async () => {
  mockStation.refusal = 'duplicate proposal';
  const asked = jest
    .spyOn(mockStation, 'signedRecord')
    .mockRejectedValueOnce(new StationClientError('unreachable', 'Aborted'));
  await act(async () => {
    expect(await pay()).toMatchObject({ok: false, outcome: 'unknown'});
  });
  asked.mockRestore();
});

test('a changed payment waits for the earlier one to be settled', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    await pay();
    mockStation.down = true;
    expect(await send('rrn1maria', 700, 'grain')).toMatchObject({
      ok: false,
      outcome: 'earlier-unknown',
    });
    mockStation.down = false;
    expect(await send('rrn1maria', 700, 'grain')).toMatchObject({
      ok: false,
      outcome: 'earlier-payment',
    });
  });
  expect([...mockStation.payments.values()]).toEqual([500]);

  await act(async () => {
    expect(await send('rrn1maria', 700, 'grain')).toMatchObject({ok: true});
  });
  expect([...mockStation.payments.values()]).toEqual([500, 700]);
});

test('a changed payment replaces an earlier one that never arrived', async () => {
  mockStation.loseRequests = 1;
  await act(async () => {
    await pay();
    expect(await send('rrn1maria', 700, 'grain')).toMatchObject({ok: true, repeat: false});
  });
  expect([...mockStation.payments.values()]).toEqual([700]);
});

const firstPress = async () => {
  const result = await pay();
  if (result.ok || result.unanswered === undefined) {
    throw new Error('expected an unanswered payment');
  }
  return result.unanswered;
};

test('checking on a payment another screen has settled does not pay again', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    const checking = await firstPress();
    expect(await send('rrn1sam', 900, 'eggs')).toMatchObject({outcome: 'earlier-payment'});
    expect(await send('rrn1maria', 500, 'grain', checking)).toMatchObject({ok: true, repeat: true});
  });
  expect([...mockStation.payments.values()]).toEqual([500]);
});

test('checking after a change of station signs nothing', async () => {
  mockStation.loseReplies = 1;
  let checking!: Awaited<ReturnType<typeof firstPress>>;
  await act(async () => {
    checking = await firstPress();
  });
  mockStation.stationAddress = 'rrn1elsewhere';
  await act(async () => {
    expect(await send('rrn1maria', 500, 'grain', checking)).toMatchObject({
      ok: false,
      outcome: 'other-station',
    });
  });
  expect(mockStation.submitted).toHaveLength(1);
});

test('presses that overlap send one record', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    const [first, second, other] = await Promise.all([pay(), pay(), send('rrn1sam', 900, 'eggs')]);
    expect(second).toEqual(first);
    expect(other).toMatchObject({ok: false, outcome: 'still-sending'});
    expect(await pay()).toMatchObject({ok: true});
  });
  expect(mockStation.payments.size).toBe(1);
  expect(new Set(mockStation.submitted).size).toBe(1);
});

test('a confirmation is not signed while the station cannot be reached', async () => {
  mockStation.down = true;
  await act(async () => {
    expect(await confirm(incoming())).toMatchObject({ok: false, outcome: 'not-sent'});
  });
  expect(mockStation.submitted).toEqual([]);
  expect(mockSignatures).toBe(signedBefore);
});

describe('a day later', () => {
  const later = () => jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 25 * 3600 * 1000);

  afterEach(() => jest.restoreAllMocks());

  test('an unanswered payment that arrived is reported, not sent again', async () => {
    mockStation.loseReplies = 1;
    await act(async () => {
      await pay();
      later();
      expect(await pay()).toMatchObject({ok: false, outcome: 'earlier-payment'});
    });
    expect(mockStation.payments.size).toBe(1);
  });

  test('an unanswered confirmation is still presented as it was signed', async () => {
    const proposal = incoming();
    mockStation.loseReplies = 1;
    await act(async () => {
      await confirm(proposal);
      later();
      expect(await confirm(proposal)).toEqual({ok: true});
    });
    expect(new Set(mockStation.submitted).size).toBe(1);
  });
});

const httpError = (status: number, refusal: StationRefusal | null) =>
  new StationClientError(
    status === 401 ? 'unauthenticated' : 'rejected',
    `refused with ${status}`,
    undefined,
    refusal,
    status,
  );

test.each([
  ['busy', httpError(503, 'busy')],
  ['rate-limited', httpError(429, 'busy')],
  ['replayed', httpError(401, 'replayed')],
  ['nameless 401', httpError(401, null)],
  ['too-large', new StationClientError('too-large', 'too large')],
  ['unverifiable', new StationClientError('unverified', 'bad signature')],
])('a %s reply to a write that landed leaves it unanswered', async (_name, reply) => {
  mockStation.loseReplies = 1;
  mockStation.lost = reply;
  await act(async () => {
    expect(await pay()).toMatchObject({ok: false, outcome: 'unknown'});
    expect(await pay()).toMatchObject({ok: true, repeat: true});
  });
  expect(mockStation.payments.size).toBe(1);
});

test('a send the station turns away is not sent, and keeps its bytes', async () => {
  mockStation.turnAway = httpError(401, 'clock-skew');
  await act(async () => {
    expect(await pay()).toEqual({
      ok: false,
      outcome: 'not-sent',
      sentence: 'One of the two clocks is wrong: this phone’s and the station’s are more than five minutes apart. Check the date and time on this phone. If they’re right, ask whoever runs your station.',
    });
    mockStation.turnAway = null;
    expect(await pay()).toMatchObject({ok: true, repeat: false});
  });
  expect(new Set(mockStation.submitted).size).toBe(1);
});

test('a turned-away check does not settle the earlier try', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    await pay();
    mockStation.turnAway = httpError(401, 'clock-skew');
    expect(await pay()).toMatchObject({
      ok: false,
      outcome: 'unknown',
      sentence:
        'One of the two clocks is wrong: this phone’s and the station’s are more than five minutes apart. Check the date and time on this phone. If they’re right, ask whoever runs your station. This may already have gone through.',
    });
  });
});

test('a turned-away confirmation is not held as unanswered', async () => {
  const proposal = incoming();
  mockStation.turnAway = httpError(400, null);
  await act(async () => {
    expect(await confirm(proposal)).toMatchObject({ok: false, outcome: 'not-sent'});
  });
  expect(isConfirmationUnanswered(proposal.id)).toBe(false);
});

test('losing the station after a lost reply does not read as not sent', async () => {
  const proposal = incoming();
  let checking!: Awaited<ReturnType<typeof firstPress>>;
  mockStation.loseReplies = 2;
  await act(async () => {
    checking = await firstPress();
    await confirm(proposal);
  });
  mockPaired = false;
  act(() => tree.update(app()));
  await act(async () => {
    expect(await send('rrn1maria', 500, 'grain', checking)).toMatchObject({
      outcome: 'earlier-unknown',
      unanswered: checking,
    });
    // Also with no handle, as after the screen was cleared.
    expect(await pay()).toMatchObject({outcome: 'earlier-unknown'});
    expect(await confirm(proposal)).toMatchObject({outcome: 'unknown'});
  });
});

test('a busy answer about the earlier payment is worded as busy', async () => {
  mockStation.loseReplies = 1;
  await act(async () => {
    await pay();
    const asked = jest
      .spyOn(mockStation, 'signedRecord')
      .mockRejectedValueOnce(
        new StationClientError('unreachable', 'Station busy.', undefined, 'busy', 503),
      );
    expect(await send('rrn1maria', 700, 'grain')).toMatchObject({
      sentence:
        'The station is busy or restarting. Try again in a moment. Your earlier payment may still go through, so this one was not sent.',
    });
    asked.mockRestore();
  });
});

describe('a write whose wallet leaves the phone', () => {
  const GONE = 'The wallet this came from is no longer on this phone.';

  /** Holds the station's next `method`: says when it is reached, and lets it go. */
  function held(method: 'nextNonce' | 'transactions' | 'submitSignedRecord') {
    let release!: () => void;
    let reach!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const reached = new Promise<void>(resolve => {
      reach = resolve;
    });
    const real = mockStation[method] as (...args: unknown[]) => Promise<unknown>;
    const spy = jest.spyOn(mockStation, method).mockImplementationOnce(async function (
      ...args: unknown[]
    ) {
      reach();
      await gate;
      spy.mockRestore();
      return real.apply(mockStation, args) as never;
    });
    return {reached, release};
  }

  test.each([
    ['payment', 'nextNonce', () => pay(), 'not-sent', `${GONE} It was not sent.`, 0],
    ['payment', 'submitSignedRecord', () => pay(), 'unknown', `${GONE} This may already have gone through.`, 1],
    ['confirmation', 'transactions', () => confirm(incoming()), 'not-sent', `${GONE} It was not sent.`, 0],
    [
      'confirmation',
      'submitSignedRecord',
      () => confirm(incoming()),
      'unknown',
      `${GONE} Your confirmation may already have gone through.`,
      1,
    ],
  ] as const)('a %s held at %s', async (_, method, write, outcome, sentence, submitted) => {
    const station = held(method);
    await act(async () => {
      const result = write();
      await station.reached;
      clearAttempts('rrn1other');
      station.release();
      expect(await result).toMatchObject({ok: false, outcome, sentence});
    });
    expect(mockStation.submitted).toHaveLength(submitted);
  });
});
