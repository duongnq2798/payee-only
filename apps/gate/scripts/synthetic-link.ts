// Prints a SYNTHETIC receipt link (random salt, made-up txid). No payment exists behind it; used to test the verify script.
import { USDT_BNB, encodeReceiptLink } from '@zecpay/core';
import { getAddress } from 'viem';

const salt = `0x${'11'.repeat(32)}` as const;
console.log(
  encodeReceiptLink('http://localhost:5174', {
    terms: { chainId: 56, token: USDT_BNB, payee: getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), amount: 10n ** 18n, expiry: 1798000000n, reference: 'synthetic', salt },
    depositAddress: 't1QB647tKsHkF5Y3L4eJyYuNz3TrSFmxPsM',
    zcashTxid: 'ab'.repeat(32),
  }),
);
