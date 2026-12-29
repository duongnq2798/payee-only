import { readFileSync } from 'node:fs';
import { C, Picture } from './kit.js';

// Drawn from the record of the run, so a mark is a transaction and a point is a bill.
const run = JSON.parse(readFileSync(new URL('../../../evidence/testnet/run.json', import.meta.url), 'utf8'));
const num = (v) => v.toLocaleString('en-US');

export default () => {
  const steps = run.cases.flatMap((c) => c.steps);
  const refused = steps.filter((s) => s.expected !== 'done').length;
  const bills = run.volume.bills;
  const count = (status) => bills.filter((b) => b.status === status).length;
  const good = run.cases.filter((c) => c.ok).length;
  const p = new Picture({
    slug: 'testnet-run', w: 1200, h: 800, title: `${num(steps.length + 2 * bills.length)} transactions on BNB Smart Chain testnet`,
    lead: `${run.startedAt.slice(0, 10)}, with test tokens and the same contract code as on mainnet. Drawn from the record of the run.`,
    desc: `Left: the ${steps.length} transactions of ${run.cases.length} cases in eight groups, one mark each; ${refused} are marked as refused by the contracts, as they should be. Right: ${bills.length} bills as points, asked amount against paid amount: ${count('Paid')} paid exactly lie on the diagonal, ${count('Partial')} paid too little lie below it, ${count('Overpaid')} paid too much lie above it.`,
  });

  p.zone('cases', 40, 128, 540, 632, `${good} of ${run.cases.length} cases ended as expected`);
  const groups = [...new Set(run.cases.map((c) => c.group))];
  groups.forEach((g, i) => {
    const y = 192 + i * 62;
    const cases = run.cases.filter((c) => c.group === g);
    p.text(60, y, g.replace(/^Refused: c/, 'C'), { size: 15 });
    p.text(560, y, `${cases.length} ${cases.length === 1 ? 'case' : 'cases'}`, { size: 14.5, fill: C.ink2, anchor: 'end' });
    let x = 60;
    for (const c of cases) {
      for (const s of c.steps) {
        if (s.expected === 'done') p.raw(`<rect x="${x}" y="${y + 12}" width="13" height="13" rx="3" fill="${C.ink2}"/>`);
        else p.raw(`<path d="M${x + 2} ${y + 14}l9 9M${x + 11} ${y + 14}l-9 9" fill="none" stroke="${C.gold}" stroke-width="2.75" stroke-linecap="round"/>`);
        x += 16;
      }
      x += 4;
    }
  });
  p.raw(`<rect x="60" y="723" width="13" height="13" rx="3" fill="${C.ink2}"/><path d="M212 725l9 9M221 725l-9 9" fill="none" stroke="${C.gold}" stroke-width="2.75" stroke-linecap="round"/>`);
  p.text(82, 735, `went through: ${steps.length - refused}`, { size: 14.5, fill: C.ink2 });
  p.text(231, 735, `refused by the contracts, as it should be: ${refused}`, { size: 14.5, fill: C.ink2 });

  p.zone('bills', 600, 128, 560, 632, `${num(bills.filter((b) => b.ok).length)} of ${num(bills.length)} drawn bills recorded to the last unit`);
  const [left, right, top, foot] = [620, 1080, 218, 678];
  const X = (v) => left + (v / 5000) * (right - left);
  const Y = (v) => foot - (v / 10000) * (foot - top);
  p.text(1140, 192, 'Paid', { size: 14.5, fill: C.ink2, anchor: 'end' });
  for (const v of [0, 2500, 5000, 7500, 10000]) {
    p.raw(`<path d="M${left} ${Y(v)}H${right}" stroke="${C.line}" stroke-width="1.25"/>`, 'back');
    p.text(1140, Y(v) + 5, num(v), { size: 14.5, fill: C.ink2, anchor: 'end' });
  }
  for (const v of [0, 1000, 2000, 3000, 4000, 5000]) p.text(X(v), 702, num(v), { size: 14.5, fill: C.ink2, anchor: v === 0 ? 'start' : 'middle' });
  p.text(620, 735, 'Asked for, in test tokens. One point is one bill.', { size: 14.5, fill: C.ink2 });
  const units = (v) => Number(BigInt(v) / 10n ** 14n) / 10000;
  for (const status of ['Partial', 'Overpaid', 'Paid']) {
    const d = bills.filter((b) => b.status === status).map((b) => `<circle cx="${X(units(b.amount)).toFixed(1)}" cy="${Y(units(b.paid)).toFixed(1)}" r="4"/>`);
    p.raw(`<g fill="${status === 'Paid' ? C.gold : C.ink2}" stroke="${C.ground2}" stroke-width="1">${d.join('')}</g>`);
  }
  p.text(636, 252, `${count('Overpaid')} paid too much`, { size: 15 });
  p.text(636, 276, `${count('Paid')} paid exactly: the line`, { size: 15, fill: C.gold });
  p.text(636, 300, `${count('Partial')} paid too little`, { size: 15 });
  return p;
};
