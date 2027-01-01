// Where the reader is: which part of the page stands under the head, and how far into it. The moving page, the still one and every
// width have other heights. Whoever turns a phone, prints, or comes back to this page finds the place again.

interface Place { part: number; into: number; of: number; y: number }
export interface Keeper {
  /** Changes the page, and puts the reader back to the place. */
  across(change: () => void): void;
  /** The browser has brought the reader back to where they left this page. */
  readonly back: boolean;
  end(): void;
}
/** Under the head, where a link within the page puts its heading. */
const LINE = 100;
const REST_MS = 200;

export function keepPlace(root: HTMLElement): Keeper {
  // The foot is the last of them, so that there is always one.
  const parts = [...document.querySelectorAll('[data-scene], .clear section, .close, .foot')];
  const boxOf = (part: number): DOMRect => (parts[part] ?? root).getBoundingClientRect();
  const shape = (): string => `${root.offsetWidth} ${root.offsetHeight}`;
  let was = shape();
  /** Where the page stands because of us: that is no wish of the reader. */
  let put = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = (): Place => {
    const part = parts.findIndex((_, i) => boxOf(i).bottom > LINE);
    const { top, height } = boxOf(part);
    return { part, into: LINE - top, of: height, y: scrollY };
  };
  const save = (): void => {
    place.y = scrollY;
    history.replaceState({ ...history.state, place }, '');
  };
  const restore = (): void => {
    was = shape();
    const { part, into, of, y } = place;
    if (y < 1) return;
    const { top, height } = boxOf(part);
    // Near its beginning the heading stays where it is; further on it is the same share of the part.
    scrollTo({ top: scrollY + top - LINE + (into < of / 4 ? into : (into / of) * height), behavior: 'instant' });
    put = scrollY;
    save();
  };
  const scrolled = (): void => {
    // A new width scrolls the page too. Its place is still the old one, and comes back below.
    if (shape() !== was || Math.abs(scrollY - put) < 1) return;
    put = -1;
    place = read();
    clearTimeout(timer);
    timer = setTimeout(save, REST_MS);
  };
  const kept: Place | undefined = history.state?.place;
  const here = read();
  // The browser goes back to a height, or to the text that stood there: the still page has other heights than the moving one.
  const back = !!kept && (Math.abs(Math.min(kept.y, document.documentElement.scrollHeight - innerHeight) - scrollY) < 2 || (kept.part === here.part && Math.abs(kept.into - here.into) < 4));
  let place = back ? kept : here;
  if (back) put = scrollY;
  const sizes = new ResizeObserver(() => void (shape() !== was && restore()));
  sizes.observe(root);
  addEventListener('scroll', scrolled, { passive: true });
  return {
    back,
    across(change) {
      change();
      restore();
    },
    end() {
      clearTimeout(timer);
      sizes.disconnect();
      removeEventListener('scroll', scrolled);
    },
  };
}
