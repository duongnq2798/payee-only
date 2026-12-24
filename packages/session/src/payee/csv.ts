// The payee's list as a table for a spreadsheet: RFC 4180, times in UTC.
import { USDT_DECIMALS } from '@zecpay/core';
import { formatUnits } from 'viem';
import type { BookSnapshot } from '../types.js';

const HEADER = ['in this list since', 'reference', 'amount', 'token', 'payee', 'expires', 'state', 'settled amount', 'waiting amount', 'read at', 'read problem', 'request id', 'request address', 'pay link'];

/** A spreadsheet runs a text that starts with one of these characters as a formula; an apostrophe in front keeps it a text. */
const FORMULA_START = /^[=+\-@\t\r]/;

function field(value: string): string {
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const utc = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');
const usdt = (v: bigint | undefined): string => (v === undefined ? '' : formatUnits(v, USDT_DECIMALS));

/**
 * An amount that was not read is an empty field and its state is "unread": a zero would be a statement. A state is as
 * old as its "read at"; "read problem" says why a later reading gave none (T2).
 */
export function bookCsv(entries: BookSnapshot['entries']): string {
  const rows = entries.map((e) => [
    utc(e.createdAt), e.terms.reference, usdt(e.terms.amount), 'USDT', e.terms.payee, utc(Number(e.terms.expiry) * 1000),
    e.state?.status ?? 'unread', usdt(e.state?.totalPaid), usdt(e.state?.pending), e.state ? utc(e.state.readAt) : '', e.error ?? '', e.invoiceId, e.invoiceAddress, e.payLink,
  ]);
  return [HEADER, ...rows].map((r) => `${r.map(field).join(',')}\r\n`).join('');
}
