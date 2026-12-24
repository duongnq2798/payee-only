import type { PageProps } from '../ground/page.ts';
import { Placeholder } from '../ground/placeholder.tsx';

/** A stub: package W5 of docs/WEB.md builds it. */
export function NotFoundPage({ name, band, beside }: PageProps) {
  return (
    <>
      {band}
      <Placeholder page={name} />
      {beside}
    </>
  );
}
