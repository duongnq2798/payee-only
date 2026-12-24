// What the stage does on the page as a hand would: it types an example, and passes the focus on.
import { EXAMPLE } from '../example/draft.ts';

const FIELDS = [['text', EXAMPLE.reference], ['amount', EXAMPLE.amount], ['address', EXAMPLE.payee]] as const;

/** Nobody has an address at hand, so the form of a request starts with an example. The page keeps its form to itself: this
 *  types into the fields that are empty. `knowsPayee`: the page fills in the wallet of the last request. */
export function typeExample(knowsPayee: boolean): void {
  for (const [kind, text] of FIELDS) {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`main form .field[data-kind="${kind}"] .field-input`);
    if (!field || field.value !== '' || (kind === 'address' && knowsPayee)) continue;
    // By the setter of the element: React has put its own over it, and would take this for no change.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/** A ref for what can go away with the focus in it: the focus goes to `next` then, and nothing scrolls for it. */
export const passesOn = (next: () => HTMLElement | null | undefined) => (place: HTMLElement | null) => () => {
  if (place?.contains(document.activeElement)) queueMicrotask(() => place.isConnected || next()?.focus({ preventScroll: true }));
};
