import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '../kit/button.tsx';
import { Link } from '../kit/link.tsx';
import { SIMULATION } from '../shared/simulation.ts';
import { FILM, LENGTH, PARTS, clockOf, partAt, shownOf } from './film.ts';

const TITLE = 'The app, press by press';

/** With one of these held, or another button of the mouse, a link opens beside the page, and nobody may take that away. */
const isPlain = (e: MouseEvent): boolean => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** What did not load has no picture and no buttons: the focus goes from there to the sentence that leads on. */
const takeFocus = (e: HTMLElement | null): void => {
  if (document.activeElement?.tagName === 'VIDEO') e?.focus();
};

/**
 * The button in the head of a page, and the film that it opens over the page. The browser's own dialog keeps the focus inside,
 * closes on Escape and gives the focus back. Nothing of the film is loaded before the press. Without a script the button is a
 * link to the file.
 */
export function WatchDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const [asked, setAsked] = useState(false);
  const [second, setSecond] = useState(0);
  const [failed, setFailed] = useState(false);
  /** Whether the finger went down beside the film: a drag that only ends there is no wish to close it. */
  const beside = useRef(false);

  // A browser that does not want to play by itself shows the button of its player.
  const play = (): void => void film.current?.play().catch(() => {});
  /** A film that did not load is asked for once more by every press that wants to see it. */
  const again = (): void => {
    setFailed(false);
    if (film.current?.error) film.current.load();
  };
  const open = (e: MouseEvent): void => {
    if (!isPlain(e)) return;
    e.preventDefault();
    // At once, inside the press: later on a browser may refuse to play with sound.
    flushSync(() => {
      setAsked(true);
      again();
    });
    dialog.current?.showModal();
    // The space bar then stops and starts the film.
    film.current?.focus();
    play();
  };
  /** It looks like a button, and a button hears the space bar as well. */
  const press = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat) e.currentTarget.click();
  };
  const close = (): void => dialog.current?.close();
  const goTo = (at: number): void => {
    if (!film.current) return;
    again();
    film.current.currentTime = at;
    setSecond(at);
    play();
  };
  const isBeside = (e: MouseEvent | PointerEvent): boolean => e.target === e.currentTarget;
  const now = partAt(second);

  return (
    <>
      <a className="watch" href={FILM.file} aria-haspopup="dialog" aria-label={`Watch demo ${clockOf(LENGTH)}`} onClick={open} onKeyDown={press}>
        <span className="watch-slab" />
        <svg className="watch-play" viewBox="0 0 12 14" aria-hidden="true">
          <path d="M1 1l10 6-10 6z" fill="currentColor" />
        </svg>
        <span className="watch-words">
          <span className="watch-verb">Watch </span>
          <span className="watch-noun">demo</span>
        </span>{' '}
        <span className="watch-time">{clockOf(LENGTH)}</span>
      </a>
      <dialog
        ref={dialog}
        className="film"
        aria-label={TITLE}
        onClose={() => film.current?.pause()}
        onPointerDown={(e) => void (beside.current = isBeside(e))}
        onClick={(e) => beside.current && isBeside(e) && close()}
      >
        {asked && (
          <div className="film-plane">
            <div className="film-head">
              <h2>{TITLE}</h2>
              <Button kind="outline" onPress={close}>
                Close
              </Button>
            </div>
            <div className="film-screen">
              <video
                ref={film}
                src={FILM.file}
                poster={FILM.picture}
                width={1600}
                height={900}
                controls
                data-failed={failed || undefined}
                playsInline
                onTimeUpdate={(e) => setSecond(e.currentTarget.currentTime)}
                onError={() => setFailed(true)}
              >
                <track kind="captions" src={FILM.words} srcLang="en" label="English" />
              </video>
              {failed && (
                <p role="alert" className="film-failed" tabIndex={-1} ref={takeFocus}>
                  The film did not load here.{' '}
                  <Link href={FILM.elsewhere} away>
                    Watch it on YouTube
                  </Link>
                </p>
              )}
            </div>
            <ol className="film-parts">
              {PARTS.map((part, i) => (
                <li key={part.name}>
                  <button type="button" className="film-part" aria-current={i === now ? 'step' : undefined} onClick={() => goTo(part.at)}>
                    <progress max={1} value={shownOf(i, second)} aria-hidden="true" />
                    <span className="film-at">{clockOf(part.at)}</span>
                    <span>{part.name}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="film-foot">
              <p>Parts 1 to 4 run in the app's own simulation. Part 5 is a real payment on mainnet, between our own wallets. Voice: ElevenLabs.</p>
              {/* Beside this page, which may hold what somebody typed. The pages of the simulation are there already. */}
              {!window.location.pathname.startsWith('/demo/') && (
                <Button kind="outline" href={SIMULATION.href} away>
                  {SIMULATION.text}
                </Button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
