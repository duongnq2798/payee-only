import { describe, expect, test } from 'vitest';
import { headOf, stepsOf, type Sent } from '../../src/shared/index.ts';
import { START, paid, type Stage } from '../../src/shared/stages.ts';

const { stages } = await paid();
const settled = stages.get('settled')?.pay;
if (settled?.at !== 'sent') throw new Error('not sent');
const MINUTE = 60_000;
/** The five events, each a minute after the one before. */
const SINCE = { seen: START + MINUTE, converting: START + 2 * MINUTE, delivered: START + 3 * MINUTE, settled: START + 4 * MINUTE, refunded: START + 5 * MINUTE, failed: START + 5 * MINUTE, short: START + 5 * MINUTE };
const sent = (stage: Stage, more: Partial<Sent['track']> = {}, sentAt: number | null = START): Sent => ({ ...settled, sentAt, track: { ...settled.track, stage, polling: true, since: SINCE, ...more } });

const DONE = ['Sent from the wallet', 'Seen on Zcash', 'Taken by the route', 'Arrived on BNB Chain', 'Settled to the payee'];
/** The table "The five steps" of docs/WEB.md: how many have happened, what is under way, and the head. */
const ROWS: Array<[Stage, happened: number, next: [mark: string, text: string] | null, head: [mark: string, word: string], ends?: true]> = [
  ['sent', 1, ['now', 'Looking for it on Zcash'], ['now', 'Sent']],
  ['seen', 2, ['now', 'Waiting for the route'], ['now', 'Seen on Zcash']],
  ['converting', 3, ['now', 'The route converts it to USDT'], ['now', 'Converting']],
  ['delivered', 4, ['partway', 'Waits to be settled'], ['partway', 'Arrived']],
  ['settled', 5, null, ['done', 'Settled']],
  ['refunded', 3, ['refused', 'Did not arrive on BNB Chain'], ['refused', 'Refunded'], true],
  ['failed', 3, ['refused', 'Did not arrive on BNB Chain'], ['refused', 'Failed'], true],
  ['short', 2, ['refused', 'Not taken by the route'], ['refused', 'Too little ZEC'], true],
];

describe('the five steps', () => {
  test.each(ROWS)('%s', (stage, happened, next, [mark, word], ends) => {
    const steps = stepsOf(sent(stage));
    const waits = ends ? [] : DONE.slice(happened + 1).map((text) => ['waiting', text]);
    expect(steps.map((s) => [s.mark, s.text])).toEqual([...DONE.slice(0, happened).map((text) => ['done', text]), ...(next ? [next] : []), ...waits]);
    expect(headOf(sent(stage))).toEqual({ mark, word });
  });

  test.each(ROWS)('%s, when the page has stopped looking: no ring turns', (stage) => {
    const still = sent(stage, { polling: false });
    expect([headOf(still).mark, ...stepsOf(still).map((s) => s.mark)]).not.toContain('now');
    expect(stepsOf(still).map((s) => s.text)).toEqual(stepsOf(sent(stage)).map((s) => s.text));
  });

  test('a step that has happened has its time, the others have none', () => {
    expect(stepsOf(sent('converting')).map((s) => s.time?.replaceAll('\u00a0', ' '))).toEqual(['10:30 UTC', '10:31 UTC', '10:32 UTC', undefined, undefined]);
    expect(stepsOf(sent('refunded')).at(-1)?.time?.replaceAll('\u00a0', ' ')).toBe('10:35 UTC');
  });

  test('without a time an event is done', () => {
    const [first, second] = stepsOf(sent('converting', { since: {} }, null));
    expect([first, second]).toEqual([{ mark: 'done', word: 'Done', text: 'Sent from the wallet' }, { mark: 'done', word: 'Done', text: 'Seen on Zcash' }]);
  });

  test('a time of another day names its day, and so does every time when the first is not known', () => {
    const next = START + 24 * 60 * MINUTE;
    const times = (s: Sent): Array<string | undefined> => stepsOf(s).map((x) => x.time?.replaceAll('\u00a0', ' '));
    expect(times(sent('settled', { since: { ...SINCE, settled: next } }))).toEqual(['10:30 UTC', '10:31 UTC', '10:32 UTC', '10:33 UTC', '4 Jan 2027, 10:30 UTC']);
    expect(times(sent('seen', {}, null)).slice(0, 2)).toEqual([undefined, '3 Jan 2027, 10:31 UTC']);
  });
});
