/**
 * Reading emergencies and acting on them (ADR-0023, ADR-0056). A signature is
 * given only over a record the core opened; the station's list says what there
 * is and how far it has got.
 */
import {useCallback} from 'react';
import {useQuery, useQueryClient, type UseQueryResult} from '@tanstack/react-query';

import {appFailure} from '../errors/failure';
import type {
  StationClient,
  StationEmergencies,
  StationEmergencyProgress,
} from '../network/StationClient';
import {useStationClient} from '../network/useStation';
import {
  createSignedDeclaration,
  createSignedEmergencyCosign,
  createSignedEnding,
  type DeclarationDraft,
} from '../wallet/emergency';
import {
  openEmergencyDeclaration,
  openEmergencyEnding,
  type VerifiedDeclaration,
  type VerifiedEnding,
} from '../wallet/verifiedRecord';
import type {Wallet} from '../wallet/Wallet';
import {useWalletSession} from '../wallet/WalletSession';
import {writeOnce} from './attempts';
import {dropDraft, EMERGENCY_DRAFT} from './drafts';
import {
  emergencyKeys,
  notSent,
  nowSecs,
  useSignedRecord,
  type WriteResult,
} from './useLedger';

/** An emergency has to reach people who are not looking for it. */
const EMERGENCY_POLL_MS = 15_000;

export function useEmergencies(): UseQueryResult<StationEmergencies> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...emergencyKeys.list(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: () => client!.governanceEmergencyStatus(),
    staleTime: 0,
    refetchInterval: EMERGENCY_POLL_MS,
    // The member is told at once; the next poll asks again.
    retry: false,
  });
}

export function useVerifiedDeclaration(idHex: string): UseQueryResult<VerifiedDeclaration> {
  return useSignedRecord('emergency-declaration', idHex, openEmergencyDeclaration);
}

export function useVerifiedEnding(idHex: string): UseQueryResult<VerifiedEnding> {
  return useSignedRecord('emergency-ending', idHex, openEmergencyEnding);
}

/** Runs one write for the unlocked member, then reads the emergencies again. */
function useEmergencyWrite<A extends unknown[]>(
  write: (
    client: StationClient,
    wallet: Wallet,
    ...args: A
  ) => Promise<WriteResult<unknown>>,
): (...args: A) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (...args: A) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await write(client, wallet, ...args);
      await queryClient.invalidateQueries({
        queryKey: emergencyKeys.list(client.stationAddress),
      });
      return result.ok ? {ok: true as const} : {ok: false as const, failure: result.failure};
    },
    [client, wallet, queryClient, write],
  );
}

async function holdsRecord(client: StationClient, id: string): Promise<boolean> {
  await client.signedRecord(id);
  return true;
}

async function declare(client: StationClient, wallet: Wallet, draft: DeclarationDraft) {
  const result = await writeOnce({
    signer: wallet.address,
    station: client.stationAddress,
    target: ['declare'],
    choice: [draft.reason.trim(), draft.scope.trim(), draft.durationSecs],
    makesAnother: {},
    sign: () => createSignedDeclaration(wallet, draft, nowSecs()),
    submit: d => client.submitEmergencyDeclaration(d.payloadBytes, d.signature),
    // The station takes a declaration once, and keeps it after it has expired or
    // ended: held and no longer listed, it is asking for nothing.
    heldDespiteRefusal: async d => {
      const now = await client.governanceEmergencyStatus();
      if (
        now.waiting_declarations.some(w => w.declaration_hash === d.id) ||
        now.in_force.some(e => e.declaration_hash === d.id)
      ) {
        return true;
      }
      return (await holdsRecord(client, d.id)) ? 'closed' : false;
    },
  });
  if (result.ok && refusedAtOnce(result.answer)) {
    return {ok: false as const, failure: appFailure('refused', 'emergency-refused')};
  }
  if (result.ok) {
    dropDraft(wallet.address, EMERGENCY_DRAFT);
  }
  return result;
}

/**
 * Enough signatures and still not in force: the station's limits on emergencies
 * ended the request as it took the signature (ADR-0027).
 */
function refusedAtOnce(answer: StationEmergencyProgress | undefined): boolean {
  return answer !== undefined && !answer.active && answer.needed > 0 && answer.signed >= answer.needed;
}

/** Whether the station counts this member's signature for the declaration. */
async function hasSigned(client: StationClient, signer: string, id: string) {
  const now = await client.governanceEmergencyStatus();
  return (
    now.waiting_declarations.some(w => w.declaration_hash === id && w.signed_by_me) ||
    now.history.some(
      e => e.declaration_hash === id && e.signed_by?.includes(signer) === true,
    )
  );
}

const hasEnded = (now: StationEmergencies, declarationId: string) =>
  now.history.some(e => e.declaration_hash === declarationId && e.lapsed);

async function signDeclaration(client: StationClient, wallet: Wallet, v: VerifiedDeclaration) {
  const result = await writeOnce({
    signer: wallet.address,
    station: client.stationAddress,
    target: ['emergency-sign', v.id],
    choice: [],
    sign: () => createSignedEmergencyCosign(wallet, v.id),
    submit: c => client.submitEmergencyCosign(c.payloadBytes, c.signature),
    heldDespiteRefusal: () => hasSigned(client, wallet.address, v.id),
  });
  if (result.ok && refusedAtOnce(result.answer)) {
    return {ok: false as const, failure: appFailure('refused', 'emergency-refused')};
  }
  return result;
}

function askToEnd(client: StationClient, wallet: Wallet, v: VerifiedDeclaration) {
  return writeOnce({
    signer: wallet.address,
    station: client.stationAddress,
    target: ['emergency-end', v.id],
    choice: [],
    sign: () => createSignedEnding(wallet, v.id),
    submit: e => client.submitEmergencyLapse(e.payloadBytes, e.signature),
    heldDespiteRefusal: async e =>
      hasEnded(await client.governanceEmergencyStatus(), v.id) ||
      holdsRecord(client, e.id),
  });
}

function signEnding(client: StationClient, wallet: Wallet, v: VerifiedEnding) {
  return writeOnce({
    signer: wallet.address,
    station: client.stationAddress,
    target: ['emergency-end-sign', v.id],
    choice: [],
    sign: () => createSignedEmergencyCosign(wallet, v.id),
    submit: c => client.submitEmergencyCosign(c.payloadBytes, c.signature),
    heldDespiteRefusal: async () => {
      const now = await client.governanceEmergencyStatus();
      return (
        hasEnded(now, v.declarationId) ||
        now.waiting_endings.some(w => w.lapse_hash === v.id && w.signed_by_me)
      );
    },
  });
}

export const useDeclareEmergency = () => useEmergencyWrite(declare);
export const useSignDeclaration = () => useEmergencyWrite(signDeclaration);
export const useAskToEnd = () => useEmergencyWrite(askToEnd);
export const useSignEnding = () => useEmergencyWrite(signEnding);
