/**
 * React-Query hooks over the ledger data source (T1.3.4).
 *
 * Screens read identity, balance, and activity through these hooks rather than
 * touching the transport directly, so loading/error/refetch behaviour is uniform
 * and the screens stay unaware of the station wire format. Each read is an
 * authenticated {@link StationClient} call against the device's active paired
 * station; when the app is locked or no station is paired the queries stay
 * disabled and resolve to no data (the screens show a lock / "pair a station"
 * state accordingly).
 *
 * The activity list still folds in the local outbox and any local
 * decisions on top of the station's authoritative view — see {@link assembleActivity}.
 */
import {useCallback, useRef, useSyncExternalStore} from 'react';
import {useQuery, useQueryClient, type UseQueryResult} from '@tanstack/react-query';

import type {ConnectivityLevel} from '../components';
import type {AppProblem} from '../errors/copy';
import {NotSentError, appFailure, failureFrom, type Failure} from '../errors/failure';
import {watchForDrop} from '../wallet/dropped';
import {loadProfile} from '../wallet/profile';
import {useWalletSession} from '../wallet/WalletSession';
import {
  getReachability,
  getUpdatesTooLarge,
  subscribeReachability,
  type Reachability,
} from '../network/connectivityStore';
import {
  useActiveStation,
  useStationClient,
} from '../network/useStation';
import {
  StationClientError,
  type DisputeDetail,
  type EquivocationCaseView,
  type StationCharter,
  type StationPendingCharter,
  type StationProposalDetail,
  type StationProposalSummary,
  type StationReputation,
  type StationSignedRecord,
  type StationStatuteSummary,
  type StationTransactionRow,
  type StationVouchCounts,
  type StationVouchEffect,
  type StationVouchLists,
} from '../network/StationClient';
import {keepMissed, readCases, type CasesRead} from '../network/readCases';
import {
  createSignedDispute,
  createSignedDisputeResponse,
  createSignedEscalation,
  createSignedEquivocationBallot,
  createSignedEquivocationReseat,
  createSignedEscalationBallot,
  createSignedVerdict,
  type EquivocationDecision,
  type EscalationReason,
} from '../wallet/dispute';
import {
  createSignedCharterSignature,
  createSignedCosign,
  createSignedProposal,
  createSignedVote,
  trimmedDraft,
  type ProposalDraft,
  type VoteChoice,
} from '../wallet/governance';
import {
  openEquivocationRecord,
  openGovernanceProposal,
  openTransactionProposal,
  RecordUnverifiedError,
  type VerifiedEquivocation,
  type VerifiedGovProposal,
  type VerifiedProposal,
} from '../wallet/verifiedRecord';
import {createSignedVouch} from '../wallet/vouch';
import {saveVouchNickname} from '../wallet/vouchNicknames';
import {
  confirmOnce,
  unansweredChoices,
  hasUnansweredPayment,
  isConfirmationUnanswered,
  payOnce,
  writeOnce,
  type PaymentHandle,
  type PaymentRequest,
  type PayResult,
} from './attempts';
import {applyDecisions, recordDecision, type Decision} from './decisions';
import {shortAddress} from './format';
import {addToOutbox, getOutbox} from './outbox';
import type {Balance, Identity, Transaction} from './types';

/**
 * How often the open-proposal detail refetches while it is on screen. Governance
 * moves at human pace, so a few seconds keeps the tally and phase feeling live
 * without hammering the station.
 */
const PROPOSAL_POLL_MS = 5000;

/**
 * How often the open-dispute detail refetches while it is on screen. A dispute
 * moves at human pace — a response filed, a juror's verdict landing, the window
 * ticking down — so a few seconds keeps the panel and tally live without
 * hammering the station.
 */
const DISPUTE_POLL_MS = 5000;

/** How long after signing the station still takes a vouch it does not hold. */
const VOUCH_TAKEN_FOR_SECS = 5 * 60;

export const nowSecs = () => Math.floor(Date.now() / 1000);

/** Maps one station transaction row to the display {@link Transaction} model. */
export function stationRowToTransaction(row: StationTransactionRow): Transaction {
  return {
    id: row.id,
    // No local contact book yet — show a shortened address as the label. When
    // nicknames arrive, resolve them here from the counterparty address.
    counterparty: shortAddress(row.counterparty_address),
    counterpartyAddress: row.counterparty_address,
    direction: row.direction,
    amountCenti: row.amount_centi,
    memo: row.memo,
    listingTitle: row.listing_title,
    state: row.state,
    oracleTier: row.oracle_tier,
    settleBy: row.settle_by,
    timestamp: row.timestamp,
    expiresAt: row.expires_at,
    confirmedAt: row.confirmed_at,
    settledAt: row.settled_at,
    nonce: row.nonce,
  };
}

/**
 * Assembles the activity list from the station's transactions plus the local
 * overlays: proposals freshly sent through that station and still in the outbox
 * (not yet reflected by the station) and local decisions. The
 * station's row wins on a collision — it is authoritative — so a sent payment
 * de-dupes to one entry once the station has it. Newest first (History's day
 * grouping relies on the order).
 */
export function assembleActivity(
  stationAddress: string,
  stationTxns: Transaction[],
): Transaction[] {
  const byId = new Map<string, Transaction>();
  // Outbox first, then the station overwrites any id it also knows.
  for (const tx of getOutbox(stationAddress)) {
    byId.set(tx.id, tx);
  }
  for (const tx of stationTxns) {
    byId.set(tx.id, tx);
  }
  return applyDecisions([...byId.values()]).sort((a, b) => b.timestamp - a.timestamp);
}

