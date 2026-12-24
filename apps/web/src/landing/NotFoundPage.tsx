import type { PageProps } from '../ground/page.ts';
import { Button } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { PageFrame } from '../shared/PageFrame.tsx';
import { SIMULATION } from '../shared/simulation.ts';

export const NotFoundPage = ({ name, band }: PageProps) => (
  <PageFrame name={name} band={band}>
    <div className="py-12 min-[60rem]:py-24">
      <h1 className="text-headline">There is no page at this address</h1>
      <p className="mt-6 max-w-text text-lead">A pay link or a receipt works only when it is copied whole, with everything behind the #.</p>
      <p className="mt-8 flex flex-wrap gap-3">
        <Button href={pathOf('index')}>What this is</Button>
        <Button kind="outline" href={pathOf('new')}>
          Request a payment
        </Button>
        <Button kind="outline" href={SIMULATION.href}>
          {SIMULATION.text}
        </Button>
      </p>
    </div>
  </PageFrame>
);
