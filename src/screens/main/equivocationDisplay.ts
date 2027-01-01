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

export const equivocationCopy = {
  private: {
    heading: 'The evidence is private',
    detail:
      'Only the accused, the members who were to be paid and the jurors of its latest round can read it, so your phone hasn’t checked it. Who it names and on what basis are your station’s word.',
  },
  accused: 'Accused member',
  basis: 'Basis',
  reseatUnseen: 'You’d be asking for a new jury without having seen the evidence.',
  othersNotShown: 'The other jurors and how they rule are not shown.',
  noJurors: 'No jurors seated this round.',
  byLot: 'You were chosen by lot to judge this case.',
  noCase: {title: 'No such case', detail: 'Your station no longer knows this case.'},
  offline: 'Your station can’t be reached right now.',
};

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

/** An awaited seat once its round is over. */
export const NOT_VOTED: {label: string; variant: BadgeVariant} = {
  label: 'Did not vote',
  variant: 'neutral',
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