/** Query keys, all under a `ledger` root so a refresh can invalidate them together. */
export const ledgerKeys = {
  root: ['ledger'] as const,
  identity: (stationAddress: string | null) => ['ledger', 'identity', stationAddress] as const,
  balance: (stationAddress: string | null) => ['ledger', 'balance', stationAddress] as const,
  activity: (stationAddress: string | null) => ['ledger', 'activity', stationAddress] as const,
  vouchCounts: (stationAddress: string | null) => ['ledger', 'vouchCounts', stationAddress] as const,
  vouches: (stationAddress: string | null) => ['ledger', 'vouches', stationAddress] as const,
  reputation: (stationAddress: string | null) => ['ledger', 'reputation', stationAddress] as const,
  charter: (stationAddress: string | null) => ['ledger', 'charter', stationAddress] as const,
  pendingCharter: (stationAddress: string | null) => ['ledger', 'pendingCharter', stationAddress] as const,
  proposals: (stationAddress: string | null) => ['ledger', 'proposals', stationAddress] as const,
  proposal: (stationAddress: string | null) => ['ledger', 'proposal', stationAddress] as const,
  statutes: (stationAddress: string | null) => ['ledger', 'statutes', stationAddress] as const,
  dispute: (stationAddress: string | null) => ['ledger', 'dispute', stationAddress] as const,
  equivocationCases: (stationAddress: string | null) =>
    ['ledger', 'equivocationCases', stationAddress] as const,
  equivocationCase: (stationAddress: string | null) =>
    ['ledger', 'equivocationCase', stationAddress] as const,
};

/**
 * `my_cases` is kept apart from {@link ledgerKeys}: a station can be slow to
 * answer it, and what waits for the ledger to be read again must not wait.
 */
export const caseKeys = {
  root: ['cases'] as const,
  list: (stationAddress: string | null) => ['cases', stationAddress] as const,
};

/** Apart from {@link ledgerKeys} for the same reason as {@link caseKeys}. */
export const emergencyKeys = {
  root: ['emergencies'] as const,
  list: (stationAddress: string | null) => ['emergencies', stationAddress] as const,
};

export function useIdentity(): UseQueryResult<Identity> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.identity(client?.stationAddress ?? null), wallet?.address],
    enabled: wallet !== null,
    queryFn: async (): Promise<Identity> => {
      const address = wallet!.address;
      let nickname: string | undefined;
      try {
        const profile = await loadProfile();
        if (profile.nickname !== undefined && profile.nickname.length > 0) {
          nickname = profile.nickname;
        }
      } catch {
        // No secure store (e.g. tests) — the address alone is a valid identity.
      }
      let community: string | undefined;
      let bootstrap: Identity['bootstrap'];
      if (client !== null) {
        try {
          const who = await client.whoami();
          community = who.community;
          // Present only from a station that carries the grace fields (T1.8.6);
          // a legacy station omits them and Home simply shows no grace banner.
          if (who.bootstrap_in_grace !== undefined) {
            bootstrap = {
              inGrace: who.bootstrap_in_grace,
              established: who.established_members ?? 0,
              threshold: who.grace_threshold ?? 0,
            };
          }
        } catch {
          // Offline or unreachable — the identity is still valid without the
          // community line; the refetch below fills it in.
        }
      }
      return {address, nickname, community, bootstrap};
    },
    // If we are paired but the community line is still blank — e.g. the station
    // was momentarily unreachable when this first ran at launch, so `whoami`
    // threw and cached an empty community on a screen that then stays mounted —
    // keep retrying so it fills in on its own. A reachable station answers the
    // next `whoami`, which sets the community and clears this condition, so the
    // polling stops as soon as the line resolves.
    refetchInterval: query =>
      client !== null && query.state.data?.community === undefined ? 8000 : false,
  });
}

/** Returns a function that refetches the identity, for after the nickname changed. */
export function useRefreshIdentity(): () => Promise<void> {
  const client = useStationClient();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: ledgerKeys.identity(client?.stationAddress ?? null),
    });
  }, [client, queryClient]);
}

export function useBalance(): UseQueryResult<Balance> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.balance(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<Balance> => {
      const result = await client!.balance(wallet!.address);
      return {centi: result.balance_centi};
    },
  });
}

/** The station's transactions for this member, mapped and overlaid (see {@link assembleActivity}). */
function useActivityQuery(): UseQueryResult<Transaction[]> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.activity(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<Transaction[]> => {
      const {transactions} = await client!.transactions(wallet!.address);
      return assembleActivity(client!.stationAddress, transactions.map(stationRowToTransaction));
    },
  });
}

export function useActivity(): UseQueryResult<Transaction[]> {
  return useActivityQuery();
}

/** The incoming proposals still waiting for this member to answer. */
export function inboxOf(txs: Transaction[]): Transaction[] {
  return txs.filter(tx => tx.direction === 'in' && tx.state === 'pending' && !tx.setAside);
}

/**
 * The receiver's inbox: incoming proposals still awaiting this member's
 * confirmation. Derived from the same activity query (a `select` filter), so
 * confirming one or setting it aside removes it from the inbox on the next refresh.
 */
export function useInbox(): UseQueryResult<Transaction[]> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.activity(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<Transaction[]> => {
      const {transactions} = await client!.transactions(wallet!.address);
      return assembleActivity(client!.stationAddress, transactions.map(stationRowToTransaction));
    },
    select: inboxOf,
  });
}

/**
 * This member's vouching tallies for the "your vouching chain" line on the
 * vouch success screen (T1.4.4). Gated by `enabled` so the caller fetches only
 * once it needs them (i.e. after a vouch is recorded); fetched fresh (no stale
 * window) so the just-appended vouch is included in `given`. On failure or
 * offline the query errors and the caller hides the line — it never shows a
 * fabricated number.
 */
export function useVouchCounts(enabled: boolean): UseQueryResult<StationVouchCounts> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.vouchCounts(client?.stationAddress ?? null), wallet?.address],
    enabled: enabled && client !== null && wallet !== null,
    queryFn: (): Promise<StationVouchCounts> => client!.vouchCounts(),
    staleTime: 0,
    retry: false,
  });
}

