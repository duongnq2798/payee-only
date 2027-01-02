import { PAYMENTS, type MainnetPayment } from '../landing/facts.ts';
import { percent } from './Plot.tsx';

/** "On this site, 26 Dec 2026": the amount has a column of its own. */
export function nameOf({ what }: MainnetPayment): string {
  const rest = what.replace(/^[\d.]+ USDT,? /, '');
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

const LONGEST = Math.max(...PAYMENTS.map((p) => p.seconds));

/** From the Zcash block to the USDT, as our verifier read both times. A test holds them against its files in evidence/. */
export const Ours = () => (
  <section className="tile" aria-labelledby="ours">
    <div className="tile-head">
      <h2 id="ours">How long they took</h2>
      <p className="stamp">Measured 25 and 26 Dec 2026</p>
    </div>
    <p className="tile-number">
      {Math.min(...PAYMENTS.map((p) => p.seconds))} to {LONGEST} s
      <small>from the Zcash block to the USDT</small>
    </p>
    <ol className="bars">
      {PAYMENTS.map((p) => (
        <li key={p.zcashTxid} className="bar">
          <span>{nameOf(p)}</span>
          <span>{p.seconds} s</span>
          <svg aria-hidden="true">
            <rect x={percent(p.seconds / LONGEST - 2)} y="0.5" width="200%" height="100%" />
          </svg>
        </li>
      ))}
    </ol>
    <p className="tile-note">Real payments with real money, between wallets of our own.</p>
  </section>
);
