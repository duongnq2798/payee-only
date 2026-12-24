// The real services. Only an entry of a real page imports this file.
import type { PayerPorts, Ports, SourcePorts } from '@payeeonly/session';
import { browserPorts } from '@payeeonly/session/browser';
import { DEPLOYMENT } from './deployment.ts';
import type { WorldValue } from './world.tsx';

/**
 * `more`: what the page asks besides BNB Chain and its wallet. The entry brings it, so that no other page holds that code. A
 * session that lacks a port it needs fails as soon as it starts, and does not say that a service is silent.
 */
export const realWorld = (more: Partial<PayerPorts & SourcePorts> = {}): WorldValue => ({ ports: { ...browserPorts(), ...more } as Ports, deployment: DEPLOYMENT, control: null });