/**
 * This member's vouches for the vouching browser: the lists it has
 * `given` (signed) and `received` (is the subject of), newest first. Disabled
 * when locked / unpaired.
 * Fetched fresh (no stale window) so a just-made vouch shows on next open
 * without a manual refresh.
 */
export function useVouches(): UseQueryResult<StationVouchLists> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.vouches(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<StationVouchLists> => client!.listVouches(),
    staleTime: 0,
  });
}

/**
 * This member's own reputation standing: the five ADR-0009 dimensions,
 * the composite and band, and the anchoring state. Disabled when locked /
 * unpaired.
 *
 * The station serves this from its snapshot cache, so the answer is "as of"
 * `computed_at` rather than live to the second — the Standing screen shows that
 * timestamp instead of implying otherwise. There is no local stale window on top
 * of it: a member who has just been vouched for reopens the screen expecting to
 * see the cap lift, and the station's own cache is what bounds the work.
 */
export function useReputation(): UseQueryResult<StationReputation> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.reputation(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<StationReputation> => client!.reputation(),
    staleTime: 0,
  });
}

/**
 * The community's Charter — the constitutional layer the governance hub
 * renders. Disabled when locked / unpaired. A community that has not published
 * a genesis Charter comes back with `published: false`, which the hub renders as
 * a bootstrapping state.
 */
export function useCharter({retryWhileUnread = false} = {}): UseQueryResult<StationCharter> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.charter(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<StationCharter> => client!.governanceCharter(),
    staleTime: 0,
    // For a screen that cannot go on without it and has no way to ask again.
    // Each retry clears the error, so not for one that draws it.
    refetchInterval: ({state}) =>
      retryWhileUnread && state.error !== null ? RECORD_RETRY_MS : false,
  });
}

/**
 * The state of a distributed founding ceremony (founding-charter) — the genesis
 * Charter body being signed, which founders have signed, and whether it has
 * published. A community with no ceremony under way comes back with
 * `exists: false`. Fetched fresh (no stale window) so a founder's own just-
 * submitted signature, and others' signatures, show on next open, and polled
 * while a ceremony is under way but not yet published so the progress advances
 * without re-opening the screen.
 */
export function usePendingCharter(): UseQueryResult<StationPendingCharter> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.pendingCharter(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<StationPendingCharter> => client!.pendingCharter(),
    staleTime: 0,
    refetchInterval: query =>
      query.state.data?.exists && !query.state.data.published
        ? PROPOSAL_POLL_MS
        : false,
  });
}

/**
 * Every governance proposal the station knows (T1.9.8), newest activity first,
 * for the hub list. Fetched fresh (no stale window) so a just-cast vote or a
 * just-published proposal shows on next open. Disabled when locked / unpaired.
 */
export function useProposals(): UseQueryResult<StationProposalSummary[]> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.proposals(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<StationProposalSummary[]> =>
      (await client!.governanceProposals()).proposals,
    staleTime: 0,
  });
}

export const RECORD_RETRY_MS = 5_000;

export function useSignedRecord<T>(
  variant:
    | 'transaction'
    | 'governance'
    | 'equivocation'
    | 'emergency-declaration'
    | 'emergency-ending',
  idHex: string,
  open: (fetched: StationSignedRecord, idHex: string, stationKey: Uint8Array) => T,
): UseQueryResult<T> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const station = client?.stationAddress ?? null;
  // Asking again clears the error of a read that never had an answer, which
  // would take the warning off the screen for as long as the retry runs.
  const unanswered = useRef<{key: string; error: Error}>(undefined);
  const query = useQuery({
    queryKey: [...ledgerKeys.root, 'signedRecord', station, variant, idHex],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<T> =>
      open(await client!.signedRecord(idHex), idHex, client!.stationKey.toBytes()),
    // Only a record the core opened is cached, and its bytes are fixed by its id,
    // so it is never read twice. 'static' also keeps invalidation away from it.
    staleTime: ({state}) => (state.data === undefined ? 0 : 'static'),
    retry: (failures, error) => !isFinalRecordReadError(error) && failures < 3,
    refetchInterval: ({state}) =>
      state.error !== null && !isFinalRecordReadError(state.error) ? RECORD_RETRY_MS : false,
  });
  const key = `${station}/${variant}/${idHex}`;
  if (query.data !== undefined) {
    unanswered.current = undefined;
  } else if (query.error !== null) {
    unanswered.current = {key, error: query.error};
  }
  const kept =
    query.data === undefined && unanswered.current?.key === key ? unanswered.current.error : null;
  const error = query.error ?? kept;
  return {...query, error, isError: error !== null} as UseQueryResult<T>;
}

function isFinalRecordReadError(error: Error): boolean {
  return error instanceof RecordUnverifiedError || isMethodError(error);
}

/** Whether the station answered with a refusal, which asking again won't change. */
function isMethodError(error: Error): boolean {
  return error instanceof StationClientError && error.kind === 'method-error';
}

export function useVerifiedProposal(idHex: string): UseQueryResult<VerifiedProposal> {
  return useSignedRecord('transaction', idHex, openTransactionProposal);
}

export function useVerifiedGovProposal(idHex: string): UseQueryResult<VerifiedGovProposal> {
  return useSignedRecord('governance', idHex, openGovernanceProposal);
}

/** The station-signed equivocation record `caseIdHex`, opened by the core. */
export function useVerifiedEquivocation(caseIdHex: string): UseQueryResult<VerifiedEquivocation> {
  return useSignedRecord('equivocation', caseIdHex, openEquivocationRecord);
}

