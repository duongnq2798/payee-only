import type { ReactNode } from 'react';
import type { PageProps } from '../ground/page.ts';
import { Link, Steps } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { PageFrame } from '../shared/PageFrame.tsx';
import { aroundOf } from '../shared/head.tsx';
import { ShopWindow, type ShopWindowProps } from './ShopWindow.tsx';
import { stepsOf } from './view.ts';

interface ShopScreenProps extends PageProps, ShopWindowProps {
  /** The hand on the simulation. */
  beside?: ReactNode;
}

export const ShopScreen = ({ name, band, beside, ...shop }: ShopScreenProps) => (
  <PageFrame name={name} {...aroundOf(name)} band={band}>
    <h1 className="text-headline">An example shop</h1>
    <p className="mt-4 max-w-text text-lead">The shop is invented. The button in it is the real one. Order the print, pay on the page that opens in another tab, and come back.</p>
    <div className="mt-8 grid grid-cols-[minmax(0,1fr)] items-start gap-8 min-[60rem]:mt-12 min-[60rem]:grid-cols-[minmax(0,1fr)_clamp(20rem,29vw,25rem)] min-[60rem]:gap-12">
      <ShopWindow {...shop} />
      <div className="grid gap-8">
        <section aria-labelledby="counter">
          <h2 id="counter" className="text-title">
            Behind the counter
          </h2>
          <p className="mt-2 mb-6 text-ink-2">
            What the server of the shop does. Here this page plays the server too. <Link href={pathOf('shops')} away>How a shop puts it in</Link>
          </p>
          <Steps name="What the server of the shop has done" steps={stepsOf(shop.snapshot)} />
        </section>
        {beside}
      </div>
    </div>
  </PageFrame>
);
