import { Button } from '../kit/index.ts';
import { Crossed } from '../shared/Crossed.tsx';
import { WAYS_IN } from '../shared/simulation.ts';

/** Bills of Exchange Act 1882, section 81A (docs/SPEC.md section 16). */
const NAME = 'Two strokes across a cheque with the words "account payee" mean that it is paid to the named payee and to nobody else. So is a request.';

/** The crossing, large, and what the name means. */
export const Close = () => (
  <section aria-labelledby="close" className="close px-frame">
    <div>
      <h2 id="close" className="text-headline">
        Paid to the payee, to nobody else
      </h2>
      <p className="mt-6 max-w-text text-lead">{NAME}</p>
      <p className="mt-8">
        <Button kind="gold" href={WAYS_IN[0].href}>
          {WAYS_IN[0].text}
        </Button>
      </p>
    </div>
    <Crossed className="close-strokes" />
  </section>
);