/**
 * One proposal in full (T1.9.8) for the detail screen: summary, markdown body,
 * and co-signers. Keyed by the proposal id; fetched fresh so a co-sign or vote
 * the member just cast is reflected when they return to it.
 *
 * While the proposal is still live it **polls** (every {@link PROPOSAL_POLL_MS}),
 * so the detail screen reflects the community acting in near-real-time — a
 * co-sign that opens voting, ballots landing in the tally, the phase turning
 * over — without the member re-opening it. Polling stops once the proposal has
 * concluded, since a settled outcome no longer changes.
 */
export function useProposal(proposalId: string): UseQueryResult<StationProposalDetail> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.proposal(client?.stationAddress ?? null), proposalId, wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<StationProposalDetail> => client!.governanceProposal(proposalId),
    staleTime: 0,
    refetchInterval: query =>
      query.state.data?.phase === 'concluded' ? false : PROPOSAL_POLL_MS,
  });
}

/** The statutes in force (T1.9.8): enacted proposals, newest first. */
export function useStatutes(): UseQueryResult<StationStatuteSummary[]> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.statutes(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<StationStatuteSummary[]> =>
      (await client!.governanceStatutes()).statutes,
    staleTime: 0,
  });
}

export function useSubmitProposal(): (
  draft: ProposalDraft,
) => Promise<WriteResult<{proposalId: string}>> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async draft => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        ...proposalTry(wallet.address, client.stationAddress, draft),
        makesAnother: {},
        sign: () => createSignedProposal(wallet, draft, nowSecs()),
        submit: p => client.submitGovProposal(p.payloadBytes, p.signature),
        heldDespiteRefusal: async p =>
          (await client.governanceProposal(p.proposalId)).proposal_id === p.proposalId,
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.proposals(client.stationAddress)});
      return {ok: true, proposalId: result.record.proposalId};
    },
    [client, wallet, queryClient],
  );
}

type ProposalKindSent = 'rule' | 'measure';

const proposalTarget = (signer: string, station: string, kind: ProposalKindSent) => ({
  signer,
  station,
  target: ['proposal', kind],
});

/** What names one try of a proposal: pressing again with the same is the same try. */
function proposalTry(signer: string, station: string, draft: ProposalDraft) {
  const {title, body, appliesTo, endsAt} = trimmedDraft(draft);
  return {
    ...proposalTarget(signer, station, endsAt === undefined ? 'rule' : 'measure'),
    choice: [title, body, appliesTo, endsAt],
  };
}

/** Proposals of a kind that were sent and got no answer, as they were signed. */
export function useUnansweredProposals(): (kind: ProposalKindSent) => ProposalDraft[] {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useCallback(
    kind =>
      client === null || wallet === null
        ? []
        : unansweredChoices(proposalTarget(wallet.address, client.stationAddress, kind)).map(
            ([title, body, appliesTo, endsAt]) =>
              ({title, body, appliesTo, endsAt} as ProposalDraft),
          ),
    [client, wallet],
  );
}

/**
 * Returns a function that co-signs a proposal: it builds and signs a
 * {@link createSignedCosign} on-device and transmits it over the authenticated
 * channel (T1.9.8), endorsing the proposal toward its publication threshold.
 * Online-only like a vouch — the endorsement is signed at co-sign time.
 */
