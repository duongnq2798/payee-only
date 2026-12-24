// The bench for the hooks of src/ground: a page of the dev server only, where StrictMode runs every effect twice.
// drives/ground.ts works it and reads `window.bench`. `?make=throws` and `?make=rejects` give a world that fails. With
// `&part` the world is one part of the page, and with `&page=<name>` the bench stands in for that page.
import { createBook, createLive, type Session } from '@payeeonly/session';
import type { SimulationControl } from '@payeeonly/session/sim';
import { useState } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { useHash, useNow, useSession } from '../ground/session.ts';
import { start } from '../ground/start.tsx';
import { World, useWorld, type WorldValue } from '../ground/world.tsx';

interface About {
  link: string;
  started: number;
  stopped: number;
}
export interface Bench {
  /** How often `make` was called. */
  worlds: number;
  /** Every session that was made, for which link, and how often it was started and stopped. */
  sessions: About[];
  /** Renders with the snapshot of another link than the one asked for, or of a session that was stopped. */
  strangers: number;
  control: SimulationControl | null;
}
declare global {
  interface Window {
    bench: Bench;
  }
}

const bench: Bench = { worlds: 0, sessions: [], strangers: 0, control: null };
window.bench = bench;

const asked = new URLSearchParams(window.location.search);
const standsFor = asked.get('page');
if (standsFor) document.getElementById('root')?.setAttribute('data-page', standsFor);

function make(): Promise<WorldValue> {
  bench.worlds++;
  const wish = asked.get('make');
  if (wish === 'throws') throw new Error('secret of the error');
  if (wish === 'rejects') return Promise.reject(new Error('secret of the error'));
  return import('../ground/simulated.ts').then(({ simulatedWorld }) => {
    const world = simulatedWorld({ startsAt: Date.now() });
    bench.control = world.control;
    return world;
  });
}

/** A session that says for which link it was made, and ticks as long as it runs. */
function counted(link: string): Session<{ link: string; ticks: number }> & { about: About } {
  const about = { link, started: 0, stopped: 0 };
  bench.sessions.push(about);
  const live = createLive({ link, ticks: 0 });
  let timer = 0;
  return {
    about,
    getSnapshot: live.get,
    subscribe: live.subscribe,
    start() {
      about.started++;
      timer = window.setInterval(() => live.set({ ticks: live.get().ticks + 1 }), 50);
    },
    stop() {
      about.stopped++;
      window.clearInterval(timer);
    },
  };
}

const Shown = ({ name, value }: { name: string; value: string | number | null | undefined }) => (
  <p>
    {name}: <output id={name}>{value ?? 'nothing yet'}</output>
  </p>
);

function Sessions({ link }: { link: string | null }) {
  const world = useWorld();
  const [wanted, setWanted] = useState(true);
  const held = useSession(world && link !== null && wanted ? () => counted(link) : null, link ?? '');
  if (held && (held.snapshot.link !== link || held.session.about.stopped > 0)) bench.strangers++;
  // Said from the first render on, where StrictMode runs the effect twice.
  useAnnounce('The sessions are there.');
  // A session of the package itself: its snapshot arrives with its own type.
  const book = useSession(world && (() => createBook(world)), 'book');
  return (
    <>
      <Shown name="session" value={held?.snapshot.link} />
      <Shown name="ticks" value={held?.snapshot.ticks} />
      <Shown name="requests" value={book?.snapshot.entries.length} />
      {/* A value inside a sentence, as the amounts on the screens have it: React keeps the text node and changes that. */}
      <p id="sentence">The session has ticked {held?.snapshot.ticks ?? 0} times.</p>
      <button type="button" onClick={() => setWanted(!wanted)}>
        Session wanted or not
      </button>
    </>
  );
}

function Hooks() {
  const link = useHash();
  const now = useNow(200);
  const [there, setThere] = useState(true);
  const [said, setSaid] = useState<string | null>(null);
  useAnnounce(said);
  return (
    <main className="p-6">
      <h1>Bench of the ground</h1>
      <Shown name="link" value={link} />
      <Shown name="now" value={now} />
      {there && <Sessions link={link} />}
      <br />
      <button type="button" onClick={() => setThere(!there)}>
        Sessions there or gone
      </button>
      <br />
      <button type="button" onClick={() => setSaid(said ? null : 'The same sentence.')}>
        Say it or be quiet
      </button>
    </main>
  );
}

start(
  <>
    <World make={make} {...(asked.has('part') && { failed: <p id="failed">This part could not be loaded.</p> })}>
      <Hooks />
    </World>
    <p id="beside">What stands beside the world.</p>
  </>,
);
