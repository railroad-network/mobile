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
      'It starts by itself once your standing reaches 2.0. Unless you’re a founder whose key has never been retired, an established member has to vouch for you first. If you’re there already, it starts with your next settled payment or vouch. You don’t need to vouch again.',
  },
  not_enrolled: {
    short: 'Not counting',
    title: 'This vouch isn’t counting',
    detail:
      'If either key has been retired, don’t bring it back for this. Vouch for the other person’s new address, or vouch again from your new one if the retired key is yours. Otherwise one of you wasn’t enrolled when you vouched, so this vouch never will count: ask whoever runs your station to enrol them, then vouch again.',
  },
  never: {
    short: 'Never counts',
    title: 'This vouch never counts',
    detail:
      'A station’s own key can’t vouch or be vouched for, and removing a member voids the vouches made before it. If the removed member has been enrolled again, vouch again.',
  },
};

export function vouchEffectWords(
  effect: StationVouchEffect | undefined,
): EffectWords | undefined {
  return effect === undefined ? undefined : EFFECTS[effect];
}
