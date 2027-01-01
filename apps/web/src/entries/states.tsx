// The pages in every state, each from a fixed snapshot: /_states lists them, /_states#pay/found shows one alone. The dev
// server only.
import type { ReactElement } from 'react';
import { useHash } from '../ground/session.ts';
import { start } from '../ground/start.tsx';
import '../styles/home.css';

interface State {
  name: string;
  element: ReactElement;
}

/** What each package exports as STATES from its own states.tsx (docs/WEB.md section 6), by the name of its folder. One that
 *  does not load, because somebody is writing at it, takes the others not with it. */
const PACKAGES = await Promise.all(
  Object.entries(import.meta.glob<readonly State[]>('../*/states.tsx', { import: 'STATES' })).map(async ([file, load]) => ({
    name: file.split('/')[1] ?? '',
    states: await load().catch((e: unknown): readonly State[] => {
      console.error(`${file} does not load: ${String(e)}`);
      return [];
    }),
  })),
);

/** The packages whose pages stand on the clear ground (src/pages.ts). */
const CLEAR = ['receipt', 'live'];

function States() {
  const hash = useHash();
  if (hash === null) return null;
  const [name, state] = hash.slice(1).split('/');
  // At once and not in an effect: the picture of the way asks for its ground when it comes.
  document.documentElement.dataset.ground = name !== undefined && CLEAR.includes(name) ? 'clear' : 'dark';
  // No key: from one state of a page to the next the screen stays the same one, as on the real page.
  const shown = PACKAGES.find((p) => p.name === name)?.states.find((s) => s.name === state);
  if (shown) return shown.element;
  return (
    <main className="px-frame grid gap-8 py-8">
      <h1 className="text-headline">States</h1>
      {PACKAGES.length === 0 && (
        <p className="max-w-text">There are none yet. Each folder of src that holds a page shows its states here, once it exports them as STATES from its file states.tsx.</p>
      )}
      {PACKAGES.map((p) => (
        <section key={p.name}>
          <h2 className="text-title">{p.name}</h2>
          <ul>
            {p.states.map((s) => (
              <li key={s.name}>
                <a href={`#${p.name}/${s.name}`} className="underline">
                  {s.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}

export const tree = <States />;
start(tree);
