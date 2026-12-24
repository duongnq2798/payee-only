import type { ReactNode } from 'react';
import { DEPLOYED } from '../ground/deployment.ts';
import { ROUTE_STATUS_PAGE } from '../ground/links.ts';
import { Folded, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { ASKED_AGAIN_PERCENT, MARGIN_PERCENT, MINUTES, REFUSED_PERCENT, ROUTE_WITHOUT_KEY_PERCENT } from './facts.ts';
import { Section } from './Section.tsx';

const ANSWERS: ReadonlyArray<[question: string, answer: ReactNode]> = [
  [
    'What does it cost, and who gets it?',
    <>
      <p>We take no fee. The amount of ZEC that the wallet shows is the most the payment takes, apart from the network fee of Zcash. It can be up to {ASKED_AGAIN_PERCENT}% higher than the amount that the page showed before.</p>
      <p>
        The fees of the route are inside that amount. It charges {ROUTE_WITHOUT_KEY_PERCENT}% more because we use it without a key. A margin of {MARGIN_PERCENT}% is inside as well, in case the price moves. What is not needed goes back to the
        refund address, and the route can take a fee from it.
      </p>
      <p>Whoever settles pays the network fee of BNB Chain, in BNB.</p>
    </>,
  ],
  [
    'What does the payer need?',
    <p>Noir Wallet in Chrome on a computer, with shielded ZEC in it. No BNB, no wallet for BNB Chain, no account.</p>,
  ],
  [
    'How long does a price hold?',
    <>
      <p>The first price is a preview. The real one is taken when the payer presses Pay.</p>
      <p>
        If it is more than {ASKED_AGAIN_PERCENT}% higher, the payer is asked again. More than {REFUSED_PERCENT}% higher is refused. The payee gets the exact amount of the request in any case.
      </p>
    </>,
  ],
  [
    'How long does a payment take?',
    <p>
      Our estimate is {MINUTES.from} to {MINUTES.to} minutes. We have not measured it yet, and it is not a promise.
    </p>,
  ],
  [
    'What if a payment is late, stuck or refunded?',
    <>
      <p>Late: the money still goes to the payee, and the receipt says that it came after the expiry.</p>
      <p>
        Stuck: the route or a network can hold a payment, for a time or without an end. The page of the payer shows how far it came, and{' '}
        <Link href={ROUTE_STATUS_PAGE} away>
          the status page of the route
        </Link>{' '}
        says if there is trouble.
      </p>
      <p>Refunded: if the route cannot deliver, the ZEC goes back to the refund address, less its fees. The receipt then says refunded, and nothing was paid.</p>
    </>,
  ],
  [
    'Who settles, and what if nobody does?',
    <>
      <p>Anyone who has the link and a wallet for BNB Chain. Most often that is the payee.</p>
      <p>If nobody does, the USDT stays at the address of the request. It does not come back, and it can still go to nobody but the payee.</p>
    </>,
  ],
  [
    'Is it audited?',
    <p>No. The contracts are tested and not audited{DEPLOYED === null ? ', and they are not on BNB Chain yet' : ''}. They have no owner, no pause and no upgrade. A mistake in them can cost a whole payment, so send no amount that you cannot afford to lose.</p>,
  ],
  [
    'Who runs this?',
    <>
      <p>Payee Only is open source software, made by one developer for the BNB Privacy Hackathon. No company stands behind it.</p>
      <p>
        It has no server that stores anything, no cookies and no statistics. It never holds money. The rest stands in the{' '}
        <Link href={pathOf('terms')}>terms of use</Link>.
      </p>
    </>,
  ],
];

export const Questions = () => (
  <Section dark beside title="Costs, limits, and who runs this">
    <ul className="border-b border-line [&_summary]:text-title">
      {ANSWERS.map(([question, answer], i) => (
        <li key={question} className="border-t border-line py-2">
          <Folded title={<h3>{question}</h3>} open={i === 0}>
            <div className="grid max-w-text gap-3 pt-1 pb-4">{answer}</div>
          </Folded>
        </li>
      ))}
    </ul>
  </Section>
);
