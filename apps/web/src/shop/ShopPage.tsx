import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useStage } from '../demo/world.ts';
import { useAnnounce } from '../ground/announce.tsx';
import type { PageProps } from '../ground/page.ts';
import { simulatedWorld } from '../ground/simulated.ts';
import { useWorld } from '../ground/world.tsx';
import { counterFor, type Counter, type ShopSnapshot } from './counter.ts';
import { ShopScreen } from './ShopScreen.tsx';

const CLOSED: ShopSnapshot = { order: null, answer: null, making: false, failed: false };
const nothing = (): (() => void) => () => {};
const noAnswer = (): Promise<never> => Promise.reject(new Error('The shop is not open yet.'));
const later = (ms: number, fn: () => void): (() => void) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

export function ShopPage(props: PageProps & { beside?: ReactNode }) {
  const world = useWorld();
  const stage = useStage();
  const [counter, setCounter] = useState<Counter | null>(null);
  /** The newest order that this page has seen before it was shipped: that one keeps its button, which says that it is paid. */
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!world || !stage) return;
    const made = counterFor({ at: world, own: () => simulatedWorld(), after: later, onStage: stage.subscribe });
    setCounter(made);
    return made.start();
  }, [world, stage]);

  const snapshot = useSyncExternalStore(counter?.subscribe ?? nothing, counter?.getSnapshot ?? (() => CLOSED), () => CLOSED);
  const { order } = snapshot;
  if (order && order.shippedAt === null) seen.current = order.link;
  useAnnounce(order?.shippedAt != null ? 'The shop has shipped the order' : null);
  return <ShopScreen {...props} snapshot={snapshot} button={order !== null && seen.current === order.link} check={counter?.check ?? noAnswer} order={counter && (() => void counter.order())} />;
}
