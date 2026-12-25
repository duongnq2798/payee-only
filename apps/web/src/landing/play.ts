// The example of the landing page, played by the sessions of the app over the simulation, in the memory of this page. It is
// loaded with the first press: nothing that is needed to read the page may import this file.
import { checkDraft, createPaySession, createReceiptSession, whatIf, type ReceiptSession, type ReceiptSnapshot, type Session } from '@payeeonly/session';
import { makeRequest, settleRequests } from '../example/example.ts';
import { simulatedWorld } from '../ground/simulated.ts';
import type { Verdict } from './cheat.ts';
import type { Played, Typed } from './run.ts';
import { SALT, START, draftOf } from './look.ts';
import { shownPay, shownReceipt, shownVerdict } from './shown.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** How long the simulated wallet looks at the payment, in real time. */
const WALLET_MS = 900;
/** What a watcher sees of eight minutes: after so much real time, so much simulated time has passed. A step is done when the
 *  simulated services say so. */
const LAPSES: ReadonlyArray<[wait: number, advance: number]> = [[900, 20 * SECOND], [1100, 75 * SECOND], [1500, 385 * SECOND]];
const SETTLE_MS = 1100;

export interface Play {
  /** The request is made, and the payment waits for the press. */
  ready: Promise<void>;
  /** The press of the payer. Resolves when the money is with the payee. */
  pay(): Promise<void>;
  /** The rest of the payment at once, if there is any, and then the six checks. */
  check(): Promise<void>;
  /** The six checks of the same receipt with other terms in it. */
  cheat(changed: Typed): Promise<Verdict>;
  stop(): void;
}

const until = <S>(session: Session<S>, is: (s: S) => boolean): Promise<S> =>
  new Promise((done, failed) => {
    const timer = setTimeout(() => (stop(), failed(new Error('the example did not get on'))), 10 * SECOND);
    const look = (): void => {
      const s = session.getSnapshot();
      if (!is(s)) return;
      stop();
      done(s);
    };
    const unsubscribe = session.subscribe(look);
    const stop = (): void => {
      clearTimeout(timer);
      unsubscribe();
    };
    look();
  });

export function play(typed: Typed, show: (now: Played) => void): Play {
  const simulated = simulatedWorld({ startsAt: START });
  const at = { ...simulated, ports: { ...simulated.ports, salt: () => SALT } };
  const { deployment, ports, control } = at;
  let now: Played = { pay: null, receipt: null };
  const tell = (change: Partial<Played>): void => show((now = { ...now, ...change }));

  let hurried = false;
  let goOn = (): void => {};
  const pause = (ms: number): Promise<void> | undefined => (hurried ? undefined : new Promise((done) => (goOn = done, setTimeout(done, ms))));
  const running = new Set<Session<unknown>>();
  const begin = <S, T extends Session<S>>(session: T & Session<S>): T => {
    running.add(session);
    session.start();
    return session;
  };

  const opened = (async () => {
    const facts = await makeRequest(at, draftOf(typed));
    const session = createPaySession({ link: facts.payLink, deployment, ports });
    session.subscribe(() => tell({ pay: shownPay(session.getSnapshot()) }));
    begin(session);
    await until(session, (s) => s.wallet.at === 'found');
    session.acceptTerms(true);
    await session.connect();
    await until(session, (s) => s.blockers.length === 0);
    return { facts, session };
  })();

  const payment = async (): Promise<string> => {
    const { facts, session } = await opened;
    if (!hurried) control.holdWallet();
    const pressed = session.pay();
    await pause(WALLET_MS);
    control.releaseWallet();
    await pressed;
    const { pay } = await until(session, (s) => s.pay.at === 'sent');
    if (pay.at !== 'sent') throw new Error('the example was not sent');
    for (const [wait, advance] of LAPSES) {
      await pause(wait);
      control.advance(advance);
      await session.checkNow();
    }
    await pause(SETTLE_MS);
    control.advance(MINUTE / 2);
    await settleRequests(at, [facts]);
    await session.checkNow();
    return pay.receiptLink;
  };
  let paid: Promise<string> | null = null;
  const pay = (): Promise<string> => (paid ??= payment());
  const hurry = (): Promise<string> => {
    hurried = true;
    goOn();
    return pay();
  };

  const receiptOf = (link: string): ReceiptSession => createReceiptSession({ link, deployment, ports });
  const checked = (session: ReceiptSession): Promise<ReceiptSnapshot> => until(session, (s) => s.check.at === 'done');
  let receipt: Promise<ReceiptSnapshot> | null = null;
  const check = async (): Promise<ReceiptSnapshot> => {
    const session = receiptOf(await hurry());
    session.subscribe(() => tell({ receipt: shownReceipt(session.getSnapshot()) }));
    return checked(begin(session));
  };

  return {
    ready: opened.then(() => {}),
    pay: async () => void (await pay()),
    check: async () => void (await (receipt ??= check())),
    async cheat(changed) {
      const { link } = await (receipt ??= check());
      if (link.at !== 'ok') throw new Error('the example has no receipt');
      const { problems, terms } = checkDraft(draftOf(changed), { now: START, deployment, simulated: true });
      if (!terms) throw new Error(`these terms may not stand in a receipt: ${problems.map((p) => p.text).join(' ')}`);
      const { amount, payee, expiry } = terms;
      const session = begin(receiptOf(whatIf(link, { amount, payee, expiry }, { deployment, origin: ports.page.origin }).receiptLink));
      try {
        return shownVerdict(await checked(session));
      } finally {
        // What it found stays. It would look again by itself as long as something can still change.
        session.stop();
        running.delete(session);
      }
    },
    stop() {
      hurried = true;
      goOn();
      show = () => {};
      for (const session of running) session.stop();
    },
  };
}
