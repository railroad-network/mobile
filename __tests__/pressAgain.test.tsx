/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {describeFailure} from '../src/errors/describe';
import {
  clearAttempts,
  dismissUnseenPayments,
  unseenPayments,
} from '../src/ledger/attempts';
import {
  useCastVote,
  useCosignProposal,
  useRaiseDispute,
  useSendProposal,
  useSubmitVouch,
} from '../src/ledger/useLedger';
import {
  useCloseInquiry,
  useCloseListing,
  useCreateContract,
  useCreateListing,
  useEditListing,
  useOpenInquiry,
  useSendInquiryMessage,
  useTerminateContract,
} from '../src/marketplace/useMarketplace';
import {StationClientError} from '../src/network/StationClient';
import {noteLock} from '../src/wallet/dropped';
import type {VerifiedGovProposal, VerifiedProposal} from '../src/wallet/verifiedRecord';

let mockSignatures = 0;
const mockSign = () => {
  const id = `record-${++mockSignatures}`;
  return {id, payloadBytes: Uint8Array.from(id, c => c.charCodeAt(0)), signature: new Uint8Array()};
};
let mockStakes: unknown[] = [];
jest.mock('../src/wallet/vouch', () => ({
  createSignedVouch: async (..._args: unknown[]) => {
    mockStakes.push(_args[4]);
    const signed = mockSign();
    return {...signed, vouchId: signed.id, community: 'rrn-phase0'};
  },
}));
jest.mock('../src/wallet/inquiry', () => ({
  createSignedInquiryOpened: async () => {
    const signed = mockSign();
    return {...signed, inquiryId: signed.id};
  },
  createSignedInquiryMessage: async () => mockSign(),
  createSignedInquiryClose: async () => mockSign(),
}));
jest.mock('../src/wallet/listing', () => ({
  createSignedListing: async () => {
    const signed = mockSign();
    return {...signed, listingId: signed.id};
  },
  createSignedListingClose: async () => mockSign(),
  createSignedListingUpdate: async () => mockSign(),
}));
jest.mock('../src/wallet/contract', () => ({
  createSignedContractTermination: async () => mockSign(),
  createSignedServiceContract: async () => {
    const signed = mockSign();
    return {...signed, contractId: signed.id};
  },
}));
jest.mock('../src/wallet/governance', () => ({
  ...jest.requireActual('../src/wallet/governance'),
  createSignedVote: async () => mockSign(),
  createSignedCosign: async () => mockSign(),
}));
jest.mock('../src/wallet/dispute', () => ({createSignedDispute: async () => mockSign()}));
jest.mock('../src/wallet/proposal', () => ({
  createSendProposal: async () => ({...mockSign(), proposedAt: 1, expiresAt: 4e9, nonce: 1}),
}));

const mockClient = {
  stationAddress: 'rrn1station',
  whoami: jest.fn(async () => ({community: 'rrn-phase0'})),
  submitVouch: jest.fn(),
  submitInquiry: jest.fn(),
  myInquiries: jest.fn(),
  submitInquiryMessage: jest.fn(),
  submitListing: jest.fn(),
  submitListingClose: jest.fn(),
  submitListingUpdate: jest.fn(),
  marketplaceListing: jest.fn(),
  myListings: jest.fn(),
  submitContract: jest.fn(),
  marketplaceContracts: jest.fn(),
  submitInquiryClose: jest.fn(),
  inquiryThread: jest.fn(),
  submitContractTermination: jest.fn(),
  marketplaceContractShow: jest.fn(),
  submitVote: jest.fn(),
  submitCosign: jest.fn(),
  governanceProposal: jest.fn(),
  submitDispute: jest.fn(),
  dispute: jest.fn(),
  nextNonce: jest.fn(async () => ({nonce: 1})),
  submitSignedRecord: jest.fn(),
};
jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));

let hooks: {
  vouch: ReturnType<typeof useSubmitVouch>;
  inquire: ReturnType<typeof useOpenInquiry>;
  publish: ReturnType<typeof useCreateListing>;
  edit: ReturnType<typeof useEditListing>;
  message: ReturnType<typeof useSendInquiryMessage>;
  closeListing: ReturnType<typeof useCloseListing>;
  contract: ReturnType<typeof useCreateContract>;
  closeInquiry: ReturnType<typeof useCloseInquiry>;
  terminate: ReturnType<typeof useTerminateContract>;
  vote: ReturnType<typeof useCastVote>;
  cosign: ReturnType<typeof useCosignProposal>;
  dispute: ReturnType<typeof useRaiseDispute>;
  pay: ReturnType<typeof useSendProposal>;
};

