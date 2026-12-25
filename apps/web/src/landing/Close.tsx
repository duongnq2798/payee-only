import { Button } from '../kit/index.ts';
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
    <svg className="close-strokes" viewBox="0 0 30 26" aria-hidden="true">
      {/* Longer than the picture: its edges cut the strokes flat. */}
      <path d="M.7 28 12.7-2M16.3 28 28.3-2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <text transform="translate(14.5 13) rotate(-68.2)" textAnchor="middle" dy="0.33em" fontSize="3.4" fill="currentColor">
        payee only
      </text>
    </svg>
  </section>
);
