// The parts of the page that nobody can change: text, tables and drawings. The build writes them into the document, and in the
// browser they stay as they came. Their code is in no bundle, so a visitor does not load every sentence twice.
import { useLayoutEffect, useRef, type ReactNode } from 'react';

const ofBrowser = typeof document !== 'undefined';
/** Their elements, taken before React reads the page. */
const came = new Map(ofBrowser ? [...document.querySelectorAll('[data-kept]')].map((e) => [e.getAttribute('data-kept'), [...e.childNodes]]) : []);

/**
 * React leaves alone what stands in an element whose content is set as HTML. One object for all renders: another one would be set
 * again. It is empty in the only form that the policy allows without a policy of its own (`trusted-types 'none'`).
 */
const AS_IT_CAME = { __html: ofBrowser ? ((globalThis as { trustedTypes?: { emptyHTML: unknown } }).trustedTypes?.emptyHTML ?? '') : '' } as { __html: string };

/** For the build and the dev server: the parts themselves, in the element that `Kept` finds again. */
export const Written = ({ id, children }: { id: string; children: ReactNode }) => <div data-kept={id}>{children}</div>;

/** For the browser. When something has changed the page before its script ran, React makes the page anew: then they are put back. */
export function Kept({ id }: { id: string }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (place.current && !place.current.hasChildNodes()) place.current.append(...(came.get(id) ?? []));
  }, [id]);
  return <div ref={place} data-kept={id} dangerouslySetInnerHTML={AS_IT_CAME} />;
}