export function useCosignProposal(): (v: VerifiedGovProposal) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async v => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['cosign', v.id],
        choice: [],
        sign: () => createSignedCosign(wallet, v.id, nowSecs()),
        submit: cosign => client.submitCosign(cosign.payloadBytes, cosign.signature),
        heldDespiteRefusal: async () =>
          (await client.governanceProposal(v.id)).cosigners.includes(wallet.address),
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.proposals(client.stationAddress)});
      await queryClient.invalidateQueries({queryKey: ledgerKeys.proposal(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that casts a ballot on a published proposal: it builds and
 * signs a {@link createSignedVote} on-device and transmits it over the
 * authenticated channel (T1.9.8). Online-only — the ballot is signed at cast
 * time — and the station rejects a second ballot from the same member, so the
 * detail screen treats a successful cast as final.
 */
export function useCastVote(): (
  v: VerifiedGovProposal,
  choice: VoteChoice,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, choice) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      // No read shows which way a member voted, so a refused repeat stays one.
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['vote', v.id],
        choice: [choice],
        sign: () => createSignedVote(wallet, v.id, choice, nowSecs()),
        submit: vote => client.submitVote(vote.payloadBytes, vote.signature),
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.proposals(client.stationAddress)});
      await queryClient.invalidateQueries({queryKey: ledgerKeys.proposal(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that signs the genesis Charter as a founder in a
 * distributed founding ceremony, over `reviewed`: the ceremony read the founder
 * has on screen. It first re-reads the station's current ceremony and refuses
 * with `charter-changed`, signing nothing, if that body differs from the one
 * shown. Otherwise it rebuilds `reviewed` on-device and checks it against
 * `reviewed.body_hex` ({@link createSignedCharterSignature}), signs it, and
 * submits only the signature. On success it refreshes the ceremony and Charter
 * reads.
 */
export function useSignFoundingCharter(): (
  reviewed: StationPendingCharter,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async reviewed => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['charter', reviewed.body_hex],
        choice: [],
        sign: async () => {
          const current = await client.pendingCharter();
          if (current.body_hex !== reviewed.body_hex) {
            await queryClient.invalidateQueries({
              queryKey: ledgerKeys.pendingCharter(client.stationAddress),
            });
            throw new NotSentError('charter-changed');
          }
          return createSignedCharterSignature(wallet, reviewed);
        },
        submit: signed => client.submitCharterSignature(signed.signature),
        heldDespiteRefusal: async () => {
          const now = await client.pendingCharter();
          return (
            now.body_hex === reviewed.body_hex && now.signed_founders.includes(wallet.address)
          );
        },
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.pendingCharter(client.stationAddress)});
      await queryClient.invalidateQueries({queryKey: ledgerKeys.charter(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

export function useMyCases(minReplies = 1) {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  const station = client?.stationAddress ?? null;
  const keyFor = (count: number) => [...caseKeys.list(station), wallet?.address, count];
  // Asking again clears the error of a read that never had an answer, which
  // would then look like having no cases.
  const unanswered = useRef<{station: string | null; error: Error}>(undefined);
  const query = useQuery({
    queryKey: keyFor(minReplies),
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<CasesRead> => {
      const read = await readCases(client!, {minReplies});
      if (read.failure !== undefined && !read.allAskingRead) {
        throw read.failure;
      }
      let before: CasesRead | undefined;
      for (let count = minReplies; count > 0 && before === undefined; count--) {
        before = queryClient.getQueryData<CasesRead>(keyFor(count));
      }
      return keepMissed(read, before);
    },
    placeholderData: (previous, previousQuery) => {
      // Asking again after a failed read must not put the shorter list back.
      const failed = unanswered.current?.station === station;
      const sameMember =
        previousQuery?.queryKey[1] === station && previousQuery.queryKey[2] === wallet?.address;
      return sameMember && !failed ? previous : undefined;
    },
    staleTime: 0,
    retry: (failures, error) => !isMethodError(error) && failures < 3,
  });
  const failure = query.error ?? query.failureReason;
  if (query.data !== undefined) {
    unanswered.current = undefined;
  } else if (failure !== null) {
    unanswered.current = {station, error: failure};
  }
  const kept =
    query.data === undefined && unanswered.current?.station === station
      ? unanswered.current.error
      : null;
  const error = query.error ?? kept;
  const {data, isFetching, isPlaceholderData, refetch} = query;
  return {data, error, isError: error !== null, isFetching, isPlaceholderData, refetch};
}

export function useRefreshCases(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient
      .invalidateQueries({queryKey: caseKeys.root}, {cancelRefetch: false})
      .catch(() => {});
  }, [queryClient]);
}

/**
 * One dispute in full for the detail screen: the summary, both parties'
 * responses, the jury's tally and this member's own seat. Keyed by the disputed
 * transaction id; fetched fresh so an action the member just took is reflected
 * when they return to it, and **polls** (every {@link DISPUTE_POLL_MS}) while it
 * is on screen so the panel and tally track the community acting in near-real
 * time. A dispute only exists while its transaction is frozen in `Disputed`, so
 * the query stays live until the station enacts the outcome. After that the two
 * parties still read it, closed, and anyone else's read errors.
 */
export function useDispute(txId: string): UseQueryResult<DisputeDetail> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.dispute(client?.stationAddress ?? null), txId, wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<DisputeDetail> => client!.dispute(txId),
    staleTime: 0,
    refetchInterval: DISPUTE_POLL_MS,
  });
}

/**
 * Returns a function that raises a dispute against a confirmed transaction: it
 * builds and signs a {@link createSignedDispute} on-device and transmits it over
 * the authenticated channel (T1.10.6), freezing settlement across the
 * `Confirmed → Disputed` edge. Online-only — the record is signed at raise time —
 * and the station rejects a non-party or a transaction that is not confirmed.
 */
export function useRaiseDispute(): (
  v: VerifiedProposal,
  reason: string,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, reason) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['dispute', v.id],
        choice: [reason],
        sign: () => createSignedDispute(wallet, v.id, reason, nowSecs()),
        submit: dispute => client.submitDispute(dispute.payloadBytes, dispute.signature),
        heldDespiteRefusal: async () => {
          const dispute = await client.dispute(v.id);
          return dispute.raiser === wallet.address && dispute.reason === reason;
        },
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.activity(client.stationAddress)});
      await queryClient.invalidateQueries({queryKey: ledgerKeys.dispute(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that files the counterparty's response to an open dispute:
 * it builds and signs a {@link createSignedDisputeResponse} on-device and
 * transmits it (T1.10.6). Online-only, and the station rejects a non-party or a
 * second response from the same party, so the detail screen treats a successful
 * response as final.
 */
export function useRespondToDispute(): (
  v: VerifiedProposal,
  statement: string,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, statement) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['response', v.id],
        choice: [statement],
        sign: () => createSignedDisputeResponse(wallet, v.id, statement, nowSecs()),
        submit: response =>
          client.submitDisputeResponse(response.payloadBytes, response.signature),
        heldDespiteRefusal: async () =>
          (await client.dispute(v.id)).responses.some(
            r => r.responder === wallet.address && r.statement === statement,
          ),
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.dispute(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that casts a seated juror's verdict on an open dispute: it
 * builds and signs a {@link createSignedVerdict} on-device and transmits it
 * (T1.10.6). Online-only — the verdict is signed at cast time — and the station
 * rejects a juror who does not hold a live seat or has already voted, so the
 * detail screen treats a successful verdict as final.
 */
export function useCastVerdict(): (
  v: VerifiedProposal,
  uphold: boolean,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, uphold) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['verdict', v.id],
        choice: [uphold],
        sign: () => createSignedVerdict(wallet, v.id, uphold, nowSecs()),
        submit: verdict => client.submitVerdict(verdict.payloadBytes, verdict.signature),
        heldDespiteRefusal: async () =>
          (await client.dispute(v.id)).panel.some(
            seat =>
              seat.juror === wallet.address && seat.verdict === (uphold ? 'uphold' : 'reject'),
          ),
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.dispute(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that puts a dispute to the electorate (ADR-0014 §5,
 * T1.10.6): it builds and signs a {@link createSignedEscalation} on-device and
 * transmits it over the authenticated channel — an `appeal` of a jury ruling or
 * a `cannot_seat` when the pool is too small to seat a panel. Online-only, and
 * the station rejects a non-party, a reason that doesn't fit the dispute's state,
 * or a second escalation, so the detail screen surfaces a typed rejection plainly.
 */
export function useOpenEscalation(): (
  v: VerifiedProposal,
  reason: EscalationReason,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, reason) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['escalation', v.id],
        choice: [reason],
        sign: () => createSignedEscalation(wallet, v.id, reason, nowSecs()),
        submit: escalation =>
          client.submitEscalation(escalation.payloadBytes, escalation.signature),
        heldDespiteRefusal: async () => {
          const {escalation} = await client.dispute(v.id);
          return escalation?.initiator === wallet.address && escalation.reason === reason;
        },
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.dispute(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that casts a ballot in an open escalation (ADR-0014 §5,
 * T1.10.6): it builds and signs a {@link createSignedEscalationBallot} on-device
 * and transmits it. Online-only — the ballot is signed at cast time — and the
 * station rejects a party (recused), a non-established member, or a second
 * ballot, so the detail screen treats a successful ballot as final.
 */
export function useCastEscalationBallot(): (
  v: VerifiedProposal,
  uphold: boolean,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, uphold) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['escalation-ballot', v.id],
        choice: [uphold],
        sign: () => createSignedEscalationBallot(wallet, v.id, uphold, nowSecs()),
        submit: ballot => client.submitEscalationBallot(ballot.payloadBytes, ballot.signature),
        heldDespiteRefusal: async () =>
          (await client.dispute(v.id)).escalation?.your_ballot === (uphold ? 'uphold' : 'reject'),
      });
      if (!result.ok) {
        return result;
      }
      await queryClient.invalidateQueries({queryKey: ledgerKeys.dispute(client.stationAddress)});
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Every equivocation case the station knows (ADR-0025), terminal ones
 * included, fetched fresh so a ballot or re-seat just sent shows on next open.
 */
export function useEquivocationCases(): UseQueryResult<EquivocationCaseView[]> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [...ledgerKeys.equivocationCases(client?.stationAddress ?? null), wallet?.address],
    enabled: client !== null && wallet !== null,
    queryFn: async (): Promise<EquivocationCaseView[]> =>
      (await client!.equivocationCases()).cases,
    staleTime: 0,
  });
}

/**
 * One equivocation case as the station renders it: its round, panel and
 * resolution. Polls (every {@link DISPUTE_POLL_MS}) while on screen so seats
 * and the round's window track the jury acting.
 */
export function useEquivocationCase(caseIdHex: string): UseQueryResult<EquivocationCaseView> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useQuery({
    queryKey: [
      ...ledgerKeys.equivocationCase(client?.stationAddress ?? null),
      caseIdHex,
      wallet?.address,
    ],
    enabled: client !== null && wallet !== null,
    queryFn: (): Promise<EquivocationCaseView> => client!.equivocationCase(caseIdHex),
    staleTime: 0,
    refetchInterval: DISPUTE_POLL_MS,
  });
}