function Probe() {
  hooks = {
    vouch: useSubmitVouch(),
    inquire: useOpenInquiry(),
    publish: useCreateListing(),
    edit: useEditListing(),
    message: useSendInquiryMessage(),
    closeListing: useCloseListing(),
    contract: useCreateContract(),
    closeInquiry: useCloseInquiry(),
    terminate: useTerminateContract(),
    vote: useCastVote(),
    cosign: useCosignProposal(),
    dispute: useRaiseDispute(),
    pay: useSendProposal(),
  };
  return null;
}

beforeAll(() => {
  act(() => {
    ReactTestRenderer.create(
      <QueryClientProvider client={new QueryClient()}>
        <Probe />
      </QueryClientProvider>,
    );
  });
});

beforeEach(() => {
  clearAttempts();
  jest.resetAllMocks();
  mockSignatures = 0;
  mockClient.whoami.mockResolvedValue({community: 'rrn-phase0'});
  mockClient.nextNonce.mockResolvedValue({nonce: 1});
});

const lost = () =>
  Object.assign(new StationClientError('unreachable', 'Aborted'), {writeAttempted: true});
const refused = (reason?: string) =>
  Object.assign(new StationClientError('method-error', 'no', -32602), {
    writeAttempted: true,
    reason,
  });

async function run<T>(write: () => Promise<T>): Promise<T> {
  let result!: T;
  await act(async () => {
    result = await write();
  });
  return result;
}
async function outcomeOf(write: () => Promise<any>): Promise<string> {
  const result = await run(write);
  return result.ok ? 'done' : result.failure.outcome;
}
const sent = (submit: jest.Mock) =>
  submit.mock.calls.map(call => String.fromCharCode(...(call[0] as Uint8Array)));

const vouch = (statement: string) => () => hooks.vouch('rrn1friend', statement);
const message = (body: string) => () =>
  hooks.message({inquiryId: 'i1', body, counterOfferCenti: null});

test('a take-back is not coloured by a yes whose reply was lost', async () => {
  mockClient.submitInquiryClose.mockRejectedValueOnce(lost()).mockRejectedValue(lost());
  await run(() =>
    hooks.closeInquiry({inquiryId: 'i1', outcome: {kind: 'agreed', finalPriceCenti: 400}}),
  );
  mockClient.submitInquiryClose.mockRejectedValue(
    refused('marketplace.inquiry.already_signed_up'),
  );
  mockClient.inquiryThread.mockResolvedValue({outcome: 'agreed', final_price_centi: 400});

  const takeBack = () =>
    hooks.closeInquiry({inquiryId: 'i1', outcome: {kind: 'declined_by_seller'}, takingBack: true});

  expect(await outcomeOf(takeBack)).toBe('refused');
});

test('leaving at once while the other side’s notice runs is seen to have worked', async () => {
  mockClient.submitContractTermination
    .mockRejectedValueOnce(lost())
    .mockRejectedValue(refused('marketplace.contract.already_terminated'));
  // The station goes on naming whoever gave notice first.
  mockClient.marketplaceContractShow.mockResolvedValue({state: 'ended', terminated_by: 'provider'});
  const leave = () => hooks.terminate({contractId: 'c1', terminatedBy: 'buyer', atOnce: true});

  await run(leave);
  expect(await outcomeOf(leave)).toBe('done');
});

test('an ordinary end that the other side made first is not reported as the member’s', async () => {
  mockClient.submitContractTermination.mockRejectedValue(
    refused('marketplace.contract.already_terminated'),
  );
  mockClient.marketplaceContractShow.mockResolvedValue({state: 'ended', terminated_by: 'provider'});

  expect(await outcomeOf(() => hooks.terminate({contractId: 'c1', terminatedBy: 'buyer'}))).toBe(
    'refused',
  );
});

