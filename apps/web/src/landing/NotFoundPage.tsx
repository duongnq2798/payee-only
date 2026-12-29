import { WatchDemo } from '../film/index.ts';
import type { PageProps } from '../ground/page.ts';
import { Button, Strokes } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { PageFrame } from '../shared/PageFrame.tsx';
import { WAYS_IN } from '../shared/simulation.ts';

export const NotFoundPage = ({ name, band }: PageProps) => (
  <PageFrame name={name} always={<WatchDemo />} band={band}>
    <div className="lost py-12 min-[60rem]:py-24">
      <Strokes />
      <h1 className="text-headline">There is no page at this address</h1>
      <p className="mt-6 max-w-text text-lead">A pay link or a receipt works only when it is copied whole, with everything behind the #.</p>
      <p className="mt-8 flex flex-wrap gap-3">
        <Button kind="gold" href={pathOf('index')}>What this is</Button>
        {WAYS_IN.map(({ href, text }) => (
          <Button key={href} kind="outline" href={href}>
            {text}
          </Button>
        ))}
      </p>
    </div>
  </PageFrame>
);
