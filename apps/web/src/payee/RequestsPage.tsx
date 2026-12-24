import type { PageProps } from '../ground/page.ts';
import { Placeholder } from '../ground/placeholder.tsx';

/** A stub: package W2 of docs/WEB.md builds it. */
export function RequestsPage({ name, band, beside }: PageProps) {
  return (
    <>
      {band}
      <Placeholder page={name} />
      {beside}
    </>
  );
}
