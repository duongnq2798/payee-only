// The time of the reader beside a time in UTC. Apart from format.ts, so that the first load of /pay does not carry it.
import { clock, day } from './format.ts';

/** "19:00 where you are", with the day once that is another one. `ahead`: how far the clock there is ahead of UTC. */
export function whereYouAre(at: number, ahead: number): string {
  const [there, here] = [at + ahead, at].map(day) as [string, string];
  const hour = clock(at + ahead).slice(0, 5);
  return there === here ? `${hour} where you are` : `${hour} on ${there.slice(0, -5)} where you are`;
}
