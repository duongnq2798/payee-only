import { DEPLOYED } from '../ground/deployment.ts';
import { Link } from '../kit/link.tsx';
import { SIMULATION } from './simulation.ts';

interface StandingProps {
  /** `snapshot.simulated`, or that of the page. The band over a simulated page says it already. */
  simulated: boolean;
  deployed?: string | null;
  /** For a button that is off because of it. */
  id?: string;
}

/**
 * How it stands with the contracts, once, where somebody commits money: behind the button in an `Action`, whose line it takes,
 * or in a `Row`. Not together with a reason why the button is off.
 */
export function Standing({ simulated, deployed = DEPLOYED, id }: StandingProps) {
  if (simulated) return null;
  if (deployed !== null) return <p className="reason m-0 text-ink-2">The contracts are tested but not audited.</p>;
  return (
    <p id={id} className="reason m-0">
      The contracts are not on BNB Chain yet, so nothing can be paid here.{' '}
      <Link href={SIMULATION.href}>{SIMULATION.text}</Link>
    </p>
  );
}
