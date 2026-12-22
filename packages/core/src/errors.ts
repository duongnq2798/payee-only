export type TermsErrorCode =
  | 'BAD_LINK'
  | 'BAD_ORIGIN'
  | 'NO_PINNED_DEPLOYMENT'
  | 'UNKNOWN_VERSION'
  | 'BAD_ENCODING'
  | 'BAD_JSON'
  | 'NON_CANONICAL'
  | 'MISSING_FIELD'
  | 'BAD_CHAIN'
  | 'BAD_ADDRESS'
  | 'BAD_CHECKSUM'
  | 'ZERO_PAYEE'
  | 'BAD_PAYEE'
  | 'ZERO_AMOUNT'
  | 'BAD_AMOUNT'
  | 'BAD_EXPIRY'
  | 'BAD_SALT'
  | 'TOKEN_NOT_ALLOWED'
  | 'REFERENCE_TOO_LONG'
  | 'BAD_REFERENCE'
  | 'REFERENCE_HIDDEN_CHARACTER'
  | 'BAD_DEPOSIT_ADDRESS'
  | 'BAD_TXID';

export class TermsError extends Error {
  readonly code: TermsErrorCode;
  constructor(code: TermsErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'TermsError';
    this.code = code;
  }
}

export class RouteError extends Error {
  readonly code: 'HTTP' | 'BAD_RESPONSE' | 'EXPIRED' | 'BAD_INPUT' | 'NETWORK';
  readonly httpStatus: number | null;
  constructor(code: RouteError['code'], message: string, httpStatus: number | null = null) {
    super(`${code}${httpStatus ? ` ${httpStatus}` : ''}: ${message}`);
    this.name = 'RouteError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
