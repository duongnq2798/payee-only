// The way of the money of one request as a line: to the address of the request, across the two strokes, to the payee. It
// says nothing by itself: the word of the state stands beside it.
import type { ReactNode } from 'react';
import { Strokes } from '../kit/strokes.tsx';
import type { TrackView } from './requests.ts';

/** A ring that fills like a clock with the share of the amount. All of it is a disc, at the payee one with the tick. */
function Node({ share, tick }: { share: number; tick?: boolean }) {
  return (
    <svg className="track-node" viewBox="0 0 18 18" width="18" height="18">
      {share === 100 ? (
        <path fill="currentColor" fillRule="evenodd" d={`M9 0a9 9 0 1 1 0 18A9 9 0 0 1 9 0z${tick ? 'M5.6 8.7 4.4 9.9l3.53 3.54 5.7-6.37-1.26-1.14-4.5 5.03z' : ''}`} />
      ) : (
        <>
          <circle cx="9" cy="9" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          {share > 0 && <circle cx="9" cy="9" r="3" fill="none" stroke="currentColor" strokeWidth="6" pathLength="100" strokeDasharray={`${share} 100`} transform="rotate(-90 9 9)" />}
        </>
      )}
    </svg>
  );
}

const At = ({ gold, passed, children }: { gold: boolean; passed?: boolean; children: ReactNode }) => (
  <span className="track-at" data-gold={gold || undefined} data-passed={passed || undefined}>
    {children}
  </span>
);

export const Track = ({ view: { at, reach, address, payee } }: { view: TrackView }) => (
  <span className="track" data-at={at} data-reach={reach} aria-hidden="true">
    <span className="track-way" />
    <At gold={address !== 'empty'} passed={address === 'passed'}>
      <Node share={address === 'passed' ? 100 : address === 'empty' ? 0 : address} />
    </At>
    <span className="track-way track-last">
      <Strokes />
    </span>
    <At gold={payee > 0}>
      <Node share={payee} tick />
    </At>
  </span>
);

/** The same line, large and empty, with the names of its two places: what will stand on the page of a payee who has asked for nothing yet. */
export const TrackNames = () => (
  <div className="track-names">
    <Track view={{ at: 'read', reach: 'start', address: 'empty', payee: 0 }} />
    <ul>
      <li>
        <span className="font-medium">Arrived</span>
        <span className="text-ink-2">At the address of the request. From there it can only go to you.</span>
      </li>
      <li>
        <span className="font-medium">Settled</span>
        <span className="text-ink-2">In your wallet.</span>
      </li>
    </ul>
  </div>
);
