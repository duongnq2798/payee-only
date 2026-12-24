// One payment over the simulated world, from the open request to the receipt: at every stage the steps, the word at the
// head and the band say what is true by then, and nothing that is not.
import { expect, test } from 'vitest';
import { bandOf } from '../../src/shared/Everyone.tsx';
import { headOf, stepsOf } from '../../src/shared/index.ts';
import { checksOf } from '../../src/shared/SixChecks.tsx';
import { checked, paid } from '../../src/shared/stages.ts';

test('a whole payment', async () => {
  const p = await paid();
  const cells = (s: Parameters<typeof bandOf>[0]): Array<string | undefined> => bandOf(s)?.cells.map((c) => c.value ?? c.address)?.map((v) => v?.replaceAll('\u00a0', ' ')) ?? [];
  const { payee } = p.facts.terms;
  const refund = p.ready.refund.address as string;
  const zec = `${Number(p.wallet.pay.at === 'wallet' ? p.wallet.pay.zec : 0)} ZEC`;
  const none = undefined;

  expect(cells({ payment: p.ready })).toEqual([none, none, none, none]);
  expect(cells({ payment: p.wallet })).toEqual([none, none, none, none]);
  const was = [...p.stages].map(([stage, s]) => {
    if (s.pay.at !== 'sent') throw new Error('not sent');
    const steps = stepsOf(s.pay);
    return [stage, headOf(s.pay).word, steps.filter((x) => x.mark === 'done').length, steps.find((x) => x.mark === 'now' || x.mark === 'partway')?.text, cells({ payment: s })];
  });
  expect(was).toEqual([
    ['sent', 'Sent', 1, 'Looking for it on Zcash', [none, none, none, none]],
    ['seen', 'Seen on Zcash', 2, 'Waiting for the route', [zec, refund, none, none]],
    ['converting', 'Converting', 3, 'The route converts it to USDT', [zec, refund, none, none]],
    ['delivered', 'Arrived', 4, 'Waits to be settled', [zec, refund, '48.50 USDT', none]],
    ['settled', 'Settled', 5, undefined, [zec, refund, '48.50 USDT', payee]],
  ]);
  // The times never run backwards.
  const last = [...p.stages.values()].at(-1)?.pay;
  const times = last?.at === 'sent' ? stepsOf(last).flatMap((s) => (s.time ? [s.time] : [])) : [];
  expect(times).toEqual([...times].sort());
  expect(times.length).toBeGreaterThan(3);

  const seen = await checked(p);
  const result = seen.at(-1);
  expect(cells({ receipt: seen[0] ?? null })).toEqual([none, none, none, none]);
  expect(cells({ receipt: result ?? null })).toEqual([zec, refund, '48.50 USDT', payee]);
  expect(checksOf(result ?? null).map((c) => c.word)).toEqual(Array(6).fill('Pass'));
});
