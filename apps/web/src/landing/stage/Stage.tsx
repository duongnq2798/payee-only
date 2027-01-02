// The first four scenes: the promise, what stays shielded, the crossing, and six checks at one address. All of it is text and
// stands in the document. stage.ts finds its anchors (`data-at`, `data-side`, `data-scene` …) and draws between them; for who
// does not get the moving picture, stage.css puts the still ones there.
import { DEPLOYED } from '../../ground/deployment.ts';
import { bnbTx, zcashTx } from '../../ground/links.ts';
import { groups, shortHex, usdt } from '../../ground/format.ts';
import { Button, Link } from '../../kit/index.ts';
import { pathOf } from '../../pages.ts';
import { CHECK_GATES, GATE_NAMES } from '../../path/index.ts';
import { SIMULATION, WAYS_IN } from '../../shared/simulation.ts';
import { SHIELDED } from '../../shared/Stays.tsx';
import { PAYMENTS } from '../facts.ts';
import { CHECKS, FIRST, SEEN } from '../first.ts';
import { HeadOver } from '../HeadOver.tsx';
import { TYPED } from '../run.ts';
import { PX } from './signs.ts';
import { WORLDS, namesIn, type WorldName } from './still.ts';

/** docs/SPEC.md section 2, word for word. */
export const PRIVACY =
  "The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.";

// Marked as pure: no browser draws this file, and what is worked out here would stay in its script.
const AMOUNT = /* @__PURE__ */ usdt(FIRST.amount);
const PAYEE = /* @__PURE__ */ shortHex(TYPED.payee);
/** The address in two rows, as it stands on the slab and under it. */
const ROWS = /* @__PURE__ */ ((pieces) => [pieces.slice(0, 5), pieces.slice(5)])(/* @__PURE__ */ groups(FIRST.address));
const NAMES = /* @__PURE__ */ CHECK_GATES.map((id) => GATE_NAMES[id]);
/** A sentence does not say the name again that stands over it. */
const sentence = (i: number): string => (CHECKS[i] ?? '').replace(`${NAMES[i]}: m`, 'M');

const Example = () => <span className="example-tag">Example</span>;
const Rows = () => (
  <>
    {ROWS.map((row) => (
      <span key={row[0]}>
        {row.map((piece, i) => (
          <span key={i}>{piece}</span>
        ))}
      </span>
    ))}
  </>
);
const Fact = ({ name, value, time }: { name: string; value: string; time?: string }) => (
  <div>
    <dt>{name}</dt>
    <dd>{value}</dd>
    {time && <dd className="stage-time">{time}</dd>}
  </div>
);
/** The dome of points, and what it is. stage.ts takes the name away while the pool is under way. */
const Pool = () => (
  <div className="stage-pool" data-at="pool">
    <p className="stage-name" data-name data-quiet>
      Zcash, shielded pool
    </p>
  </div>
);

/** The head over the clear side of a scene that stands still, in a box with the cut of that side. While the page moves one edge
 *  goes through the head, and the script cuts the one of all four scenes. */
const Over = ({ side }: { side?: 'clear' | undefined }) => (
  <div className="stage-over" data-ground="clear">
    <HeadOver side={side} />
  </div>
);

/** What stands written in the world: on the gates, on the address, on the payee. */
const Signs = () => (
  <div className="stage-signs" data-ground="clear">
    {NAMES.map((name, i) => (
      <p key={name} data-sign={i}>
        {name}
      </p>
    ))}
    <p data-sign="home">
      <b>{AMOUNT} USDT</b>
      {ROWS.map((row) => (
        <i key={row[0]}>{row.join(' ')}</i>
      ))}
    </p>
    <p data-sign="payee">
      <b>Payee</b>
      <i>{PAYEE}</i>
    </p>
  </div>
);
/** The same writing on a picture that stands still. Each line by its base, in the type of the signs. */
function World({ name }: { name: WorldName }) {
  const { w, h } = WORLDS[name];
  return (
    <svg className="stage-world" data-world={name} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {namesIn(name).map(([id, transform]) => (
        <g key={id} data-slab={Number.isNaN(Number(id)) || undefined} transform={transform}>
          {id === 'home' || id === 'payee' ? (
            <>
              <text y={id === 'home' ? 95 : 61} data-large={id}>
                {id === 'home' ? `${AMOUNT} USDT` : 'Payee'}
              </text>
              {(id === 'home' ? ROWS.map((row) => row.join(' ')) : [PAYEE]).map((line, i) => (
                <text key={line} y={(id === 'home' ? 163 : 121) + i * 1.28 * PX} data-code>
                  {line}
                </text>
              ))}
            </>
          ) : (
            <text y={0.84 * PX}>{NAMES[Number(id)]}</text>
          )}
        </g>
      ))}
    </svg>
  );
}

