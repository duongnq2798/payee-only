// The real services. Only an entry of a real page imports this file.
import type { FinderPorts, PayPorts, Ports, SourcePorts } from '@payeeonly/session';
import { browserPorts } from '@payeeonly/session/browser';
import { DEPLOYMENT } from './deployment.ts';
import type { WorldValue } from './world.tsx';

/**
 * Over exactly these ports. The entry brings them, so that no other page holds that code. A session that lacks a port it needs
 * fails as soon as it starts, and does not say that a service is silent.
 */
export const worldWith = (ports: PayPorts | Partial<Ports>): WorldValue => ({ ports: ports as Ports, deployment: DEPLOYMENT, control: null });

/** BNB Chain with the wallet for it, this browser, and `more`: what the page asks besides. */
export const realWorld = (more: Partial<SourcePorts & FinderPorts> = {}): WorldValue => worldWith({ ...browserPorts(), ...more });
