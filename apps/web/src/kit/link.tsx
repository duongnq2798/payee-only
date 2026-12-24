import type { ReactNode } from 'react';

interface LinkProps {
  href: string;
  /** Another site, or a page that must not take the place of this one: it opens beside it. */
  away?: boolean;
  /** For who does not see it, when the words alone do not say where it leads. */
  name?: string;
  children: ReactNode;
}

/** A link in a sentence. It can be pressed like a button and makes its line no higher. */
export const Link = ({ href, away, name, children }: LinkProps) => (
  <a className="link" href={href} aria-label={name} {...(away ? { target: '_blank', rel: 'noreferrer' } : {})}>
    {children}
  </a>
);
