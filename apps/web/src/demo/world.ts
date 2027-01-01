// The world of the pages under /demo: the simulation of this browser, with a stage around it.
import type { SimulationControl } from '@payeeonly/session/sim';
import { simulatedWorld } from '../ground/simulated.ts';
import { useWorld, type WorldValue } from '../ground/world.tsx';
import { isSimulated, type PageName } from '../pages.ts';
import { stageFor, type Around, type Stage } from './stage.ts';

declare global {
  interface Window {
    /** The hand of the simulation, for the drives. Only the pages under /demo have it, and it reaches nothing but the simulation. */
    simulation?: SimulationControl;
  }
}

const stages = new WeakMap<WorldValue, Stage>();

const browser: Around = {
  site: '',
  hash: () => window.location.hash,
  onHash(listener) {
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  },
  open: (hash) => void (window.location.hash = hash),
  go: (path) => window.location.assign(path),
  reload: () => window.location.reload(),
  after(ms, fn) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  fresh: () => simulatedWorld(),
  // Twelve simulated seconds each: eight minutes in about eight seconds.
  every: 200,
};

/** Of a host that shows `demo/pay.html` as `/demo/pay/`, too. */
const pageHere = (): PageName => {
  const name = window.location.pathname.replace(/^\/|\/$/g, '') as PageName;
  return isSimulated(name) ? name : 'demo/new';
};

export async function demoWorld(): Promise<WorldValue> {
  const page = pageHere();
  if (page === 'demo/pay' && window.location.hash.length < 2) {
    const { makeRequest } = await import('../example/example.ts');
    const { payLink } = await makeRequest(simulatedWorld());
    // Nobody lands on an empty page. The page reads its link once and loads the document anew for another, so this load
    // ends here, without a step for the back button.
    window.history.replaceState(null, '', new URL(payLink).hash);
    window.location.reload();
    return new Promise(() => {});
  }
  const world = simulatedWorld();
  const { world: staged, stage } = stageFor(world, page, { ...browser, site: window.location.host });
  stages.set(staged, stage);
  window.simulation = world.control;
  return staged;
}

/** The stage around this page. Null until its world is there. */
export function useStage(): Stage | null {
  const world = useWorld();
  return world === null ? null : (stages.get(world) ?? null);
}