describe('changing what was sent', () => {
  test('is held back once, saying the earlier one may have gone through', async () => {
    mockClient.submitInquiryMessage.mockRejectedValueOnce(lost());
    await run(message('Saturday'));

    const held: any = await run(message('Sunday'));
    expect(describeFailure(held.failure, 'message')).toBe(
      'Your earlier try may have gone through, so check for it first. This one is different and was not sent. Press again to send it.',
    );
    expect(mockSignatures).toBe(1);

    expect(await outcomeOf(message('Sunday'))).toBe('done');
    expect(sent(mockClient.submitInquiryMessage)).toEqual(['record-1', 'record-2']);
  });

  test('going back to the first wording presents the first record', async () => {
    mockClient.submitVouch.mockRejectedValueOnce(lost()).mockResolvedValue({vouchId: 'v'});
    await run(vouch('Saturday'));
    await run(vouch('Sunday'));
    await run(vouch('Sunday'));

    expect(await outcomeOf(vouch('Saturday'))).toBe('done');
    expect(sent(mockClient.submitVouch)).toEqual(['record-1', 'record-2', 'record-1']);
  });

  test('a message said again after another got through is a new one', async () => {
    mockClient.submitInquiryMessage.mockRejectedValueOnce(lost()).mockResolvedValue({});
    await run(message('5.00'));
    await run(message('6.00'));
    await run(message('6.00'));
    await run(message('5.00'));
    expect(sent(mockClient.submitInquiryMessage)).toEqual(['record-1', 'record-2', 'record-3']);
  });

  test('leaves a later refusal of it with its own reason only', async () => {
    mockClient.submitVouch.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
    await run(vouch('one'));
    await run(vouch('two'));
    expect(await outcomeOf(vouch('two'))).toBe('refused');
  });

  test('is held back while the first is still on its way', async () => {
    let answer!: () => void;
    mockClient.whoami.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          answer = () => resolve({community: 'rrn-phase0'});
        }),
    );
    mockClient.submitVouch.mockResolvedValue({vouchId: 'v'});
    await run(async () => {
      const first = vouch('one')();
      const second = await vouch('two')();
      answer();
      await first;
      expect(second).toMatchObject({ok: false, failure: {outcome: 'not-sent'}});
    });
    expect(mockSignatures).toBe(1);
  });
});

test('presses that overlap sign one record', async () => {
  mockClient.submitInquiryMessage.mockResolvedValue({});
  await run(() => Promise.all([message('hi')(), message('hi')()]));
  expect(mockSignatures).toBe(1);
  expect(mockClient.submitInquiryMessage).toHaveBeenCalledTimes(1);
});

test('a write that got through is signed afresh the next time', async () => {
  mockClient.submitInquiryMessage.mockResolvedValue({});
  await run(message('ok'));
  await run(message('ok'));
  expect(sent(mockClient.submitInquiryMessage)).toEqual(['record-1', 'record-2']);
});

test.each([
  [
    'an inquiry',
    () => hooks.inquire({listingId: 'l1', message: 'hi', offerCenti: null}),
    () => {
      mockClient.submitInquiry.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
      mockClient.myInquiries.mockResolvedValue({
        inquiries: [{inquiry_id: 'record-1', state: 'closed'}],
      });
    },
    mockClient.submitInquiry,
  ],
  [
    'a listing',
    () => hooks.publish({title: 'Eggs'} as any),
    () => {
      mockClient.submitListing.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
      mockClient.myListings.mockResolvedValue({
        listings: [{listing_id: 'record-1', state: 'closed'}],
      });
    },
    mockClient.submitListing,
  ],
] as [string, () => Promise<{ok: boolean}>, () => void, jest.Mock][])(
  '%s closed since it landed is said, and then made anew',
  async (_name, write, station, submit) => {
    station();
    await run(write);
    const told: any = await run(write);
    expect(describeFailure(told.failure, 'inquire')).toBe(
      'Your earlier try went through, and has since been closed. This one was not sent. Press again to send a new one.',
    );
    submit.mockResolvedValue({});
    expect(await outcomeOf(write)).toBe('done');
    expect(sent(submit)).toEqual(['record-1', 'record-1', 'record-2']);
  },
);

