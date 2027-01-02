/** What an amendment changes, in the app's words, above the author's. */
import {StyleSheet, View} from 'react-native';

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

/** One thing said: the app's words, and the member's text they are about. */
interface Line {
  say: string;
  clause?: string;
}

/** The length of the longest sequence both lists hold in the same order. */
function inSameOrder(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const entry of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = entry === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
  }
  return row[b.length];
}

/** What differs between two lists, in entries, repeats and order. */
function listLines(from: string[], to: string[]): Line[] {
  const removed = without(from, to);
  const added = without(to, from);
  const stay = from.length - removed.length;
  return [
    ...removed.map(clause => ({
      say: to.includes(clause) ? 'Listed once fewer:' : 'Removed:',
      clause,
    })),
    ...added.map(clause => ({
      say: from.includes(clause) ? 'Listed once more:' : 'Added:',
      clause,
    })),
    ...(inSameOrder(from, to) < stay
      ? [{say: 'The entries that stay are also in another order.'}]
      : []),
  ];
}

function linesOf({field, from, to, effect}: CharterChange): Line[] {
  const [label, number] = Object.prototype.hasOwnProperty.call(FIELDS, field)
    ? FIELDS[field]
    : [field, String];
  if (effect.tag === 'Reordered') {
    return [{say: `${label}: the same entries, in another order.`}];
  }
  const fixed = 'Fixed when the charter was founded, so this has no effect.';
  if (from.tag === 'Entries' && to.tag === 'Entries') {
    return [
      {say: effect.tag === 'FixedAtFounding' ? `${label}. ${fixed}` : label},
      ...listLines(from.value, to.value),
    ];
  }
  if (from.tag === 'Words' && to.tag === 'Words') {
    return [
      {say: effect.tag === 'FixedAtFounding' ? `${label}. ${fixed}` : label},
      {say: 'From:', clause: from.value},
      {say: 'To:', clause: to.value},
    ];
  }
  const say = (value: CharterValue) =>
    value.tag === 'Count' ? number(value.value) : isolateMemberClause(String(value.value));
  const written = `written ${say(from)} → ${say(to)}`;
  switch (effect.tag) {
    case 'AsWritten':
      return [{say: `${label}: ${say(from)} → ${say(to)}`}];
    case 'InForce':
      return [
        {
          say: `${label}: ${written}. In practice it goes from ${number(effect.from)} to ${number(
            effect.to,
          )}.`,
        },
      ];
    case 'NoEffect':
      return [{say: `${label}: ${written}. No effect: it stays ${number(effect.inForce)}.`}];
    case 'FixedAtFounding':
      return [{say: `${label}: ${written}. ${fixed}`}];
  }
}

/** Whether a change has clauses to show: the author's text, of any length. */
const hasClauses = ({from, effect}: CharterChange) =>
  from.tag !== 'Count' && effect.tag !== 'Reordered';

/** How many entries a change touches, without a word of the author's. */
function countOf(change: CharterChange): string {
  const lines = linesOf(change);
  const said = (say: string) => lines.filter(line => line.say === say).length;
  const removed = said('Removed:');
  const added = said('Added:');
  const repeats = said('Listed once fewer:') + said('Listed once more:');
  const parts = [
    removed > 0 && `${removed} removed`,
    added > 0 && `${added} added`,
    repeats > 0 && `${repeats} repeated more or less often`,
  ].filter(Boolean);
  return `${FIELDS[change.field]?.[0] ?? change.field}: ${parts.join(', ') || 'changed'}.`;
}

/**
 * Every change is named first, in lines no clause can lengthen, so that none can
 * be pushed out of sight. The clauses follow.
 */
export function CharterChanges({changes}: {changes: CharterChange[]}) {
  const theme = useTheme();
  const say = (text: string, key: string | number) => (
    <Text key={key} variant="body" color={theme.colors.text}>
      {text}
    </Text>
  );
  const name = (text: string, key: string | number) => (
    <Text key={key} variant="bodyLarge" color={theme.colors.text} style={styles.named}>
      {text}
    </Text>
  );
  return (
    <View style={{gap: theme.spacing.sm}}>
      {changes
        .filter(change => !hasClauses(change))
        .flatMap(change =>
          linesOf(change).map((line, i) => name(line.say, `${change.field}${i}`)),
        )}
      {changes.filter(hasClauses).map(change => name(countOf(change), change.field))}
      {changes.filter(hasClauses).map(change => (
        <View key={`${change.field} clauses`}>
          {linesOf(change).map(({say: words, clause}, i) => (
            <View key={i}>
              {say(words, 'say')}
              {clause !== undefined && (
                <View
                  style={[
                    styles.clause,
                    {borderLeftColor: theme.colors.borderStrong, paddingLeft: theme.spacing.sm},
                  ]}>
                  <Text
                    variant="body"
                    color={theme.colors.textSecondary}
                    accessibilityLabel={`The author’s text: ${isolateMemberClause(
                      clause,
                    )} End of the author’s text.`}>
                    {isolateMemberClause(clause)}
                  </Text>
                </View>
              )}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  clause: {borderLeftWidth: 3},
  named: {fontWeight: '600'},
});
