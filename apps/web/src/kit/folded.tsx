import type { ReactNode } from 'react';

interface FoldedProps {
  title: ReactNode;
  /** Open from the start. */
  open?: boolean;
  children: ReactNode;
}

/** What most people do not need, behind its title. The browser's own element: it opens without a script. */
export const Folded = ({ title, open, children }: FoldedProps) => (
  <details className="folded" open={open}>
    <summary>
      <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
        <path d="M6.5 3.5 12 9l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      {title}
    </summary>
    <div>{children}</div>
  </details>
);