test('an inquiry agreed since it landed opens its thread', async () => {
  mockClient.submitInquiry.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
  mockClient.myInquiries.mockResolvedValue({
    inquiries: [{inquiry_id: 'record-1', state: 'closed', outcome: 'agreed'}],
  });
  const inquire = () => hooks.inquire({listingId: 'l1', message: 'hi', offerCenti: 500});
  await run(inquire);
  expect(await run(inquire)).toEqual({ok: true, inquiryId: 'record-1'});
});

test('a message still on its way is kept when another gets through', async () => {
  mockClient.submitInquiryMessage.mockRejectedValueOnce(lost());
  await run(message('one'));
  await run(message('two'));
  let lose!: () => void;
  mockClient.submitInquiryMessage.mockImplementationOnce(
    () => new Promise((_, reject) => (lose = () => reject(lost()))),
  );
  await run(async () => {
    const second = message('two')();
    await new Promise(resolve => setTimeout(resolve, 0));
    mockClient.submitInquiryMessage.mockResolvedValue({});
    await message('one')();
    lose();
    await second;
  });
  await run(message('two'));
  expect(sent(mockClient.submitInquiryMessage)).toEqual([
    'record-1',
    'record-2',
    'record-1',
    'record-2',
  ]);
});

test('a refused inquiry the station does not list stays in doubt', async () => {
  mockClient.submitInquiry.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
  mockClient.myInquiries.mockResolvedValue({inquiries: []});
  const inquire = () => hooks.inquire({listingId: 'l1', message: 'hi', offerCenti: null});
  await run(inquire);
  expect(await outcomeOf(inquire)).toBe('earlier-unknown');
});

test('a refused inquiry that cannot be looked up is not called refused', async () => {
  mockClient.submitInquiry.mockRejectedValue(refused());
  mockClient.myInquiries.mockRejectedValue(new StationClientError('unreachable', 'Aborted'));
  const inquire = () => hooks.inquire({listingId: 'l1', message: 'hi', offerCenti: null});
  expect(await outcomeOf(inquire)).toBe('unknown');
});

test('a vouch signs no stake and reports what a fake would cost', async () => {
  mockStakes = [];
  mockClient.submitVouch.mockResolvedValue({vouchId: 'v', fakeCostCenti: 50});
  expect(await run(vouch('known'))).toMatchObject({ok: true, fakeCostCenti: 50});
  expect(mockStakes).toEqual([0]);
});

test('a vouch reports the effect the station gave it', async () => {
  mockClient.submitVouch.mockResolvedValue({vouchId: 'v', effect: 'waiting'});
  expect(await run(vouch('known'))).toMatchObject({ok: true, effect: 'waiting'});
});

describe('a vouch too old for the station to take', () => {
  beforeEach(() => jest.useFakeTimers({now: 1_800_000_000_000}));
  afterEach(() => jest.useRealTimers());

  test('that the station holds is still reported as recorded', async () => {
    mockClient.submitVouch.mockRejectedValueOnce(lost()).mockResolvedValue({vouchId: 'record-1'});
    await run(vouch('known'));
    jest.advanceTimersByTime(3_600_000);
    expect(await outcomeOf(vouch('known'))).toBe('done');
    expect(sent(mockClient.submitVouch)).toEqual(['record-1', 'record-1']);
  });

  test('that the station does not hold is signed afresh', async () => {
    mockClient.submitVouch
      .mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(refused())
      .mockResolvedValue({vouchId: 'record-2'});
    await run(vouch('known'));
    jest.advanceTimersByTime(301_000);
    expect(await outcomeOf(vouch('known'))).toBe('done');
    expect(sent(mockClient.submitVouch)).toEqual(['record-1', 'record-1', 'record-2']);
  });

  test('is not signed and sent again when the member’s allowance is spent', async () => {
    mockClient.submitVouch
      .mockRejectedValueOnce(lost())
      .mockRejectedValue(
        Object.assign(new StationClientError('method-error', 'no', -32012), {
          writeAttempted: true,
          reason: 'station.write_allowance_exhausted',
          params: {retry_after_secs: 600},
        }),
      );
    await run(vouch('known'));
    jest.advanceTimersByTime(301_000);

    expect(await outcomeOf(vouch('known'))).toBe('earlier-unknown');
    expect(sent(mockClient.submitVouch)).toEqual(['record-1', 'record-1']);
  });

  test('is kept while the station could still take it', async () => {
    mockClient.submitVouch.mockRejectedValueOnce(lost()).mockRejectedValue(refused());
    await run(vouch('known'));
    jest.advanceTimersByTime(299_000);
    expect(await outcomeOf(vouch('known'))).toBe('earlier-unknown');
    expect(mockSignatures).toBe(1);
  });

  test('is kept when a read-only station refuses it', async () => {
    mockClient.submitVouch
      .mockRejectedValueOnce(lost())
      .mockRejectedValue(Object.assign(refused(), {code: -32010}));
    await run(vouch('known'));
    jest.advanceTimersByTime(3_600_000);
    expect(await outcomeOf(vouch('known'))).toBe('earlier-unknown');
    expect(mockSignatures).toBe(1);
  });
});

