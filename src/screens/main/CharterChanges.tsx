/** What an amendment changes, in the app's words, above the author's. */
import {View} from 'react-native';

import {Text} from '../../components';
import type {CharterChange, CharterValue} from '../../crypto/ffi';
import {isolateMemberClause} from '../../text/memberText';
import {useTheme} from '../../theme';

const percent = (n: number) => `${n}%`;
const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
const length = (secs: number) => {
  if (secs % 86400 === 0) {
    return days(secs / 86400);
  }
  if (secs % 3600 === 0) {
    return secs === 3600 ? '1 hour' : `${secs / 3600} hours`;
  }
  return `${secs} seconds`;
};

/** Each Charter field a change can name: what it is, and how a number reads. */
const FIELDS: Record<string, [string, (n: number) => string]> = {
  community_id: ['The community’s name', String],
  founding_principles: ['Founding principles', String],
  rights_floor: ['Rights every member has', String],
  voting_mechanism: ['How votes are counted', String],
  statute_quorum_pct: ['Voters who must take part for a rule to pass', percent],
  statute_approval_pct: ['Yes votes a rule needs', percent],
  deliberation_window_days: ['How long a rule is open', days],
  implementation_delay_days: ['Wait before a passed rule or charter change starts', days],
  emergency_threshold_pct: ['Yes votes an emergency measure needs', percent],
  emergency_window_secs: ['How long an emergency measure is open', length],
  emergency_declaration_pct: ['Voters who must sign to declare an emergency', percent],
  emergency_quorum_pct: ['Voters who must take part in an emergency measure', percent],
  max_consecutive_renewals: ['Times an emergency can be renewed', String],
  charter_quorum_pct: ['Voters who must take part to change the charter', percent],
  charter_approval_pct: ['Yes votes needed to change the charter', percent],
  charter_deliberation_window_days: ['How long a charter change is open', days],
  founders: ['Founders', String],
};

/** `a` without one of each entry of `b`. */
function without(a: string[], b: string[]): string[] {
  const left = [...b];
  return a.filter(entry => {
    const at = left.indexOf(entry);
    if (at === -1) {
      return true;
    }
    left.splice(at, 1);
    return false;
  });
}

const quoted = (entry: string) => `“${isolateMemberClause(entry)}”`;

/** What differs between two lists, in entries, repeats and order. */
function listLines(from: string[], to: string[]): string[] {
  const removed = without(from, to);
  const added = without(to, from);
  const reordered =
    JSON.stringify(without(from, removed)) !== JSON.stringify(without(to, added));
  return [
    ...removed.map(entry =>
      to.includes(entry) ? `Listed once fewer: ${quoted(entry)}` : `Removed: ${quoted(entry)}`,
    ),
    ...added.map(entry =>
      from.includes(entry) ? `Listed once more: ${quoted(entry)}` : `Added: ${quoted(entry)}`,
    ),
    ...(reordered ? ['The entries that stay are also in another order.'] : []),
  ];
}

function linesOf({field, from, to, effect}: CharterChange): string[] {
  const [label, number] = Object.prototype.hasOwnProperty.call(FIELDS, field)
    ? FIELDS[field]
    : [field, String];
  if (effect.tag === 'Reordered') {
    return [`${label}: the same entries, in another order.`];
  }
  const fixed = 'Fixed when the charter was founded, so this has no effect.';
  if (from.tag === 'Entries' && to.tag === 'Entries') {
    return [
      effect.tag === 'FixedAtFounding' ? `${label}. ${fixed}` : label,
      ...listLines(from.value, to.value),
    ];
  }
  const say = (value: CharterValue) =>
    value.tag === 'Count'
      ? number(value.value)
      : value.tag === 'Words'
      ? quoted(value.value)
      : value.value.map(quoted).join(', ');
  const written = `written ${say(from)} → ${say(to)}`;
  switch (effect.tag) {
    case 'AsWritten':
      return [`${label}: ${say(from)} → ${say(to)}`];
    case 'InForce':
      return [
        `${label}: ${written}. In practice it goes from ${number(effect.from)} to ${number(
          effect.to,
        )}.`,
      ];
    case 'NoEffect':
      return [`${label}: ${written}. No effect: it stays ${number(effect.inForce)}.`];
    case 'FixedAtFounding':
      return [`${label}: ${written}. ${fixed}`];
  }
}

export function CharterChanges({changes}: {changes: CharterChange[]}) {
  const theme = useTheme();
  return (
    <View style={{gap: theme.spacing.sm}}>
      {changes.map(change => (
        <View key={change.field}>
          {linesOf(change).map((line, i) => (
            <Text key={i} variant="body" color={theme.colors.text}>
              {line}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}
