import { Button } from '../kit/index.ts';
import { WAYS_IN } from '../shared/simulation.ts';
import { HeadOver } from './HeadOver.tsx';

/** Bills of Exchange Act 1882, section 81A (docs/SPEC.md section 16). */
const NAME = 'Two strokes across a cheque with the words “account payee” mean that it is paid to the named payee and to nobody else. So is a request.';

/** The edge comes back and brings the dark, in which the page goes on to its foot. The two strokes stand beside it, at its angle, from the
 *  upper end of the part to its lower one, and the words of a crossed cheque between them. */
export const Close = () => (
  <section aria-labelledby="close" className="close">
    <div className="close-strokes" aria-hidden="true">
      <i />
      <i />
      <b>
        <span>payee only</span>
      </b>
    </div>
    <div className="close-clear">
      <div className="close-cut" data-ground="clear" />
      <div className="close-cut" data-ground="clear" data-head>
        <HeadOver />
      </div>
      <h2 id="close" className="px-frame">
        Paid to the payee, to nobody else
      </h2>
    </div>
    <div className="close-words px-frame">
      <p className="max-w-text text-lead">{NAME}</p>
      <p className="close-ways">
        {WAYS_IN.map(({ href, text }, i) => (
          <Button key={href} kind={i === 0 ? 'gold' : 'outline'} href={href}>
            {text}
          </Button>
        ))}
      </p>
    </div>
  </section>
);