describe('a write the station takes once', () => {
  const proposal = {id: 'ab'.repeat(32)} as VerifiedGovProposal;
  const voted = () => refused('governance.vote.already_voted');
  const yes = () => hooks.vote(proposal, 'yes');
  const no = () => hooks.vote(proposal, 'no');

  test('a vote refused as already cast is never claimed, having no way shown', async () => {
    mockClient.submitVote.mockResolvedValueOnce(undefined);
    await run(yes);
    mockClient.submitVote.mockRejectedValueOnce(lost()).mockRejectedValue(voted());
    await run(no);
    expect(await outcomeOf(no)).toBe('earlier-unknown');
  });

  test('a vote refused after a lost try keeps the station’s reason and the doubt', async () => {
    mockClient.submitVote.mockRejectedValueOnce(lost()).mockRejectedValue(voted());
    await run(yes);
    expect(await outcomeOf(no)).toBe('earlier-unknown');
  });

  test('a way that got through drops the other one', async () => {
    mockClient.submitVote.mockRejectedValueOnce(lost()).mockResolvedValueOnce(undefined);
    await run(yes);
    await run(no);
    mockClient.submitVote.mockRejectedValue(voted());
    expect(await outcomeOf(yes)).toBe('refused');
  });

  test('a co-signature the station already lists went through', async () => {
    mockClient.submitCosign.mockRejectedValue(refused('governance.proposal.already_cosigned'));
    mockClient.governanceProposal.mockResolvedValue({cosigners: ['rrn1self']});
    expect(await outcomeOf(() => hooks.cosign(proposal))).toBe('done');
  });

  test.each([
    ['this member’s', 'rrn1self', 'done'],
    ['another party’s', 'rrn1other', 'refused'],
  ])('a dispute that is %s reads as %s', async (_whose, raiser, outcome) => {
    mockClient.submitDispute.mockRejectedValue(refused('ledger.not_confirmed'));
    mockClient.dispute.mockResolvedValue({raiser, reason: 'never came'});
    expect(await outcomeOf(() => hooks.dispute({id: 't1'} as VerifiedProposal, 'never came'))).toBe(outcome);
  });

  test.each([
    ['provider_closed', 'done'],
    ['sold_out', 'refused'],
  ])('a listing closed as %s reads as %s', async (closeReason, outcome) => {
    mockClient.submitListingClose.mockRejectedValue(refused('marketplace.lifecycle.already_closed'));
    mockClient.myListings.mockResolvedValue({
      listings: [{listing_id: 'l1', close_reason: closeReason}],
    });
    expect(await outcomeOf(() => hooks.closeListing('l1'))).toBe(outcome);
  });

  test('a contract that is already there is opened, not the one just signed', async () => {
    mockClient.submitContract.mockRejectedValue(refused('marketplace.contract.already_contracted'));
    mockClient.marketplaceContracts.mockResolvedValue({
      contracts: [{inquiry_id: 'i1', role: 'buyer', contract_id: 'earlier'}],
    });
    const result = await run(() =>
      hooks.contract({inquiryId: 'i1', listingId: 'l1', providerAddress: 'rrn1p', terms: {} as any}),
    );
    expect(result).toEqual({ok: true, contractId: 'earlier'});
  });
});

