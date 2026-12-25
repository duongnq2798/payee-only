// What stands in place of a page whose code has failed. It uses no part of the kit: the kit may be what has failed.
import { Component, type ReactNode } from 'react';
import { pathOf } from '../pages.ts';

interface FailureProps {
  /** The name of the page, as its document says it. */
  page?: string | undefined;
  children: ReactNode;
}

export class Failure extends Component<FailureProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = (): { failed: boolean } => ({ failed: true });

  override render(): ReactNode {
    return this.state.failed ? <Stopped page={this.props.page} /> : this.props.children;
  }
}

/** Only on the payment page can the wallet have the request at this moment. A simulated page stays marked as one. */
export const Stopped = ({ page = '' }: { page?: string | undefined }) => (
  <>
    {page.startsWith('demo/') && <aside className="px-frame bg-ink py-2 text-small font-medium text-sheet">Simulation. No wallet, no money, no network.</aside>}
    <main className="px-frame py-12">
      <div role="alert">
        <h1 className="text-title">This page has stopped working.</h1>
        {page === 'pay' && <p className="mt-2 max-w-text">If you were paying, look at the wallet's activity before you pay again. This browser remembers the payment and shows it after a reload.</p>}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-6">
        <button type="button" className="min-h-11 cursor-pointer rounded-field bg-ink px-6 font-medium text-ground" onClick={() => window.location.reload()}>
          Reload the page
        </button>
        <a href={pathOf('index')} className="flex min-h-11 items-center underline">
          Go to the start page
        </a>
      </div>
    </main>
  </>
);
