import { useEffect, useId, useState, type MouseEvent, type ReactNode } from 'react';
import type { NavigationItem } from '../ground/links.ts';
import { Strokes } from './strokes.tsx';

export interface FootItem {
  href: string;
  text: string;
  away?: boolean;
}

export interface FrameProps {
  /** Where the logo leads. */
  home: string;
  navigation: readonly NavigationItem[];
  /** Stands in the head at every width, before the menu. It moves itself to the right. */
  always?: ReactNode;
  /** One button at the right of the head, where there is room for it. */
  action?: ReactNode;
  /** Over everything, always in view, and nothing closes it: the band of the simulation. */
  band?: ReactNode;
  foot: readonly FootItem[];
  /** One sentence at the foot. */
  note?: ReactNode;
  /** The sections of the page reach the edges of the window and set their own margins. */
  bleed?: boolean;
  children: ReactNode;
}

const Items = ({ items }: { items: readonly NavigationItem[] }) => (
  <ul>
    {items.map((i) => (
      <li key={i.href}>
        <a href={i.href} aria-current={i.current ? 'page' : undefined}>
          {i.text}
        </a>
      </li>
    ))}
  </ul>
);

const MAIN = 'main';
/** As the browser would do it, only that the address stays as it is. */
const toMain = (e: MouseEvent): void => {
  const main = document.getElementById(MAIN);
  if (!main) return;
  e.preventDefault();
  main.focus({ preventScroll: true });
  main.scrollIntoView();
};

/** The first stop of the keyboard leads past the head. Behind the # of an address can stand a whole request, and a link to
 *  a place on the page would throw it away: so there is no link before the script runs, unless there is none at all. */
function Skip() {
  const [runs, setRuns] = useState(false);
  useEffect(() => setRuns(true), []);
  const link = (
    <a href={`#${MAIN}`} className="skip" onClick={toMain}>
      Skip to content
    </a>
  );
  return runs ? link : <noscript>{link}</noscript>;
}

/** What every page has around it. On a narrow window the navigation opens from the word "Menu": the browser's own popover,
 *  which needs no script. */
export function Frame({ home, navigation, always, action, band, foot, note, bleed, children }: FrameProps) {
  const menu = useId();
  return (
    <div className="frame">
      <Skip />
      {band && <aside className="frame-band px-frame">{band}</aside>}
      <header className="frame-head px-frame">
        <a href={home} className="logo">
          <Strokes />
          Payee Only
        </a>
        <nav aria-label="Main" className="frame-links">
          <Items items={navigation} />
        </nav>
        {always}
        {action && <div className="frame-action">{action}</div>}
        <button type="button" className="frame-menu" popoverTarget={menu}>
          Menu
        </button>
      </header>
      <nav id={menu} popover="auto" aria-label="Menu" className="menu px-frame">
        <Items items={navigation} />
      </nav>
      <main id={MAIN} tabIndex={-1} className={bleed ? undefined : 'frame-main px-frame'}>
        {children}
      </main>
      <footer className="frame-foot px-frame">
        <ul>
          {foot.map((i) => (
            <li key={i.href}>
              <a href={i.href} {...(i.away ? { target: '_blank', rel: 'noreferrer' } : {})}>
                {i.text}
              </a>
            </li>
          ))}
        </ul>
        {note && <p>{note}</p>}
      </footer>
    </div>
  );
}

/** Text or a list at the left, the sheet at the right. In a narrow window the sheet stands first. */
export const Beside = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div className="beside">
    <div>{text}</div>
    <div>{children}</div>
  </div>
);
