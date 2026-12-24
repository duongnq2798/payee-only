import { SIMULATION_PREFIX } from '@payeeonly/session';
import { shownReference } from '../ground/format.ts';

/** The reference as a person reads it. Empty when there is none: in a simulated world only the mark is left then, without its space. */
export const referenceText = (reference: string, simulated: boolean): string => (simulated && reference === SIMULATION_PREFIX.trimEnd() ? '' : shownReference(reference, simulated));