/**
 * Returns a function that casts a seated juror's ballot on an equivocation
 * case. It signs over the verified record's id, never an id from station
 * JSON. `round` comes from the station's view; the station refuses a ballot
 * in a round where the juror holds no live seat. Online-only: nothing is
 * queued.
 */
export function useCastEquivocationBallot(): (
  v: VerifiedEquivocation,
  round: number,
  decision: EquivocationDecision,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (v, round, decision) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['case-ballot', v.id, round],
        choice: [decision],
        sign: () => createSignedEquivocationBallot(wallet, v.id, round, decision, nowSecs()),
        submit: ballot =>
          client.submitEquivocationBallot(ballot.payloadBytes, ballot.signature),
        heldDespiteRefusal: async () => {
          const view = await client.equivocationCase(v.id);
          return (
            view.round === round &&
            view.panel.some(
              seat => seat.juror === wallet.address && seat.verdict === decision,
            )
          );
        },
      });
      if (!result.ok) {
        return result;
      }
      await invalidateEquivocation(queryClient, client.stationAddress);
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

/**
 * Returns a function that asks the station to seat a new jury for a lapsed
 * equivocation case, signed over `caseId`. `round` is the view's
 * `next_reseat_round`; the station refuses any other. Online-only. Unlike a
 * ballot it needs no opened record: a member the evidence is kept from may
 * still ask (ADR-0044 §4).
 */
export function useReseatEquivocation(): (
  caseId: string,
  round: number,
) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  return useCallback(
    async (caseId, round) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      // No read says who asked for a jury, so a refused repeat stays a refusal.
      const result = await writeOnce({
        signer: wallet.address,
        station: client.stationAddress,
        target: ['reseat', caseId, round],
        choice: [],
        sign: () => createSignedEquivocationReseat(wallet, caseId, round, nowSecs()),
        submit: reseat =>
          client.submitEquivocationReseat(reseat.payloadBytes, reseat.signature),
      });
      if (!result.ok) {
        return result;
      }
      await invalidateEquivocation(queryClient, client.stationAddress);
      return {ok: true};
    },
    [client, wallet, queryClient],
  );
}

async function invalidateEquivocation(
  queryClient: ReturnType<typeof useQueryClient>,
  stationAddress: string,
): Promise<void> {
  await queryClient.invalidateQueries({queryKey: ledgerKeys.equivocationCases(stationAddress)});
  await queryClient.invalidateQueries({queryKey: ledgerKeys.equivocationCase(stationAddress)});
}

/** Current transport state. */
export interface Connectivity {
  level: ConnectivityLevel;
  /** Whether the station is unreachable — drives the offline banner/indicator. */
  isOffline: boolean;
  /**
   * Whether the app is still *establishing* the connection — paired and unlocked
   * but with no confirmed round-trip yet. A distinct in-between: neither a
   * confident "online" nor a settled "offline". Drives the "Connecting…" pill.
   */
  isConnecting: boolean;
}

