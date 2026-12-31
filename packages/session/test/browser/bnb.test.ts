// Which nodes of BNB Chain the pages ask. No network: only the addresses are looked at.
import { BNB_NODES, BNB_RPC_URL } from '@zecpay/core';
import { expect, test } from 'vitest';
import { bnbClient, secondClient } from '../../src/browser/bnb.js';

const operatorOf = (url: string | undefined): string | undefined => BNB_NODES.find((n) => url !== undefined && n.urls.includes(url))?.operator;

test('the second node belongs to another operator than the first one that is asked', () => {
  const { url } = secondClient().transport as unknown as { url?: string };
  expect(operatorOf(url)).toBe('publicnode.com');
  const [first] = (bnbClient().transport as unknown as { transports: Array<{ value?: { url?: string } }> }).transports;
  expect(first?.value?.url).toBe(BNB_RPC_URL);
  expect(operatorOf(BNB_RPC_URL)).toBe('bnbchain.org');
});
