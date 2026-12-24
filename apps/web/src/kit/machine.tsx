/** Text that came with a link, in the machine voice. It can be hostile: it wraps anywhere, runs in its own direction,
 *  never paints outside its place, and is never a link. */
export const Machine = ({ children }: { children: string }) => (
  <bdi dir="auto" className="machine">
    {children}
  </bdi>
);
