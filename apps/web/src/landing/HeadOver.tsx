// The head of the page once more, in the colours of a ground that passes under it. It stands in the same place of the window and
// is cut with its ground: nothing measures, and the edge of the ground is the edge in the head. What holds it is its containing
// block (`position: relative`), and a ground with a slanted edge puts it into a box with the same cut (Close.tsx). Only while the
// stage moves, its own script cuts the one that says which `side` of the edge it is on.
// It is a picture: the head itself is read out, focused and pressed, and every press goes through this one to it.
import { LENGTH, clockOf } from '../film/film.ts';
import { navigationOf } from '../ground/links.ts';
import { Strokes } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { aroundOf } from '../shared/head.tsx';

export const HeadOver = ({ side }: { side?: 'clear' | undefined }) => (
  <div className="head-over" aria-hidden="true" inert>
    <div className="frame-head px-frame" data-side={side}>
      <a href={pathOf('index')} className="logo">
        <Strokes />
        Payee Only
      </a>
      <div className="frame-links">
        <ul>
          {navigationOf('index').map(({ href, text }) => (
            <li key={href}>
              <a href={href}>{text}</a>
            </li>
          ))}
        </ul>
      </div>
      <span className="watch">
        <span className="watch-slab" />
        <svg className="watch-play" viewBox="0 0 12 14" aria-hidden="true">
          <path d="M1 1l10 6-10 6z" fill="currentColor" />
        </svg>
        <span className="watch-words">
          <span className="watch-verb">Watch </span>
          <span className="watch-noun">demo</span>
        </span>{' '}
        <span className="watch-time">{clockOf(LENGTH)}</span>
      </span>
      <div className="frame-action">{aroundOf('index').action}</div>
      <span className="frame-menu">Menu</span>
    </div>
  </div>
);
