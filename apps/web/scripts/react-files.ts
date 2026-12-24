// React in files that come out the same in every build of scripts/build.ts, so that a visitor who goes from page to page
// loads them once.
import type { Plugin } from 'vite';

/**
 * One file for each module of React that a page can import. Together in one file, their order and what the file exports
 * would follow the imports of the pages.
 */
export const REACT_FILES = [
  { name: 'react-jsx', test: /node_modules[\\/]react[\\/].*jsx-runtime/ },
  { name: 'react', test: /node_modules[\\/]react[\\/]/ },
  { name: 'react-dom', test: /node_modules[\\/]react-dom[\\/](index|cjs[\\/]react-dom\.)/ },
  { name: 'react-dom-client', test: /node_modules[\\/](react-dom|scheduler)[\\/]/ },
];

/** How the bundler asks for its helper for CommonJS packages, and the helper itself. */
const ASKED = /^import \{ \w+ as __commonJSMin \} from "[^"]*";$/m;
const HELPER = 'var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);';

/** The helper stands in a file with those that other code of the build needs, and the name of that file changes with them. React gets a copy of its own. */
export function reactAlone(): Plugin {
  return {
    name: 'react-alone',
    renderChunk: (code, chunk) => (REACT_FILES.some((file) => file.name === chunk.name) ? code.replace(ASKED, HELPER) : null),
  };
}
