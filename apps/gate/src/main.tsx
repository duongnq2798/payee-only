import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { discardUnreadable, lockKey, runKey } from './store';
import './style.css';

const mockValue = new URLSearchParams(location.search).get('mock');

function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? '(nothing)';
  } catch (e) {
    return `(cannot be read: ${e instanceof Error ? e.message : String(e)})`;
  }
}

/** A render error must not leave a blank page: the error and the stored run are shown, so that nothing is lost. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    const mock = mockValue === '1';
    return (
      <main>
        <h1>Gate G1 runner: the page stopped</h1>
        <p className="err">{this.state.error}</p>
        <p className="warn">Do not send anything again before you have checked the wallet history. Copy the stored run below, then reload.</p>
        <h3>Stored run</h3>
        <pre>{stored(runKey(mock))}</pre>
        <h3>Stored send locks</h3>
        <pre>{stored(lockKey(mock))}</pre>
        <button onClick={() => location.reload()}>Reload</button>
        <button
          onClick={() => {
            if (!window.confirm('Discard the stored run? A payment may have been sent for it. Copy the text above first.')) return;
            discardUnreadable(mock);
            location.reload();
          }}
        >
          Discard stored data
        </button>
      </main>
    );
  }
}

/**
 * R1: the one address of the real mode. Noir Wallet's content scripts match https pages and http://localhost only (read
 * from its source, manifest.config.ts), and stored runs and send locks belong to one origin: two usable origins would be
 * two sets of locks. Decided before anything of the runner is rendered, so nothing is read, stored or asked for.
 */
const wrongHost = mockValue !== '1' && location.hostname !== 'localhost';
const rightAddress = `http://localhost${location.port ? `:${location.port}` : ''}${location.pathname}${location.hash}`;

createRoot(document.getElementById('root') as HTMLElement).render(
  wrongHost ? (
    <main>
      <p className="err">This page works only at http://localhost:5174/. Noir Wallet answers pages on https and on http://localhost, not this address. Nothing was started.</p>
      <p>
        <a href={rightAddress}>{rightAddress}</a>
      </p>
    </main>
  ) : mockValue !== null && mockValue !== '1' ? (
    <main>
      <h1>Gate G1 runner</h1>
      <p className="err">Unknown mock value. Use ?mock=1 for the simulation, or remove the parameter for a real run. Nothing was started.</p>
    </main>
  ) : (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  ),
);
