import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {
  RecordOpenError,
  registerRrnCryptoFfi,
  type RrnCryptoFfi,
  type VerifiedRecord,
} from '../src/crypto/ffi';
import {
  useCastEquivocationBallot,
  useConfirmProposal,
  useReseatEquivocation,
  ledgerKeys,
  useVerifiedProposal,
} from '../src/ledger/useLedger';
import {StationClientError} from '../src/network/StationClient';
import {
  RecordUnverifiedError,
  type VerifiedEquivocation,
  type VerifiedProposal,
} from '../src/wallet/verifiedRecord';
jest.mock('../src/diagnostics/crashLog', () => ({recordError: jest.fn()}));


const mockWalletSign = jest.fn();
const STATION_KEY = new Uint8Array(32).fill(0x55);
const mockClient = {
  stationAddress: 'rrn1station',
  stationKey: {toBytes: () => STATION_KEY},
  submitSignedRecord: jest.fn(),
  signedRecord: jest.fn(),
  submitEquivocationBallot: jest.fn(),
  submitEquivocationReseat: jest.fn(),
};

const mockSigned = {payloadBytes: new Uint8Array([7]), signature: new Uint8Array([8])};
jest.mock('../src/wallet/dispute', () => ({
  ...jest.requireActual('../src/wallet/dispute'),
  createSignedEquivocationBallot: jest.fn(async () => mockSigned),
  createSignedEquivocationReseat: jest.fn(async () => mockSigned),
}));
const dispute = jest.requireMock('../src/wallet/dispute');

jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1self', sign: mockWalletSign}}),
}));

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));

function proposal(overrides: Partial<VerifiedProposal>): VerifiedProposal {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: 'ab'.repeat(32),
    sender: 'rrn1maria',
    receiver: 'rrn1self',
    amountCenti: -2000,
    effectiveTier: 1,
    nonce: 1,
    proposedAt: now - 60,
    expiresAt: now + 3600,
    ...overrides,
  } as VerifiedProposal;
}

function renderHook<T>(hook: () => T): T {
  let value!: T;
  function Probe() {
    value = hook();
    return null;
  }
  act(() => {
    ReactTestRenderer.create(
      React.createElement(
        QueryClientProvider,
        {client: new QueryClient()},
        React.createElement(Probe),
      ),
    );
  });
  return value;
}

const renderConfirm = () => renderHook(useConfirmProposal);

test('a proposal not addressed to this member is refused before signing', async () => {
  const result = await renderConfirm()(proposal({receiver: 'rrn1someoneelse'}));
  expect(result).toMatchObject({
    ok: false,
    failure: {outcome: 'not-sent', cause: {from: 'record', problem: 'not-addressed-to-you'}},
  });
  expect(mockWalletSign).not.toHaveBeenCalled();
  expect(mockClient.submitSignedRecord).not.toHaveBeenCalled();
});

test('an expired proposal is refused before signing', async () => {
  const now = Math.floor(Date.now() / 1000);
  const result = await renderConfirm()(proposal({expiresAt: now - 301}));
  expect(result).toMatchObject({
    ok: false,
    failure: {outcome: 'not-sent', cause: {from: 'record', problem: 'expired'}},
  });
  expect(mockWalletSign).not.toHaveBeenCalled();
  expect(mockClient.submitSignedRecord).not.toHaveBeenCalled();
});

const ID = 'ab'.repeat(32);
const ENVELOPE = {
  kind: 'rrn.tx.proposal',
  body_hex: 'a1',
  signer_hex: 'b2',
  signature_hex: 'c3',
  seq: 1,
};
const mockOpen = jest.fn<VerifiedRecord, unknown[]>();
registerRrnCryptoFfi({signedRecordOpen: mockOpen} as unknown as RrnCryptoFfi);

async function readVerified(): Promise<ReturnType<typeof useVerifiedProposal>> {
  let result!: ReturnType<typeof useVerifiedProposal>;
  function Probe() {
    result = useVerifiedProposal(ID);
    return null;
  }
  const client = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}});
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      React.createElement(QueryClientProvider, {client}, React.createElement(Probe)),
    );
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  act(() => renderer.unmount());
  client.clear();
  return result;
}

test('a record the core opens is served as a verified proposal', async () => {
  mockClient.signedRecord.mockResolvedValue(ENVELOPE);
  const inner = proposal({});
  mockOpen.mockReturnValue({tag: 'TransactionProposal', inner});
  const result = await readVerified();
  expect(mockClient.signedRecord).toHaveBeenCalledWith(ID);
  expect(mockOpen.mock.calls[0][5]).toEqual(STATION_KEY);
  expect(result.data).toEqual(inner);
});

