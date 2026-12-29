// The film of the app, press by press. It lies on this site like every other file, so who watches it is told to nobody.
import { FILM_ELSEWHERE } from '../ground/links.ts';

export const FILM = { file: '/film.mp4', picture: '/film.jpg', words: '/film.vtt', elsewhere: FILM_ELSEWHERE } as const;

export interface Part {
  name: string;
  /** Where it begins in the film, in seconds. */
  at: number;
}
/** The names stand in the film as well, "1 of 5" and so on. */
export const PARTS: readonly Part[] = [
  { name: 'The payee asks', at: 0 },
  { name: 'The payer pays', at: 36.3 },
  { name: 'Anyone checks', at: 107.8 },
  { name: 'Try to cheat', at: 143.5 },
  { name: 'A real payment', at: 157.6 },
];
export const LENGTH = 179.3;

/** 36.3 is "0:36", as the player counts. */
export const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const endOf = (part: number): number => PARTS[part + 1]?.at ?? LENGTH;
/** The part that runs at this second. A jump can land a hair before the second it was sent to. */
export const partAt = (seconds: number): number => PARTS.findLastIndex((p) => seconds >= p.at - 0.05);
/** How much of a part has been shown, from 0 to 1. */
export const shownOf = (part: number, seconds: number): number => {
  const from = PARTS[part]?.at ?? 0;
  return Math.min(1, Math.max(0, (seconds - from) / (endOf(part) - from)));
};
