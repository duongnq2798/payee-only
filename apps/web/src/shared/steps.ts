// A payment that was sent, as five events (docs/WEB.md section 3, "The five steps").
import type { PayView, TrackView } from '@payeeonly/session';
import { clock, day, moment } from '../ground/format.ts';
import type { MarkState } from '../kit/mark.tsx';
import type { Step } from '../kit/steps.tsx';
import type { Reach, StepId } from '../path/index.ts';

export type Sent = Extract<PayView, { at: 'sent' }>;

type Stage = TrackView['stage'];
interface Event {
  stage: Stage;
  /** When it has happened; before that, the same words in the colour of what waits. */
  text: string;
  /** While it is the next one. */
  next: string;
  /** At the head of the sheet, once it has happened. */
  head: string;
}
const EVENTS: readonly Event[] = [
  { stage: 'sent', text: 'Sent from the wallet', next: '', head: 'Sent' },
  { stage: 'seen', text: 'Seen on Zcash', next: 'Looking for it on Zcash', head: 'Seen on Zcash' },
  { stage: 'converting', text: 'Taken by the route', next: 'Waiting for the route', head: 'Converting' },
  { stage: 'delivered', text: 'Arrived on BNB Chain', next: 'The route converts it to USDT', head: 'Arrived' },
  { stage: 'settled', text: 'Settled to the payee', next: 'Waits to be settled', head: 'Settled' },
];
/** The ends without the money: at which event the list stops, and what is true of it instead. */
const ENDS: Partial<Record<Stage, { at: number; text: string; head: string }>> = {
  refunded: { at: 3, text: 'Did not arrive on BNB Chain', head: 'Refunded' },
  failed: { at: 3, text: 'Did not arrive on BNB Chain', head: 'Failed' },
  short: { at: 2, text: 'Not taken by the route', head: 'Too little ZEC' },
};
const happened = (stage: Stage): number => EVENTS.findIndex((e) => e.stage === stage) + 1;

/** How far the money has come, for the picture: an end without the money leaves it where it was seen last. */
export const reachOf = ({ track }: Sent): Reach => (ENDS[track.stage]?.at ?? happened(track.stage)) as Reach;
/** What the picture says at the gate where a payment has ended, in the word of the head. */
export const endAt = ({ track }: Sent): { gate: StepId; word: string } | null => {
  const end = ENDS[track.stage];
  return end ? { gate: EVENTS[end.at]?.stage as StepId, word: end.head } : null;
};

/** The ring turns only while this page looks. Money that has arrived waits for a person, who has to settle it. */
const ringOf = ({ stage, polling }: TrackView): MarkState => (polling && stage !== 'delivered' ? 'now' : 'partway');

/** The word at the head of the sheet, with its mark. */
export function headOf({ track }: Sent): { mark: MarkState; word: string } {
  const end = ENDS[track.stage];
  if (end) return { mark: 'refused', word: end.head };
  return { mark: track.stage === 'settled' ? 'done' : ringOf(track), word: EVENTS[happened(track.stage) - 1]?.head ?? '' };
}

export function stepsOf({ track, sentAt }: Sent): Step[] {
  /** A time of the day the payment was sent needs no date. */
  const time = (ms: number | null | undefined): Pick<Step, 'time'> => {
    if (ms === null || ms === undefined) return {};
    return { time: sentAt !== null && day(ms) === day(sentAt) ? clock(ms) : moment(ms) };
  };
  const end = ENDS[track.stage];
  const count = end ? end.at : happened(track.stage);
  const steps = EVENTS.map((e, i): Step => {
    if (i < count) return { mark: 'done', word: 'Done', text: e.text, ...time(i === 0 ? sentAt : track.since[e.stage]) };
    if (i > count) return { mark: 'waiting', word: 'Waiting', text: e.text };
    if (end) return { mark: 'refused', word: end.head, text: end.text, ...time(track.since[track.stage]) };
    const mark = ringOf(track);
    return { mark, word: mark === 'now' ? 'Under way' : 'Waiting', text: e.next };
  });
  return end ? steps.slice(0, end.at + 1) : steps;
}
