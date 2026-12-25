// The states of the picture alone, for drives/path.ts: /path#hero. The dev server of that drive only, never built. It asks
// nothing of the other pages, so it can be looked at while they are being changed.
import { createRoot } from 'react-dom/client';
import { useHash } from '../ground/session.ts';
import '../styles/app.css';
import { STATES } from './states.tsx';

function Workshop() {
  const hash = useHash();
  // No key: from one state to the next the picture stays the same one, as on a page.
  return STATES.find((s) => s.name === hash?.slice(1))?.element ?? <ul>{STATES.map((s) => <li key={s.name}><a href={`#${s.name}`}>{s.name}</a></li>)}</ul>;
}
createRoot(document.getElementById('root') as HTMLElement).render(<Workshop />);
