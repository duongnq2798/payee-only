// The numbers of the example, the same as everywhere (design/v2/DIRECTION.md section 8). Computed by the product's own code
// from these terms (design/v2/shared/example-data.json). No payment stands behind them.
import { moment } from '../../ground/format.ts';

export const REFERENCE = 'Server rent, January';
export const AMOUNT = '48.50';
export const EXPIRES = moment(Date.UTC(2027, 0, 5, 12));
export const PAYEE = '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d';
export const REQUEST = '0xCecAEd1C201018D7E8FC5abbeDA4c28b2237005d';
export const REFUND = 't1bpkHzBePzSganNdCbJqWE6tzqyeN7mucu';
export const DEPOSIT = 't1TpgxAktNWnFkH7CwjjdeGKm5T1RC6REeq';
export const PAY_LINK = 'https://payeeonly.example/pay#v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweGIwRWEyODlDODFEZDQwMzdGYjYzRmQ4OTMyNGQxMTQ5MTI5NzgyOWQiLCJhIjoiNDg1MDAwMDAwMDAwMDAwMDAwMDAiLCJlIjoxNzk5MTUwNDAwLCJyIjoiU2VydmVyIHJlbnQsIEphbnVhcnkiLCJzIjoiMHgxZmM1YjBjZTg2MTBlN2FiNjBmMWFiMmViMmU5NmY4OWM0ZDliMWMxZmY0NWEzNmM1YTQyNTUyODFiMmE2NDJlIn0';
export const RECEIPT_LINK = 'https://payeeonly.example/r#example';
/** An amount in ZEC as the route sends it: always with eight decimals. */
export const EIGHT = '0.06920417';
/** A transaction on Zcash that does not exist. */
export const TXID = '9f3c1b7e5d2a4860'.repeat(4);
/** As long as the longest pay link. It leads nowhere. */
export const LONG_LINK = PAY_LINK.padEnd(900, 'AbCdEfGh');

/** 140 bytes without a space. */
export const WALL = 'W'.repeat(140);
/** Right-to-left letters, emoji, and accents stacked ten high. */
export const RIGHT_TO_LEFT = 'إيجار الخادم 48.50 يناير';
/** Letters of both directions: which part stands first depends on the direction of the whole. */
export const MIXED = '48.50 إيجار due';
export const EMOJI = '🧾🏠 Rent 👩‍👩‍👧‍👦 January 🇻🇳';
export const STACKED = `Rent${'\u0301\u0302\u0303\u0306\u0308'.repeat(10)} due`;
export const VIETNAMESE = 'Tiền thuê máy chủ, tháng Một';
