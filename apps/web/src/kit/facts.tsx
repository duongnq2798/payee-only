import type { ReactNode } from 'react';

export interface Fact {
  name: string;
  value: ReactNode;
}

/** Names and values. `rows` parted by hairlines, `columns` side by side with the name on top, `line` in one line. Columns
 *  measure the width that their place gives them, so in a flex row they need `flex-1`. */
export const Facts = ({ facts, as = 'rows' }: { facts: readonly Fact[]; as?: 'rows' | 'columns' | 'line' }) => (
  <dl className="facts" data-as={as}>
    {facts.map((f) => (
      <div key={f.name}>
        <dt>{f.name}</dt>
        <dd>{f.value}</dd>
      </div>
    ))}
  </dl>
);
