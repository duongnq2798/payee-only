// What stays shielded, in the pool, and what everyone sees, in type. The facts are those of the example: first.ts has them.
import { shortHex } from '../ground/format.ts';
import { PoolPicture } from '../path/index.ts';
import { SHIELDED } from '../shared/Stays.tsx';
import { SEEN } from './first.ts';
import { Section } from './Section.tsx';

/** docs/SPEC.md section 2, word for word. */
export const PRIVACY =
  "The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.";

export const Visible = () => (
  <Section id="seen" title="What everyone sees, what stays shielded" lead={<p className="text-ink">{PRIVACY}</p>}>
    <div className="sides">
      <div className="pool">
        <h3 className="text-title">Stays shielded</h3>
        <div className="pool-place">
          <PoolPicture className="pool-picture" />
          <ul>
            {SHIELDED.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
        </div>
      </div>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h3 className="text-title">Everyone can see</h3>
          <span className="example-tag">Example</span>
        </div>
        <dl className="public">
          {SEEN.map((fact) => (
            <div key={fact.name}>
              <dt>{fact.name}</dt>
              {'address' in fact ? (
                <dd className="font-mono">{shortHex(fact.address)}</dd>
              ) : (
                <>
                  <dd>{fact.value}</dd>
                  <dd className="public-time">{fact.time}</dd>
                </>
              )}
            </div>
          ))}
        </dl>
        <div className="mt-6 grid gap-3 text-small text-ink-2">
          <p>From the moment the ZEC is sent, the public record of the route, NEAR Intents, names the refund address, the amount and the address of the request.</p>
          <p>What comes back to the refund address is public too, and two payments with the same refund address can be linked to each other.</p>
        </div>
      </div>
    </div>
  </Section>
);
