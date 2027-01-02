/**
 * What a charter amendment changes, compared on the phone from records it has
 * checked (ADR-0056). The station's own list is not used: it is not signed.
 */
import {useQuery, type UseQueryResult} from '@tanstack/react-query';

import {AmendmentOpenError, getRrnCryptoFfi, type CharterAmendment} from '../crypto/ffi';
import {hashHex} from '../crypto/hash';
import {hexToBytes} from '../crypto/hex';
import {StationClientError, type StationClient} from '../network/StationClient';
import {useStationClient} from '../network/useStation';
import {openGovernanceProposal, RecordUnverifiedError} from '../wallet/verifiedRecord';
import {useWalletSession} from '../wallet/WalletSession';
import {ledgerKeys, RECORD_RETRY_MS} from './useLedger';

/**
 * The bytes of the Charter hashing to `wanted`: the founding one, or the one an
 * earlier amendment carried.
 */
async function charterBody(client: StationClient, wanted: string): Promise<Uint8Array> {
  const founding = hexToBytes((await client.pendingCharter()).body_hex);
  if (founding.length > 0 && hashHex(founding) === wanted) {
    return founding;
  }
  const {proposals} = await client.governanceProposals();
  for (const p of proposals.filter(candidate => candidate.new_charter_hash === wanted)) {
    const earlier = openGovernanceProposal(
      await client.signedRecord(p.proposal_id),
      p.proposal_id,
      client.stationKey.toBytes(),
    );
    if (earlier.newCharterBody !== undefined && hashHex(earlier.newCharterBody) === wanted) {
      return earlier.newCharterBody;
    }
  }
  throw new AmendmentOpenError('WrongCharter');
}

export interface Amendment extends CharterAmendment {
  /** The hash of the Charter its author wrote it to replace. */
  replaces: string;
}

async function openAmendment(client: StationClient, id: string): Promise<Amendment> {
  const record = await client.signedRecord(id);
  const proposal = openGovernanceProposal(record, id, client.stationKey.toBytes());
  const replaces = proposal.amendsCharterHash;
  if (replaces === undefined) {
    throw new AmendmentOpenError('NotAnAmendment');
  }
  const compared = getRrnCryptoFfi().charterAmendmentOpen(
    hexToBytes(record.body_hex),
    await charterBody(client, replaces),
  );
  return {...compared, replaces};
}

/** Whether asking again would give the same answer. */
const isFinal = (error: Error) =>
  error instanceof AmendmentOpenError ||
  error instanceof RecordUnverifiedError ||
  (error instanceof StationClientError && error.kind === 'method-error');

/** `enabled` once the signed record is known to be a charter amendment. */
export function useAmendment(id: string, enabled: boolean): UseQueryResult<Amendment> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.root, 'amendment', client?.stationAddress ?? null, id],
    enabled: enabled && client !== null && wallet !== null,
    queryFn: () => openAmendment(client!, id),
    // Records are fixed by their ids, so a comparison once made stays right.
    // 'static' also keeps invalidation from taking it back.
    staleTime: ({state}) => (state.data === undefined ? 0 : 'static'),
    retry: (failures, error) => !isFinal(error) && failures < 3,
    refetchInterval: ({state}) =>
      state.error !== null && !isFinal(state.error) ? RECORD_RETRY_MS : false,
  });
}
