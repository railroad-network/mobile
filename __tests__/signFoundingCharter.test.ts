/**
 * @format
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {registerRrnCryptoFfi, type RrnCryptoFfi} from '../src/crypto/ffi';
import {useSignFoundingCharter, type WriteResult} from '../src/ledger/useLedger';
import type {StationPendingCharter} from '../src/network/StationClient';

const BODY = Uint8Array.from([0xa1, 0x01, 0x02]);
const BODY_HEX = 'a10102';
const OTHER_HEX = 'b20304';

const mockWalletSign = jest.fn();
const mockClient = {
  stationAddress: 'rrn1station',
  pendingCharter: jest.fn(),
  submitCharterSignature: jest.fn(),
};

jest.mock('../src/wallet/WalletSession', () => ({
  ...jest.requireActual('../src/wallet/WalletSession'),
  useWalletSession: () => ({wallet: {address: 'rrn1self', sign: mockWalletSign}}),
}));

jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockClient,
}));

registerRrnCryptoFfi({
  PublicKey: {fromAddress: (address: string) => ({toBytes: () => Uint8Array.from([address.length])})},
  canonicalBytes: () => BODY,
} as unknown as RrnCryptoFfi);

beforeEach(() => {
  jest.clearAllMocks();
  mockWalletSign.mockResolvedValue({toBytes: () => Uint8Array.from([0x5e])});
  mockClient.submitCharterSignature.mockImplementation(async () => charter(BODY_HEX));
});

function charter(bodyHex: string): StationPendingCharter {
  return {
    exists: true,
    published: false,
    charter_hash: 'ab'.repeat(32),
    community_id: 'northern-forest',
    founding_principles: ['Mutual aid'],
    rights_floor: ['Right to leave'],
    founders: ['rrn1self', 'rrn1b'],
    signed_founders: [],
    threshold: 2,
    created_at: 1_700_000_000,
    version: 1,
    body_hex: bodyHex,
  };
}

function renderSigner(): (
  reviewed: StationPendingCharter,
) => Promise<WriteResult<{pending: StationPendingCharter}>> {
  let signer!: ReturnType<typeof useSignFoundingCharter>;
  function Probe() {
    signer = useSignFoundingCharter();
    return null;
  }
  const queryClient = new QueryClient();
  act(() => {
    ReactTestRenderer.create(
      React.createElement(QueryClientProvider, {client: queryClient}, React.createElement(Probe)),
    );
  });
  return signer;
}

test("the signer refuses when the station's current body differs from the one shown", async () => {
  mockClient.pendingCharter.mockResolvedValue(charter(BODY_HEX));
  const sign = renderSigner();

  const result = await sign(charter(OTHER_HEX));

  expect(result).toEqual({
    ok: false,
    error: 'charter-changed',
    message: 'The charter changed on the station — read the new version before signing.',
  });
  expect(mockClient.pendingCharter).toHaveBeenCalledTimes(1);
  expect(mockClient.submitCharterSignature).not.toHaveBeenCalled();
  expect(mockWalletSign).not.toHaveBeenCalled();
});

test('the signer signs the snapshot when the station still holds that body', async () => {
  mockClient.pendingCharter.mockResolvedValue(charter(BODY_HEX));
  const sign = renderSigner();

  const result = await sign(charter(BODY_HEX));

  expect(result.ok).toBe(true);
  expect(mockWalletSign).toHaveBeenCalledWith(BODY);
  expect(mockClient.submitCharterSignature).toHaveBeenCalledWith(Uint8Array.from([0x5e]));
});
