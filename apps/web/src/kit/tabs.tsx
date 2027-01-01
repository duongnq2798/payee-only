import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface Tab {
  id: string;
  title: string;
  text?: string;
}

interface TabsProps {
  /** What the tabs choose between, for a screen reader. */
  name: string;
  tabs: readonly Tab[];
  selected: string;
  onSelect: (id: string) => void;
  /** The id of the TabPanel, wherever it stands on the page. */
  panel: string;
}

const tabId = (panel: string, tab: string): string => `${panel}-${tab}`;

/** Two to four views of one thing: a row where it is narrow, rows with their text where there is room. One stop for the
 *  Tab key; the arrows, Home and End go from one to the next, and Enter or Space chooses:
 *  a choice can change more than what is shown. */
export function Tabs({ name, tabs, selected, onSelect, panel }: TabsProps) {
  const list = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  useEffect(() => {
    const { current } = list;
    if (!current) return;
    const watch = new ResizeObserver(() => setStacked(getComputedStyle(current).display === 'block'));
    watch.observe(current);
    return () => watch.disconnect();
  }, []);
  const move = (e: KeyboardEvent<HTMLDivElement>): void => {
    // With one of these keys the arrow belongs to the browser: Alt and the left one go back.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = [...e.currentTarget.children].indexOf(document.activeElement as Element);
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    const next = to === undefined ? undefined : tabs.at(to % tabs.length);
    if (!next) return;
    e.preventDefault();
    document.getElementById(tabId(panel, next.id))?.focus();
  };
  return (
    <div className="tabs-place">
      <div ref={list} role="tablist" aria-label={name} aria-orientation={stacked ? 'vertical' : undefined} className="tabs" onKeyDown={move}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={tabId(panel, t.id)} aria-selected={t.id === selected} aria-controls={panel} tabIndex={t.id === selected ? 0 : -1} onClick={() => onSelect(t.id)}>
            <span className="tab-title">{t.title}</span>
            {t.text && <span className="tab-text">{t.text}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

export const TabPanel = ({ id, selected, children }: { id: string; selected: string; children: ReactNode }) => (
  <div role="tabpanel" id={id} aria-labelledby={tabId(id, selected)} tabIndex={0}>
    {children}
  </div>
);
