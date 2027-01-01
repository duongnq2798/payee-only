import { isValidElement, type ReactNode } from 'react';
import { Token, type TokenName } from './token.tsx';

interface AmountProps {
  /** The number, or a Holding in its place. */
  value: ReactNode;
  /** Every amount says its currency. */
  unit: string;
  /** The network, under the unit: only with `large`. */
  on?: string;
  token?: TokenName;
  size?: 'large' | 'lead' | 'text';
  /** The USDT has arrived in full. Until then a large number is hollow: asked, and not paid. */
  paid?: boolean | undefined;
}

/** Number and unit. The digits are all equally wide. */
export function Amount({ value, unit, on, token, size = 'text', paid }: AmountProps) {
  if (size !== 'large') {
    return (
      <span className="amount" data-size={size}>
        {token && <Token name={token} />}
        <span>
          {value} {unit}
        </span>
      </span>
    );
  }
  return (
    <span className="amount" data-size="large" data-chars={charsOf(value)} data-hollow={(!paid && typeof value === 'string') || undefined}>
      <span className="amount-number">{value}</span> <Unit unit={unit} on={on} />
    </span>
  );
}

export const Unit = ({ id, unit, on }: { id?: string; unit: string; on?: string | undefined }) => (
  <span id={id} className="amount-unit">
    <span>{unit}</span>
    {on && <small>{on}</small>}
  </span>
);

/** How long a large number is, or will be once it is read. The styles give six to ten characters a smaller size, so that the
 *  unit stays beside them. No amount of a request is longer. What is longer, or no number, is small and breaks. */
export function charsOf(value: ReactNode): number | 'long' | undefined {
  const text = isValidElement<{ like?: ReactNode }>(value) ? value.props.like : value;
  if (typeof text !== 'string') return undefined;
  if (!/^[\d.,]{0,10}$/.test(text)) return 'long';
  return text.length > 5 ? text.length : undefined;
}