/**
 * Maps station presence + the reachability verdict to the connectivity a screen
 * shows. Pure (no hooks), so the three-way mapping is unit-testable without a
 * renderer; {@link useConnectivity} is the thin hook that feeds it live values.
 *
 * - No active station (locked, or none paired) → online-optimistic `mesh`: there
 *   is nothing to be offline *from* or connecting *to* (the "pair a station"
 *   empty state is a separate concern the screens handle).
 * - `unknown` while active → **connecting**: no confirmed round-trip yet (or just
 *   after a teardown), the connection is being established — shown as its own
 *   state rather than a premature "online". It resolves fast: the first
 *   successful read marks reachable in milliseconds (see
 *   {@link connectivityStore.noteReachable}), so this shows only during a genuine
 *   establishing window, not for the ~30s a caught-up subscribe long-poll parks.
 * - `unreachable` → **offline**. The store only reaches this after a *run* of
 *   failed passes, not a single reconnect blip — see
 *   {@link connectivityStore.reportPass} — so this never flaps on a lone blip.
 * - `reachable` → `mesh` (online).
 */
export function connectivityFrom(
  hasActiveStation: boolean,
  reachability: Reachability,
): Connectivity {
  if (!hasActiveStation) {
    return {level: 'mesh', isOffline: false, isConnecting: false};
  }
  if (reachability === 'unreachable') {
    return {level: 'offline', isOffline: true, isConnecting: false};
  }
  if (reachability === 'unknown') {
    return {level: 'connecting', isOffline: false, isConnecting: true};
  }
  return {level: 'mesh', isOffline: false, isConnecting: false};
}

/**
 * Station connectivity, driving the header pill and offline banner. The verdict
 * comes from the subscribe long-poll — the app's live connection to the station —
 * rather than a separate `whoami` probe: {@link useStationSubscription} reports
 * each pass's outcome into {@link connectivityStore}, and this hook reflects it.
 * That avoids the probe-vs-subscribe contention that used to flap the indicator
 * on a cold connection pool. See {@link connectivityFrom} for the state mapping.
 */
export function useConnectivity(): Connectivity {
  const client = useStationClient();
  const {station} = useActiveStation();
  const reachability = useSyncExternalStore(
    subscribeReachability,
    getReachability,
  );
  return connectivityFrom(client !== null && station !== null, reachability);
}

/** Whether live updates are stopped because the station's reply is too large. */
export function useUpdatesTooLarge(): boolean {
  return useSyncExternalStore(subscribeReachability, getUpdatesTooLarge);
}

/**
 * Returns a function that refetches all ledger data — wired to pull-to-refresh.
 * Resolves once the active ledger queries have refetched.
 */
export function useRefreshLedger(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    // Not waited for: a station can be slow to answer about emergencies.
    queryClient
      .invalidateQueries({queryKey: emergencyKeys.root}, {cancelRefetch: false})
      .catch(() => {});
    await queryClient.invalidateQueries({queryKey: ledgerKeys.root});
  }, [queryClient]);
}

/**
 * Returns a function that keeps a transaction a station has just taken and
 * refreshes the ledger so it shows up (as Pending) immediately, in that
 * station's activity only. The station transmission itself is done by the
 * Send flow; this keeps the just-sent item visible until the station's
 * transaction view reflects it (see {@link assembleActivity}).
 */
export function useEnqueueTransaction(): (
  stationAddress: string,
  tx: Transaction,
) => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(
    async (stationAddress: string, tx: Transaction) => {
      addToOutbox(stationAddress, tx);
      await queryClient.invalidateQueries({queryKey: ledgerKeys.root});
    },
    [queryClient],
  );
}

/**
 * Returns a function that records a local decision on a proposal and shows it at
 * once on the rows already read, so a slow or unreachable station cannot hold it
 * back. The signed confirmation is transmitted by the ConfirmReceived flow; this
 * overlays the local state until the station reflects it.
 */
export function useRecordDecision(): (id: string, decision: Decision) => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(
    async (id: string, decision: Decision) => {
      recordDecision(id, decision);
      queryClient.setQueriesData<Transaction[]>(
        {queryKey: [...ledgerKeys.root, 'activity']},
        rows => rows && applyDecisions(rows),
      );
      // Nothing was sent for one set aside, so the station has nothing new.
      if (decision.state === 'confirmed') {
        await queryClient.invalidateQueries({queryKey: ledgerKeys.root});
      }
    },
    [queryClient],
  );
}

/** The outcome of a station write (send / confirm). Never throws to the screen. */
export type WriteResult<T = void> = ({ok: true} & T) | {ok: false; failure: Failure};

function usePay(): (request: PaymentRequest) => Promise<PayResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  const enqueue = useEnqueueTransaction();
  return useCallback(
    async request => {
      if (client === null || wallet === null) {
        return request.checking === undefined && !hasUnansweredPayment()
          ? notSent('locked')
          : {
              ok: false,
              failure: appFailure('earlier-unknown', 'locked'),
              unanswered: request.checking,
            };
      }
      try {
        const result = await payOnce(client, wallet, request, row =>
          enqueue(client.stationAddress, row),
        );
        if (!result.ok && result.failure.outcome === 'unknown') {
          queryClient.invalidateQueries({queryKey: ledgerKeys.root});
        }
        return result;
      } catch (e) {
        return asWriteError(e);
      }
    },
    [client, wallet, queryClient, enqueue],
  );
}

/**
 * Returns a function that sends a payment: it reads the authoritative ledger
 * nonce from the station, signs the proposal with the unlocked session wallet,
 * transmits it over the authenticated channel, and — once the station holds it —
 * shows it locally as pending until the station's view reflects it. Online-only
 * by design: nothing is queued for later. A send whose
 * answer was lost is retried by the member and pays once (see {@link payOnce}).
 *
 * `amountCenti` is the positive transfer amount (station convention: the sender
 * pays the receiver); the local display row negates it.
 */
export function useSendProposal(): (
  receiverAddress: string,
  amountCenti: number,
  memo: string | undefined,
  checking?: PaymentHandle,
) => Promise<PayResult> {
  const pay = usePay();
  return useCallback(
    (receiverAddress, amountCenti, memo, checking) =>
      pay({receiverAddress, amountCenti, memo, checking}),
    [pay],
  );
}