test('a record the core refuses is an error, fetched once and not cached as data', async () => {
  mockClient.signedRecord.mockReset().mockResolvedValue(ENVELOPE);
  mockOpen.mockImplementation(() => {
    throw new RecordOpenError('IdMismatch');
  });
  const result = await readVerified();
  expect(result.data).toBeUndefined();
  expect(result.error).toBeInstanceOf(RecordUnverifiedError);
  expect((result.error as RecordUnverifiedError).reason).toBe('IdMismatch');
  expect(mockClient.signedRecord).toHaveBeenCalledTimes(1);
});

const CASE_ID = 'ce'.repeat(32);
const VERIFIED_CASE = {id: CASE_ID, subject: 'rrn1bob', basis: 'outbox_fork'} as VerifiedEquivocation;

test('a ballot is signed over the verified case id and the given round', async () => {
  const result = await renderHook(useCastEquivocationBallot)(VERIFIED_CASE, 2, 'overturn');
  expect(result).toEqual({ok: true});
  expect(dispute.createSignedEquivocationBallot).toHaveBeenCalledWith(
    expect.objectContaining({address: 'rrn1self'}),
    CASE_ID,
    2,
    'overturn',
    expect.any(Number),
  );
  expect(mockClient.submitEquivocationBallot).toHaveBeenCalledWith(
    mockSigned.payloadBytes,
    mockSigned.signature,
  );
});

test('a re-seat is signed over the given case id and round', async () => {
  const result = await renderHook(useReseatEquivocation)(CASE_ID, 3);
  expect(result).toEqual({ok: true});
  expect(dispute.createSignedEquivocationReseat).toHaveBeenCalledWith(
    expect.objectContaining({address: 'rrn1self'}),
    CASE_ID,
    3,
    expect.any(Number),
  );
  expect(mockClient.submitEquivocationReseat).toHaveBeenCalledWith(
    mockSigned.payloadBytes,
    mockSigned.signature,
  );
});

async function watchRecord() {
  const seen = {} as {record: ReturnType<typeof useVerifiedProposal>};
  function Probe() {
    seen.record = useVerifiedProposal(ID);
    return null;
  }
  const client = new QueryClient();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      React.createElement(QueryClientProvider, {client}, React.createElement(Probe)),
    );
  });
  const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
  const close = () => {
    act(() => renderer.unmount());
    client.clear();
  };
  return {seen, client, wait, close};
}

describe('a record that could not be fetched', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockClient.signedRecord.mockReset();
    mockOpen.mockReset().mockReturnValue({tag: 'TransactionProposal', inner: proposal({})});
  });
  afterEach(() => jest.useRealTimers());

  test('is asked for again until the station answers', async () => {
    mockClient.signedRecord.mockRejectedValue(new StationClientError('unreachable', 'no route'));
    const {seen, wait, close} = await watchRecord();
    await wait(10_000);
    expect(seen.record.isError).toBe(true);
    mockClient.signedRecord.mockResolvedValue(ENVELOPE);
    await wait(10_000);
    expect(seen.record.data).toBeDefined();
    expect(seen.record.isError).toBe(false);
    close();
  });

  test('stays reported while it is asked for again', async () => {
    mockClient.signedRecord.mockRejectedValue(new StationClientError('unreachable', 'no route'));
    const {seen, wait, close} = await watchRecord();
    await wait(10_000);
    const dropped: number[] = [];
    for (let second = 0; second < 30; second++) {
      await wait(1_000);
      if (!seen.record.isError) dropped.push(second);
    }
    expect(mockClient.signedRecord.mock.calls.length).toBeGreaterThan(8);
    expect(dropped).toEqual([]);
    close();
  });

  test('once checked is kept, and not read again when the ledger is invalidated', async () => {
    mockClient.signedRecord.mockResolvedValue(ENVELOPE);
    const {seen, client, wait, close} = await watchRecord();
    await wait(10);
    mockClient.signedRecord.mockRejectedValue(new StationClientError('unreachable', 'no route'));
    await act(async () => {
      client.invalidateQueries({queryKey: ledgerKeys.root});
    });
    await wait(10_000);
    expect(seen.record.isError).toBe(false);
    expect(seen.record.data).toBeDefined();
    expect(mockClient.signedRecord).toHaveBeenCalledTimes(1);
    close();
  });
});
