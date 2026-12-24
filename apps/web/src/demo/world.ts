// The world of the pages under /demo: the simulation of this browser, whose wallets ask the person.
import type { SimulationControl } from '@payeeonly/session/sim';
import { simulatedWorld } from '../ground/simulated.ts';
import { useWorld, type WorldValue } from '../ground/world.tsx';
import { deskFor, type Desk } from './desk.ts';

declare global {
  interface Window {
    /** The hand of the simulation, for the drives. Only the pages under /demo have it, and it reaches nothing but the simulation. */
    simulation?: SimulationControl;
  }
}

const desks = new WeakMap<WorldValue, Desk>();

export function demoWorld(): WorldValue {
  const world = simulatedWorld();
  const { ports, desk } = deskFor(world);
  const asking: WorldValue = { ...world, ports };
  desks.set(asking, desk);
  window.simulation = world.control;
  return asking;
}

/** The desk of this page. Null until its world is there. */
export function useDesk(): Desk | null {
  const world = useWorld();
  return world === null ? null : (desks.get(world) ?? null);
}
