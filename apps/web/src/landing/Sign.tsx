const SIGNS = { less: 'M3 8h10', more: 'M3 8h10M8 3v10', other: 'M2.5 5.5h10M9.5 2.5l3 3-3 3M13.5 10.5h-10M6.5 7.5l-3 3 3 3' };
export type SignName = keyof typeof SIGNS;

/** What a press does to a term: one less, one more, or another one. */
export const Sign = ({ of }: { of: SignName }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d={SIGNS[of]} fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);
