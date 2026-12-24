// The buyer's side. Every rule about money is in packages/session: this file draws its snapshot and calls its actions.
// It adds one condition of its own: the sale is open and final on BNB Chain (`gate`), read anew before every press.
import { OWN_WINDOW, ROUTE_STATUS_PAGE, type GiveUpAnswers, type PaySession, type PaySnapshot } from '@payeeonly/session';
import { useState, type ReactNode } from 'react';
import termsOfUse from '../../../../docs/TERMS.md?raw';

interface Props {
  session: PaySession;
  s: PaySnapshot;
  /** Why the sale takes no payment now; null when it does. Shown next to the button. */
  closed: string | null;
  /** Reads the chain again. Null: go on. */
  gate: () => Promise<string | null>;
}
const time = (ms: number): string => new Date(ms).toLocaleString();
const Check = ({ on, set, children, off = false }: { on: boolean; set: (v: boolean) => void; children: ReactNode; off?: boolean }) => (
  <label className="check">
    <input type="checkbox" checked={on} disabled={off} onChange={(e) => set(e.target.checked)} />
    <span>{children}</span>
  </label>
);

export function Pay({ session, s, closed, gate }: Props) {
  const [stopped, setStopped] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  async function pay(o?: Parameters<PaySession['pay']>[0]): Promise<void> {
    if (asking) return;
    setAsking(true);
    setStopped(null);
    try {
      const why = await gate();
      if (why) setStopped(why);
      else await session.pay(o);
    } finally {
      setAsking(false);
    }
  }
  if (s.link.at === 'refused') return <p className="err">{s.link.text}</p>;
  const { pay: view } = s;
  return (
    <div id="pay" data-at={view.at}>
      <p className="muted">Pay this request on this page only. The lock against a second payment is stored for this address, and no other page knows it.</p>
      {s.storage && <p className="err">{s.storage.text}</p>}
      {s.earlier && (
        <div className="err">
          <p>{s.earlier.text}</p>
          <pre>{s.earlier.payments.map((p) => `${p.zec} ZEC  ${p.txid}\n${p.receiptLink}`).join('\n')}</pre>
        </div>
      )}
      {(view.at === 'idle' || view.at === 'preparing' || view.at === 'ask-price' || view.at === 'ask-maximum') && <Before session={session} s={s} />}
      {view.at === 'idle' && view.notice && <p className="warn" id="pay-notice">{view.notice.text}</p>}
      {stopped && <p className="err" id="pay-stopped">{stopped}</p>}
      {view.at === 'idle' && (
        <>
          {s.ownWindowOnly && <p className="warn">{OWN_WINDOW.before}</p>}
          <button id="pay-button" disabled={s.blockers.length > 0 || closed !== null || asking} onClick={() => void pay()}>
            Pay from shielded funds
          </button>
          {(closed ?? s.blockers[0]?.text) && <span className="muted" id="pay-off">Pay is off: {closed ?? s.blockers[0]?.text}</span>}
        </>
      )}
      {view.at === 'preparing' && <p>Checking before the wallet is asked ({view.doing}). Nothing was sent.</p>}
      {view.at === 'ask-price' && (
        <p className="warn">
          The price moved: {view.nowZec} ZEC instead of {view.shownZec} ZEC. Nothing was sent.{' '}
          <button disabled={asking} onClick={() => void pay({ acceptZat: view.nowZat })}>Pay {view.nowZec} ZEC</button>
          <button onClick={() => void session.refreshQuote()}>Not now</button>
        </p>
      )}
      {view.at === 'ask-maximum' && (
        <p className="warn">
          The wallet did not say how much it can send. Look at your shielded balance in the wallet. Nothing was sent.{' '}
          <button disabled={asking} onClick={() => void pay({ acceptUnreadMaximum: true })}>My balance covers it, pay</button>
          <button onClick={() => void session.refreshQuote()}>Not now</button>
        </p>
      )}
      {view.at === 'other-tab' && <p className="warn">Another tab of this browser is at the wallet for this request. Finish the payment there.</p>}
      {view.at === 'wallet' && (
        <div className="warn">
          <p>The wallet was asked to pay. Compare both values there, then approve. This cannot be undone.</p>
          <pre>{`${view.zec} ZEC\nto ${view.depositAddress}`}</pre>
          {s.ownWindowOnly && <p>{OWN_WINDOW.stuck}</p>}
          {view.overdue && <p>The window of the wallet should have closed by itself. Do not reload, wait for the answer.</p>}
        </div>
      )}
      {view.at === 'unclear' && <Unclear session={session} view={view} />}
      {view.at === 'sent' && (
        <div>
          <pre id="pay-sent">{`${view.zec} ZEC to ${view.depositAddress}\nZcash transaction ${view.txid} (named by: ${view.source})\nstage: ${view.track.stage}${view.track.route.state ? `, route: ${view.track.route.state}` : ''}${view.track.zcash ? `, Zcash: ${view.track.zcash.at}` : ''}`}</pre>
          <p>Receipt link. Save it now, the evidence needs it:</p>
          <pre id="receipt-link">{view.receiptLink}</pre>
          {[view.track.route.problem, view.track.error, view.track.stopped?.text].filter(Boolean).map((t) => <p className="warn" key={t}>{t}</p>)}
          <button onClick={() => void session.checkNow()}>Check again</button>
          {(view.track.stage === 'refunded' || view.track.stage === 'failed') && (
            <button onClick={() => void session.forget()}>This payment ended without reaching the seller: remove it, so that the request can be paid again</button>
          )}
        </div>
      )}
      {(s.bridge.at === 'still' || s.bridge.at === 'unread') && (
        <div className="warn">
          <p>
            {s.bridge.text} <a href={ROUTE_STATUS_PAGE} target="_blank" rel="noreferrer">Status page of the route</a>
          </p>
          {s.bridge.at === 'still' && view.at === 'idle' && <Check on={s.bridge.accepted} set={(v) => session.acceptStill(v)}>I want to pay all the same.</Check>}
        </div>
      )}
    </div>
  );
}

