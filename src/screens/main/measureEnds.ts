const DAY = 86400;
/** A measure's vote takes a day, and the two clocks may differ by five minutes. */
const VOTE_AND_SKEW = DAY + 5 * 60;
/** How far past its emergency a measure may last (ADR-0023). */
const PAST_THE_EMERGENCY = 7 * DAY;

/**
 * The ends a measure may be given: the end of each day that falls after its vote
 * can have closed, and the latest the station takes (ADR-0056). `emergencyEnds`
 * is that of the first emergency in force, which is the one a measure comes
 * under.
 */
export function measureEnds(now: number, emergencyEnds: number): number[] {
  const soonest = now + VOTE_AND_SKEW;
  const latest = emergencyEnds + PAST_THE_EMERGENCY;
  const ends: number[] = [];
  const day = new Date(soonest * 1000);
  for (;;) {
    day.setHours(23, 59, 0, 0);
    const end = day.getTime() / 1000;
    // Within a minute of the latest it would read the same.
    if (end > latest - 60) {
      break;
    }
    if (end > soonest) {
      ends.push(end);
    }
    day.setDate(day.getDate() + 1);
  }
  if (latest > soonest) {
    ends.push(latest);
  }
  return ends;
}
