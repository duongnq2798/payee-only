import type { PageProps } from '../ground/page.ts';
import { Placeholder } from '../ground/placeholder.tsx';

/** A stub: package W4 of docs/WEB.md builds it. */
export function ReceiptPage({ name, band, beside }: PageProps) {
  return (
    <>
      {band}
      <Placeholder page={name} />
      {beside}
    </>
  );
}
