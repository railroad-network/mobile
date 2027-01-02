import {useCharter, useIdentity, useReputation} from '../../ledger';
import {memberIsEligibleVoter} from './governanceDisplay';

/**
 * Whether this member can act in the community's decisions (ADR-0015). Nobody
 * is told no before their standing has been read.
 */
export function useVoter(): 'yes' | 'no' | 'unknown' {
  const identity = useIdentity();
  const reputation = useReputation();
  const charter = useCharter();
  const bootstrap = identity.data?.bootstrap;
  if (bootstrap === undefined || charter.data?.published !== true) {
    return 'unknown';
  }
  const eligible = memberIsEligibleVoter({
    ownAddress: identity.data?.address,
    established: reputation.data !== undefined && reputation.data.band !== 'New',
    inGrace: bootstrap.inGrace,
    founders: charter.data.founders,
  });
  if (eligible) {
    return 'yes';
  }
  return reputation.data === undefined ? 'unknown' : 'no';
}
