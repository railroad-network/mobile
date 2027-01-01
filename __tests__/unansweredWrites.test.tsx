/**
 * @format
 *
 * Vouches, listings, inquiries and messages are signed anew on every try, so
 * one that may have landed stays in doubt until the same thing gets through.
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {describeFailure} from '../src/errors/describe';
import {clearAttempts} from '../src/ledger/attempts';
import {useSubmitVouch} from '../src/ledger/useLedger';
import {
  useCreateListing,
  useOpenInquiry,
  useSendInquiryMessage,
} from '../src/marketplace/useMarketplace';
import {StationClientError} from '../src/network/StationClient';
import type {ListingDraft} from '../src/wallet/listing';

const mockClient = {
  stationAddress: 'rrn1station',
  whoami: jest.fn(async () => ({community: 'northern-forest'})),
  submitVouch: jest.fn(),
  submitListing: jest.fn(),
  submitInquiry: jest.fn(),
  submitInquiryMessage: jest.fn(),
};

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));
jest.mock('../src/wallet/WalletSession', () => ({
  useWalletSession: () => ({wallet: {address: 'rrn1self'}}),
}));
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));
const mockSaveNickname = jest.fn(async () => {});
jest.mock('../src/wallet/vouchNicknames', () => ({
  saveVouchNickname: () => mockSaveNickname(),
}));

const mockSigned = {
  payloadBytes: new Uint8Array(),
  signature: new Uint8Array(),
};
jest.mock('../src/wallet/vouch', () => ({
  createSignedVouch: async () => mockSigned,
}));
jest.mock('../src/wallet/listing', () => ({
  createSignedListing: async () => mockSigned,
}));
jest.mock('../src/wallet/inquiry', () => ({
  createSignedInquiryOpened: async () => mockSigned,
  createSignedInquiryMessage: async () => mockSigned,
}));

let hooks: {
  vouch: ReturnType<typeof useSubmitVouch>;
  publish: ReturnType<typeof useCreateListing>;
  inquire: ReturnType<typeof useOpenInquiry>;
  message: ReturnType<typeof useSendInquiryMessage>;
};

function Probe() {
  hooks = {
    vouch: useSubmitVouch(),
    publish: useCreateListing(),
    inquire: useOpenInquiry(),
    message: useSendInquiryMessage(),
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

const lost = () =>
  Object.assign(new StationClientError('unreachable', 'Aborted'), {
    writeAttempted: true,
  });
const offline = () => new StationClientError('unreachable', 'Aborted');
const refused = () =>
  Object.assign(new StationClientError('method-error', 'no', -32602), {
    writeAttempted: true,
  });

const draft = (title: string) => ({title} as ListingDraft);

type Write = (what: string) => Promise<unknown>;
const writes: [string, keyof typeof mockClient, Write][] = [
  ['a vouch', 'submitVouch', who => hooks.vouch(who, 'I know them', 0)],
  ['a listing', 'submitListing', title => hooks.publish(draft(title))],
  [
    'an inquiry',
    'submitInquiry',
    listingId => hooks.inquire({listingId, message: 'hi', offerCenti: null}),
  ],
  [
    'a message',
    'submitInquiryMessage',
    body => hooks.message({inquiryId: 'i1', body, counterOfferCenti: null}),
  ],
];

describe.each(writes)('%s', (_name, method, write) => {
  const submit = mockClient[method] as jest.Mock;
  const outcomeOf = async (what: string) => {
    let result: any;
    await act(async () => {
      result = await write(what);
    });
    return result.ok ? 'done' : result.failure.outcome;
  };

  beforeEach(() => {
    clearAttempts();
    submit.mockReset().mockResolvedValue({
      vouchId: 'v',
      listingId: 'l',
      inquiryId: 'i',
    });
  });

  test('stays in doubt when a later try fails', async () => {
    submit.mockRejectedValueOnce(lost());
    expect(await outcomeOf('one')).toBe('unknown');
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('earlier-unknown');
    submit.mockRejectedValueOnce(refused());
    expect(await outcomeOf('one')).toBe('earlier-unknown');
  });

  test('gives the latest try’s own reason alongside the doubt', async () => {
    submit.mockRejectedValueOnce(
      Object.assign(
        new StationClientError('unreachable', '', undefined, 'busy', 503),
        {writeAttempted: true},
      ),
    );
    await outcomeOf('one');
    submit.mockRejectedValueOnce(offline());
    let result: any;
    await act(async () => {
      result = await write('one');
    });
    expect(describeFailure(result.failure, 'vouch')).toBe(
      'Couldn’t reach your station. Connect to it and try again. Your earlier try may have gone through, so check for it first.',
    );
  });

  test('says nothing about a different one', async () => {
    submit.mockRejectedValueOnce(lost());
    await outcomeOf('one');
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('two')).toBe('not-sent');
  });

  test('stays in doubt when the same identity is restored', async () => {
    submit.mockRejectedValueOnce(lost());
    await outcomeOf('one');
    clearAttempts('rrn1self');
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('earlier-unknown');
  });

  test('is forgotten when another identity takes the phone', async () => {
    submit.mockRejectedValueOnce(lost());
    await outcomeOf('one');
    clearAttempts('rrn1other');
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('not-sent');
  });

  /** Starts a try the station has not answered, and returns how to answer it. */
  async function unanswered() {
    let lose!: () => void;
    let accept!: () => void;
    submit.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          lose = () => reject(lost());
          accept = () => resolve({vouchId: 'v', listingId: 'l', inquiryId: 'i'});
        }),
    );
    let done!: Promise<unknown>;
    await act(async () => {
      done = write('one');
    });
    const answered = (answer: () => void) =>
      act(async () => {
        answer();
        await done;
      });
    return {lose: () => answered(lose), accept: () => answered(accept)};
  }

  test('a reply lost after its wallet was dropped puts nothing in doubt', async () => {
    const dropped = await unanswered();
    clearAttempts('rrn1other');
    await dropped.lose();
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('not-sent');
  });

  test('a success after its wallet was dropped settles nothing', async () => {
    const dropped = await unanswered();
    clearAttempts('rrn1other');
    submit.mockRejectedValueOnce(lost());
    await outcomeOf('one');
    await dropped.accept();
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('earlier-unknown');
  });

  test('is settled by a try that gets through', async () => {
    submit.mockRejectedValueOnce(lost());
    await outcomeOf('one');
    expect(await outcomeOf('one')).toBe('done');
    submit.mockRejectedValueOnce(offline());
    expect(await outcomeOf('one')).toBe('not-sent');
  });
});

test('a vouch with no name typed leaves the saved one alone', async () => {
  clearAttempts();
  mockSaveNickname.mockClear();
  mockClient.submitVouch.mockReset().mockResolvedValue({vouchId: 'v'});
  await act(async () => {
    await hooks.vouch('rrn1someone', 'again', 0, '');
  });
  expect(mockSaveNickname).not.toHaveBeenCalled();
});

test('a vouch answered after its wallet was dropped stores no nickname', async () => {
  clearAttempts();
  let accept!: () => void;
  mockClient.submitVouch.mockReset().mockImplementationOnce(
    () =>
      new Promise(resolve => {
        accept = () => resolve({vouchId: 'v'});
      }),
  );
  let done!: Promise<unknown>;
  await act(async () => {
    done = hooks.vouch('rrn1friend', 'I know them', 0, 'Sam');
  });

  clearAttempts('rrn1other');
  await act(async () => {
    accept();
    await done;
  });

  expect(mockSaveNickname).not.toHaveBeenCalled();
});
