/**
 * Copy shared by the equivocation case list and detail (ADR-0025): one table
 * per concept, so a new basis, resolution or seat verdict fails to type-check
 * until it has its label.
 */
import type {BadgeVariant} from '../../components';
import type {
  EquivocationBasis,
  EquivocationResolution,
  EquivocationSeatVerdict,
} from '../../network/StationClient';

export const BASIS_LABEL: Record<EquivocationBasis, string> = {
  cert_overspend: 'Spent past a headroom certificate',
  cert_return: 'Spent past what a certificate return declared',
  outbox_fork: 'Signed two different entries at one position',
};

export const RESOLUTION_BADGE: Record<
  EquivocationResolution,
  {label: string; variant: BadgeVariant}
> = {
  pending: {label: 'Jury sitting', variant: 'info'},
  lapsed: {label: 'Lapsed', variant: 'warning'},
  confirmed: {label: 'Confirmed', variant: 'danger'},
  overturned: {label: 'Overturned', variant: 'success'},
};

export const SEAT_BADGE: Record<EquivocationSeatVerdict, {label: string; variant: BadgeVariant}> = {
  overturn: {label: 'Overturn', variant: 'success'},
  confirm: {label: 'Confirm', variant: 'danger'},
  awaiting: {label: 'Awaiting', variant: 'neutral'},
};

const EVIDENCE_KIND_LABEL: Record<string, string> = {
  'rrn.tx.proposal': 'Spend',
  'rrn.credit.cert_return': 'Certificate return',
  'rrn.dtn.outbox': 'Outbox entry',
};

/** A signed record kind in words, or the kind itself when it has no label. */
export function evidenceKindLabel(kind: string): string {
  return EVIDENCE_KIND_LABEL[kind] ?? kind;
}
