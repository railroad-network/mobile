import type {StationVouchEffect} from '../../network/StationClient';

interface EffectWords {
  short: string;
  title: string;
  detail: string;
}

const EFFECTS: Record<StationVouchEffect, EffectWords> = {
  counts: {
    short: 'Counts',
    title: 'This vouch counts',
    detail: 'It counts toward their standing.',
  },
  waiting: {
    short: 'Waiting to count',
    title: 'This vouch doesn’t count yet',
    detail:
      'It starts by itself once you are vouched for and your standing reaches 2.0. If both are true already, it starts with your next settled payment or vouch. You don’t need to vouch again.',
  },
  not_enrolled: {
    short: 'Doesn’t count',
    title: 'This vouch doesn’t count',
    detail:
      'One of you wasn’t enrolled when you vouched, or isn’t now. Ask whoever runs your station to enrol you both, then vouch again.',
  },
  never: {
    short: 'Never counts',
    title: 'This vouch never counts',
    detail:
      'A station’s own key can’t vouch or be vouched for, and removing a member voids the vouches made before it. If the removed member has been enrolled again, vouch again.',
  },
};

/** `undefined` where the station says nothing, or something this app doesn't know. */
export function vouchEffectWords(effect: string | undefined): EffectWords | undefined {
  return effect !== undefined && Object.prototype.hasOwnProperty.call(EFFECTS, effect)
    ? EFFECTS[effect as StationVouchEffect]
    : undefined;
}