/** The memo a marketplace payment carries. It leads with the listing's title so
 * it reads in history as what it is ("Seed potatoes · #71b326ed"), and carries a
 * short slice of the inquiry id so it stays unique — it doubles as the idempotency
 * key the thread screen checks, so a second tap (or the 5s poll) can't pay for the
 * same agreement twice, and two inquiries on the same listing don't collide. */
export function inquiryMemo(inquiryId: string, listingTitle: string): string {
  return `${listingTitle} · #${inquiryId.slice(0, 8)}`;
}

/**
 * Settles an agreed inquiry (T1.7.6): the buyer's payment for the price the
 * provider granted, linked to the listing. The provider agreed by *granting* the
 * inquiry; this is the buyer committing the payment, which the provider then
 * confirms via the standard M0.5 flow (confirm → settlement window → settle).
 *
 * Shares the exact path {@link useSendProposal} uses — station nonce, on-device
 * signing, authenticated transmit, one payment however often it is retried,
 * local pending overlay — differing only in the {@link inquiryMemo} and the
 * `listing_id` link the proposal carries. The screen guards against a double
 * payment by checking {@link useActivity} for that memo before offering the
 * action.
 *
 * `amountCenti` is the agreed price and may be negative: on a Commons subsidy
 * the negative proposal is a payment request the provider pays, committed by
 * their confirmation (ADR-0018).
 */
export function useSettleAgreement(): (args: {
  inquiryId: string;
  listingTitle: string;
  providerAddress: string;
  amountCenti: number;
  listingIdHex: string;
  checking?: PaymentHandle;
}) => Promise<PayResult> {
  const pay = usePay();
  return useCallback(
    ({inquiryId, listingTitle, providerAddress, amountCenti, listingIdHex, checking}) =>
      pay({
        checking,
        receiverAddress: providerAddress,
        amountCenti,
        memo: inquiryMemo(inquiryId, listingTitle),
        listingIdHex,
      }),
    [pay],
  );
}

/**
 * Returns a function that confirms an incoming proposal: it signs the
 * confirmation with the session wallet, transmits it, and overlays the local
 * `confirmed` state until the station reflects it. A retry after a lost reply
 * presents the same confirmation (see {@link confirmOnce}). Setting a proposal
 * aside is a purely local decision (see {@link useRecordDecision}) — only
 * confirmation is transmitted.
 */
export function useConfirmProposal(): (v: VerifiedProposal) => Promise<WriteResult> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  const queryClient = useQueryClient();
  const record = useRecordDecision();
  return useCallback(
    async v => {
      if (client === null || wallet === null) {
        return isConfirmationUnanswered(v.id)
          ? {ok: false, failure: appFailure('unknown', 'locked')}
          : notSent('locked');
      }
      try {
        const result = await confirmOnce(client, wallet, v);
        if (!result.ok) {
          if (result.failure.outcome === 'unknown') {
            queryClient.invalidateQueries({queryKey: ledgerKeys.root});
          }
          return result;
        }
        await record(v.id, {state: 'confirmed', confirmedAt: result.confirmedAt});
        return {ok: true};
      } catch (e) {
        return asWriteError(e);
      }
    },
    [client, wallet, queryClient, record],
  );
}

/**
 * Returns a function that vouches for a subject: it reads the station's
 * community from `whoami`, builds and signs the vouch attestation on-device
 * ({@link createSignedVouch}), and transmits it over the authenticated channel
 * (T1.4.1). Online-only like a send — the community is stamped into the signed
 * bytes, so it must be the station's authoritative value at vouch time; if the
 * station is unreachable nothing is queued and the user retries. A retry after a
 * lost reply presents the same vouch (see {@link writeOnce}).
 */
export function useSubmitVouch(): (
  subjectAddress: string,
  statement: string,
  nickname?: string,
) => Promise<
  WriteResult<{
    vouchId: string;
    community: string;
    effect?: StationVouchEffect;
    fakeCostCenti?: number;
  }>
> {
  const client = useStationClient();
  const {wallet} = useWalletSession();
  return useCallback(
    async (subjectAddress, statement, nickname) => {
      if (client === null || wallet === null) {
        return notSent('locked');
      }
      const signer = wallet.address;
      const dropped = watchForDrop(signer);
      const result = await writeOnce({
        signer,
        station: client.stationAddress,
        target: ['vouch', subjectAddress],
        choice: [statement],
        makesAnother: {forSecs: VOUCH_TAKEN_FOR_SECS},
        sign: async () => {
          const {community} = await client.whoami();
          if (community === undefined) {
            // A station that predates the community field cannot accept a vouch
            // that stamps one.
            throw new NotSentError('station-too-old');
          }
          return createSignedVouch(
            wallet,
            subjectAddress,
            community,
            statement,
            0,
            nowSecs(),
          );
        },
        submit: vouch => client.submitVouch(vouch.payloadBytes, vouch.signature),
      });
      if (!result.ok) {
        return result;
      }
      // Persist the local nickname only once the vouch is safely recorded, so
      // the browser can label this subject. A private display hint, kept on
      // this device (never part of the signed attestation).
      if (nickname && !dropped()) {
        await saveVouchNickname(subjectAddress, nickname).catch(() => {});
      }
      return {
        ok: true,
        vouchId: result.answer?.vouchId || result.record.vouchId,
        community: result.record.community,
        effect: result.answer?.effect,
        fakeCostCenti: result.answer?.fakeCostCenti,
      };
    },
    [client, wallet],
  );
}

export function asWriteError(e: unknown): {ok: false; failure: Failure} {
  return {ok: false, failure: failureFrom(e)};
}

export function notSent(problem: AppProblem): {ok: false; failure: Failure} {
  return {ok: false, failure: appFailure('not-sent', problem)};
}
