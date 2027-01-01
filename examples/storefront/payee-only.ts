// The two files of the payment button. In a shop of your own, copy them beside this file and write './payee-only-server.js'
// and './payee-only-button.js' here: nothing else changes.
export * from '@payeeonly/checkout/server';
export const BUTTON_FILE = new URL(import.meta.resolve('@payeeonly/checkout/button'));