const Opening = () => (
  <section className="stage-promise" data-scene="promise" aria-labelledby="promise">
    <Pool />
    <h1 id="promise" data-quiet>
      Request USDT, <br />
      get paid from <br />
      shielded ZEC
    </h1>
    <p className="stage-lead" data-quiet>
      Send a link for an exact amount on BNB Chain. The payer approves one payment in Noir{'\u00a0'}Wallet. Anyone can check the{'\u00a0'}receipt.
    </p>
    <p className="stage-ways" data-quiet>
      {WAYS_IN.map(({ href, text }, i) => (
        // The simulation is here already, further down: nobody has to leave the page to try it. The button of the head that leads
        // to the page of the simulation has the other name.
        <Button key={href} kind={i === 0 ? 'gold' : 'outline'} href={href === SIMULATION.href ? '#three' : href}>
          {href === SIMULATION.href ? 'Go through a payment' : text}
        </Button>
      ))}
    </p>
    <p className="stage-real" data-quiet>
      {PAYMENTS[0] && (
        <>
          <Link href={pathOf('live')}>{PAYMENTS.length} real payments<span className="stage-where"> on mainnet</span></Link>
          {/* The newest of them in the explorers: real before anybody reads on. */}
          <span className="stage-seen">
            <Link away href={zcashTx(PAYMENTS[0].zcashTxid)} name="Zcash tx of the newest payment">
              Zcash tx
            </Link>
            <Link away href={bnbTx(PAYMENTS[0].settledIn)} name="BNB Chain tx of the newest payment">
              BNB Chain tx
            </Link>
          </span>
        </>
      )}
      {DEPLOYED === null && <Link href="#evidence">The contracts are not on BNB Chain yet</Link>}
    </p>
    {/* Whatever moves by itself for longer than five seconds can be stopped (WCAG 2.2.2). stage.ts listens to it. */}
    <button type="button" className="stage-pause" data-pause data-quiet>
      <svg viewBox="0 0 14 14" aria-hidden="true">
        <path className="stage-on" d="M2 1h3.5v12H2zM8.5 1H12v12H8.5z" fill="currentColor" />
        <path className="stage-off" d="M2.5 1l10 6-10 6z" fill="currentColor" />
      </svg>
      <span data-word>Pause</span>
      <span className="sr-only"> the picture</span>
    </button>
    <article className="stage-request" data-ground="clear" data-side="clear" aria-label="Example of a request">
      <i className="stage-edge" data-at="edge" />
      <i className="stage-second" data-at="second" />
      <header className="stage-what">
        <h2>Request</h2>
        <Example />
      </header>
      <dl className="stage-terms">
        <Fact name="Payee" value={PAYEE} />
        <div>
          <dt>Address of this request</dt>
          <dd className="stage-address">
            <Rows />
          </dd>
        </div>
      </dl>
      <div className="stage-band" data-at="band" />
      <p className="stage-asked">
        <span className="stage-hollow">{AMOUNT}</span> <span className="stage-unit">USDT on BNB Chain</span>
      </p>
    </article>
    <Over />
  </section>
);

const Shielded = () => (
  <section className="stage-shielded" data-scene="shielded" aria-labelledby="stays">
    <Pool />
    <div data-side="dark">
      <h2 id="stays" data-quiet>
        Stays shielded
      </h2>
      <ul>
        {SHIELDED.map((what, i) => (
          <li key={what}>
            {/* With the first of them the edge leaves the scene before. */}
            <span data-quiet data-at={i === 0 ? 'late' : undefined}>
              {what}
            </span>
          </li>
        ))}
      </ul>
      <p className="stage-lead" data-quiet>
        {PRIVACY}
      </p>
      <p className="stage-real" data-quiet>
        <Link href="#public">What does a payment make public?</Link>
      </p>
    </div>
  </section>
);

const Crossing = () => {
  const [sent, refund, arrived, payee] = SEEN.map((fact) => <Fact key={fact.name} {...('address' in fact ? { name: fact.name, value: shortHex(fact.address) } : fact)} />);
  return (
    <section className="stage-crossing" data-scene="crossing" aria-labelledby="seen">
      <div className="stage-pane" data-at="pane">
        <div className="stage-dark" data-side="dark">
          <div className="stage-pool" data-at="pool" />
          <p className="stage-amount stage-points" aria-hidden="true">
            {AMOUNT}
          </p>
        </div>
        <div className="stage-clear" data-ground="clear" data-side="clear">
          <i className="stage-edge" data-at="edge" />
          <i className="stage-whole" data-at="whole" />
          <div className="stage-sees">
            <h2 id="seen">
              Everyone <br />
              can see
            </h2>
            <Example />
          </div>
          <p className="stage-amount" aria-hidden="true">
            <span data-at="amount">{AMOUNT}</span>
          </p>
          <div className="stage-band" data-at="band" />
          <dl className="stage-came">
            {/* What has a time first: on a phone the edge leaves the lower lines more room. */}
            {sent}
            {arrived}
            {refund}
            {payee}
          </dl>
        </div>
        <Over />
      </div>
    </section>
  );
};

const Checks = () => (
  <section className="stage-checks" data-ground="clear" data-scene="checks" aria-labelledby="six">
    <div className="stage-pane" data-at="pane">
      <h2 id="six" data-at="say">
        Six checks, <br />
        one address
      </h2>
      <div className="stage-proof" data-at="say">
        <p className="stage-lead">It rests on public data, not on our word.</p>
        <p className="stage-count">
          {/* It counts while the payment passes. Who hears the page hears what it comes to. */}
          <span aria-hidden="true">
            <b data-count>{NAMES.length}</b> of {NAMES.length} pass
          </span>
          <span className="sr-only">
            {NAMES.length} of {NAMES.length} pass
          </span>{' '}
          <Example />
        </p>
        <World name="gates-wide" />
        <World name="gates-tall" />
        <div className="stage-steps">
          <ol>
            {NAMES.map((name, i) => (
              <li key={name} data-step={i}>
                <b>{name}</b> <span>{sentence(i)}</span>
              </li>
            ))}
          </ol>
          <div className="stage-home" data-step="home">
            <p>
              <b>Address of the request</b> <span>An exact amount, and an address that can pay only the payee</span>
            </p>
            <p className="stage-address">
              <Rows />
            </p>
          </div>
        </div>
      </div>
      <World name="address-wide" />
      <World name="address-tall" />
    </div>
    <Over />
  </section>
);

export const Stage = () => (
  <div className="stage">
    <div className="stage-sky" aria-hidden="true">
      <canvas />
      <Signs />
    </div>
    <Opening />
    <Shielded />
    <Crossing />
    <Checks />
    <Over side="clear" />
  </div>
);
