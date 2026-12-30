/** The two strokes with the words between them, as large as the place they stand in: at the end of the landing page, and at the
 *  foot of the others. */
export const Crossed = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 30 26" aria-hidden="true">
    {/* Longer than the picture: its edges cut the strokes flat. */}
    <path d="M.7 28 12.7-2M16.3 28 28.3-2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <text transform="translate(14.5 13) rotate(-68.2)" textAnchor="middle" dy="0.33em" fontSize="3.4" fill="currentColor">
      payee only
    </text>
  </svg>
);
