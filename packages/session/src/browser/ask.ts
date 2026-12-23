// How the services are asked from the page.
import { LIMITS } from '../config.js';
import type { BrowserWindow } from './page.js';

/** The fetch of this page. A question ends after LIMITS.answerWithinMs; one that brings its own time limit keeps it. */
export const askFrom =
  (win: BrowserWindow): typeof fetch =>
  (input, init) =>
    win.fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(LIMITS.answerWithinMs) });
