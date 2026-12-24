// Our own simple drawings of the marks of ZEC, USDT and BNB Chain, in one ink on a grid of 24. The name of the currency
// or the network always stands next to them.
export type TokenName = 'zec' | 'usdt' | 'bnb';

const SHAPES: Record<TokenName, string> = {
  zec: 'M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zm-1.1 4v2H7.6v2.3h5.9l-5.9 6v1.9h3.3v1.8h2.2v-1.8h3.3v-2.3h-5.9l5.9-6V7h-3.3V5z',
  usdt: 'M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zM6.4 6.2v2.5h4.3v1.5c-3.3.2-5.7.9-5.7 1.8s2.4 1.6 5.7 1.8v4.5h2.6v-4.5c3.3-.2 5.7-.9 5.7-1.8s-2.4-1.6-5.7-1.8V8.7h4.3V6.2z',
  bnb: 'M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zm0 3.6L7.1 9.5l1.8 1.8L12 8.2l3.1 3.1 1.8-1.8zm0 14.8 4.9-4.9-1.8-1.8-3.1 3.1-3.1-3.1-1.8 1.8zm0-9.2L10.2 12l1.8 1.8 1.8-1.8zm-6.4 0L3.8 12l1.8 1.8L7.4 12zm12.8 0L16.6 12l1.8 1.8 1.8-1.8z',
};

export const Token = ({ name }: { name: TokenName }) => (
  <svg className="token" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path fill="currentColor" fillRule="evenodd" d={SHAPES[name]} />
  </svg>
);