function Before({ session, s }: { session: PaySession; s: PaySnapshot }) {
  const { wallet: w, refund, quote: q } = s;
  const h = refund.history;
  return (
    <>
      <Check on={s.terms.accepted} set={(v) => session.acceptTerms(v)}>
        I accept the terms of use, version {s.terms.version}. The refund address and the amount then go to the route, a public service.
      </Check>
      <details>
        <summary>Read the terms of use</summary>
        <pre>{termsOfUse}</pre>
      </details>
      {s.chain.at === 'unread' && <p className="err">BNB Chain could not be read: {s.chain.text} <button onClick={() => session.retry()}>Try again</button></p>}
      {s.chain.at === 'blocked' && <p className="warn">{s.chain.why.text} <button onClick={() => session.retry()}>Look again</button></p>}
      {w.at === 'looking' && <p>Looking for Noir Wallet.</p>}
      {w.at === 'absent' && <p className="err">Noir Wallet was not found in this browser. Open the page in the Chrome profile that has it. <button onClick={() => session.retry()}>Look again</button></p>}
      {(w.at === 'found' || w.at === 'connecting') && (
        <p>
          {w.at === 'found' && w.notice && <span className="warn">{w.notice.text} </span>}
          <button id="noir-connect" disabled={w.at === 'connecting'} onClick={() => void session.connect()}>Connect Noir Wallet</button>
        </p>
      )}
      {w.at === 'wrong-network' && <p className="err">Noir Wallet is not on Zcash mainnet. Change its network, then connect again. <button onClick={() => void session.connect()}>Connect Noir Wallet</button></p>}
      {w.at === 'connected' && (
        <p>
          Noir Wallet: Zcash mainnet, refund address <code>{w.transparent}</code>. {w.enough === 'no' && <b>The balance of the wallet does not cover the amount.</b>}
        </p>
      )}
      {h.at === 'asking' && <p>Looking up the public history of the refund address.</p>}
      {h.at === 'known' && h.outcome === 'NO_HISTORY_SEEN' && <p>No public history was seen for the refund address.</p>}
      {h.at === 'known' && h.outcome !== 'NO_HISTORY_SEEN' && (
        <Check on={refund.accepted} set={(v) => session.acceptHistory(v)}>
          {h.outcome === 'HAS_HISTORY' ? 'The refund address already has a public history. This payment will be linked to it, and I accept that.' : 'The public history of the refund address could not be checked. I accept that it may have one.'}
        </Check>
      )}
      <div id="quote" data-at={q.at}>
        {q.at === 'asking' && <p>Asking for the amount in ZEC. This sends nothing.</p>}
        {q.at === 'shown' && (
          <p>
            1.5 USDT cost about <b>{q.zec} ZEC</b> now, and never more than {q.mostZec} ZEC without a new question. The fee of the Zcash network comes on top. {q.clock && <span className="warn">{q.clock.text}</span>}
          </p>
        )}
        {q.at === 'refused' && <p className="err">The route gives no amount: {q.text} <button onClick={() => void session.refreshQuote()}>Ask again</button></p>}
      </div>
    </>
  );
}

function Unclear({ session, view }: { session: PaySession; view: Extract<PaySnapshot['pay'], { at: 'unclear' }> }) {
  const [txid, setTxid] = useState('');
  const [a, setA] = useState<GiveUpAnswers>({ walletSynced: false, noActivity: false, balanceUnchanged: false, declinedMyself: false });
  const [note, setNote] = useState<string | null>(null);
  const tell = async (p: Promise<{ text: string } | null>): Promise<void> => setNote((await p)?.text ?? null);
  return (
    <div>
      <p className="err">{view.text}</p>
      <pre>{`${view.zec} ZEC to ${view.depositAddress}\nasked at ${time(view.askedAt)}`}</pre>
      <p>{view.seen.text} <button onClick={() => void session.checkNow()}>Check again</button></p>
      <label>
        Transaction id from the Activity of Noir Wallet <input size={66} value={txid} onChange={(e) => setTxid(e.target.value)} />
        <button onClick={() => void tell(session.useTxid(txid.trim()))}>Use this id</button>
      </label>
      <p>Give the payment up only when all of this is true. A wrong answer can mean that you pay twice.</p>
      <Check on={a.walletSynced} set={(v) => setA({ ...a, walletSynced: v })}>The wallet has finished syncing.</Check>
      <Check on={a.noActivity} set={(v) => setA({ ...a, noActivity: v })}>Its Activity has no entry for this payment, or one that says Cancelled or Failed.</Check>
      <Check on={a.balanceUnchanged} set={(v) => setA({ ...a, balanceUnchanged: v })}>The shielded balance has not gone down.</Check>
      <Check on={a.declinedMyself === true} set={(v) => setA({ ...a, declinedMyself: v })}>I declined the payment in the wallet myself.</Check>
      <button disabled={!view.giveUp.possible && !a.declinedMyself} onClick={() => void tell(session.giveUp(a))}>Give this payment up</button>
      <span className="muted">Possible from {time(view.giveUp.notBefore)}, or at once if you declined it yourself.</span>
      {note && <p className="err">{note}</p>}
    </div>
  );
}
