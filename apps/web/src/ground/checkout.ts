// The two files for shops, as this build hands them out. scripts/checkout-files.ts reads them, vite.config.ts writes it in here.
import type { CheckoutFiles } from '../../scripts/checkout-files.ts';

declare const __CHECKOUT__: CheckoutFiles;

export const CHECKOUT: CheckoutFiles = __CHECKOUT__;
