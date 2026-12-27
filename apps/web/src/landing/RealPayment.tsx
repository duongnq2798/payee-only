import { Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { PAYMENTS } from './facts.ts';

/** The newest payment, for whoever wants to see a real one first. */
export const RealPayment = () =>
  PAYMENTS[0] === undefined ? null : (
    <p data-clear className="hero-standing">
      <Link href={`${pathOf('r')}#${PAYMENTS[0].receipt}`}>Check a real payment</Link>
    </p>
  );