describe('a success the lock took the screen from', () => {
  async function answeredWhileLocked(submit: jest.Mock, write: () => Promise<unknown>) {
    submit.mockImplementationOnce(async () => {
      noteLock();
      return {};
    });
    await run(write);
  }

  test('is presented again by the next press', async () => {
    await answeredWhileLocked(mockClient.submitVouch, vouch('known'));
    mockClient.submitVouch.mockResolvedValue({});
    await run(vouch('known'));
    expect(sent(mockClient.submitVouch)).toEqual(['record-1', 'record-1']);
  });

  test('of a message is said by its thread, so saying it again is meant', async () => {
    await answeredWhileLocked(mockClient.submitInquiryMessage, message('yes'));
    mockClient.submitInquiryMessage.mockResolvedValue({});
    await run(message('yes'));
    expect(sent(mockClient.submitInquiryMessage)).toEqual(['record-1', 'record-2']);
  });

  test('of a payment is kept to be said on unlock', async () => {
    const pay = () => hooks.pay('rrn1qqqsyqcyq5rqwzqfzzzz', 500, undefined);
    await answeredWhileLocked(mockClient.submitSignedRecord, pay);
    expect(unseenPayments()).toMatchObject([{row: {amountCenti: -500}}]);

    dismissUnseenPayments();
    expect(unseenPayments()).toEqual([]);
  });

  test('of a payment is not said of one the member saw', async () => {
    mockClient.submitSignedRecord.mockResolvedValue({});
    await run(() => hooks.pay('rrn1qqqsyqcyq5rqwzqfzzzz', 500, undefined));
    expect(unseenPayments()).toEqual([]);
  });

  test('of a payment goes with the identity that made it', async () => {
    const pay = () => hooks.pay('rrn1qqqsyqcyq5rqwzqfzzzz', 500, undefined);
    await answeredWhileLocked(mockClient.submitSignedRecord, pay);
    clearAttempts('rrn1self');
    expect(unseenPayments()).toHaveLength(1);
    clearAttempts('rrn1other');
    expect(unseenPayments()).toEqual([]);
  });
});

test.each([
  ['stays for the same identity', 'rrn1self', ['record-1', 'record-1']],
  ['goes when another takes the phone', 'rrn1other', ['record-1', 'record-2']],
])('what was signed %s', async (_name, staying, records) => {
  mockClient.submitInquiryMessage.mockRejectedValueOnce(lost());
  await run(message('hi'));
  clearAttempts(staying);
  await run(message('hi'));
  expect(sent(mockClient.submitInquiryMessage)).toEqual(records);
});

describe('an edit to a listing', () => {
  const edit = () =>
    hooks.edit('l1', {description: 'Picked today.', expires: 'unchanged'});
  const listing = (description: string) => ({listing_id: 'l1', description});

  beforeEach(() => {
    mockClient.submitListingUpdate.mockResolvedValue({listingId: 'l1'});
    mockClient.marketplaceListing.mockResolvedValue(listing('Picked this week.'));
  });

  test('whose reply was lost is not sent again once the listing reads that way', async () => {
    mockClient.submitListingUpdate.mockRejectedValueOnce(lost());
    expect(await outcomeOf(edit)).toBe('unknown');

    mockClient.marketplaceListing.mockResolvedValue(listing('Picked today.'));
    expect(await outcomeOf(edit)).toBe('done');
    expect(mockClient.submitListingUpdate).toHaveBeenCalledTimes(1);
  });

  test('that never arrived is sent by the next press', async () => {
    mockClient.submitListingUpdate.mockRejectedValueOnce(lost());
    await run(edit);
    expect(await outcomeOf(edit)).toBe('done');
    expect(mockClient.submitListingUpdate).toHaveBeenCalledTimes(2);
  });

  test('is recognised in the form the station stores its words in', async () => {
    // U+095C is sent, and stored, as two code points.
    const words = () => hooks.edit('l1', {description: '\u095C', expires: 'unchanged'});
    mockClient.submitListingUpdate.mockRejectedValueOnce(lost());
    await run(words);

    mockClient.marketplaceListing.mockResolvedValue(listing('\u0921\u093C'));
    expect(await outcomeOf(words)).toBe('done');
    expect(mockClient.submitListingUpdate).toHaveBeenCalledTimes(1);
  });

  test('pressed twice at once is sent once', async () => {
    await run(() => Promise.all([edit(), edit()]));
    expect(mockClient.submitListingUpdate).toHaveBeenCalledTimes(1);
  });
});
