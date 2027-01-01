// The body before there is an exact amount, and where there will be none.
import { otherWay, type FindView, type PaySnapshot, type RouteHealth } from '@payeeonly/session';
import { usdt, zec } from '../ground/format.ts';
import { Button, Folded, Holding } from '../kit/index.ts';
import { SIMULATION } from '../shared/index.ts';
import { NoticeOf } from './Above.tsx';
import type { OtherParts } from './otherParts.ts';
import { Exchange, Small } from './texts.tsx';
import { unreadText, type Browser, type View } from './view.ts';

type Ok = Extract<PaySnapshot['link'], { at: 'ok' }>;

/** About what it costs, for somebody who has no exact amount yet. */
function Estimate({ route, amount }: { route: RouteHealth | null; amount: bigint | null }) {
  const known = route?.estimate ?? null;
  const reading = route === null || route.state === 'asking';
  const none = route?.state === 'silent' ? 'The price list of the route cannot be read now.' : 'The route does not exchange ZEC for USDT now.';
  return (
    <div className="grid gap-3">
      <Exchange
        name="You send, about"
        zec={known ? zec(known.zec) : reading ? <Holding like="0.0692" name="Being read" /> : 'Not known yet'}
        words={!known && !reading}
        usdt={amount === null ? <Holding like="48.50" name="Being read" /> : usdt(amount)}
      />
      {route?.state === 'silent' || route?.state === 'pair-missing' ? <p>{none}</p> : <Small>An estimate by the price list of the route, before its fees. The exact amount comes before you pay.</Small>}
    </div>
  );
}

/** From the first moment until a wallet is connected. */
export function Before({ snapshot: s, view }: { snapshot: PaySnapshot | null; view: View | null }) {
  const wallet = s?.wallet;
  const notice = wallet?.at === 'found' && wallet.notice?.code !== view?.notice?.code ? wallet.notice : null;
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <Estimate route={s?.route ?? null} amount={s?.link.at === 'ok' ? s.link.terms.amount : null} />
      <div className="grid border-t border-line-sheet pt-4">
        {notice ? (
          <NoticeOf note={notice} />
        ) : wallet?.at === 'wrong-network' ? (
          <p>Noir Wallet is on another network. This payment needs Zcash mainnet: change the network in the wallet, then connect it again.</p>
        ) : (
          // They take the room that the quote will need, so that the button stands where it stays.
          <div className="grid grid-rows-[auto_1fr] gap-2">
            <p className="font-medium">What the wallet will ask you</p>
            <ol className="pay-asks">
              <li>
                <p className="font-medium">Whether this page may see your addresses</p>
                <p className="text-ink-2">That pays nothing. Only the transparent one is used, first of all for refunds.</p>
              </li>
              <li>
                <p className="font-medium">Whether to send the exact amount, once</p>
                <p className="text-ink-2">Nothing leaves the wallet before you approve it there.</p>
              </li>
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}

/** It opens beside this page, so that the request stays open. */
export const ToSimulation = () => (
  <Button kind="outline" href={SIMULATION.href} away>
    {SIMULATION.text}
  </Button>
);

/** Where Noir Wallet cannot be: the two ways that are left. The second one is the only one that this device can finish, so
 *  its button stands right here and not under the main action. */
function TwoWays({ snapshot: s, openOther }: { snapshot: PaySnapshot; openOther: () => void }) {
  const way = otherWay(s);
  return (
    <div className="grid gap-3">
      {/* With the button there is no room for a title: the main action stands where it stood before the script. */}
      {!way.possible && <p className="font-medium">Open this link in Chrome on a computer</p>}
      <p>{way.possible ? 'Open this link in Chrome on a computer, with Noir Wallet. It is a Zcash wallet, made by others.' : 'Noir Wallet pays from there. It is a Zcash wallet, an extension of Chrome made by others.'}</p>
      <p>{way.possible ? 'Or use another Zcash wallet, for example one on your phone.' : way.why.text}</p>
      {way.possible && (
        <div className="pay-there">
          <Button kind="outline" onPress={openOther}>
            Pay from another Zcash wallet
          </Button>
        </div>
      )}
    </div>
  );
}

/** Whoever has no wallet can still see how it goes: the simulation stands beside the way to the wallet. */
export const Absent = ({ snapshot: s, link, browser, openOther }: { snapshot: PaySnapshot; link: Ok; browser: Browser; openOther: () => void }) => (
  <div className="grid gap-6">
    <Estimate route={s.route} amount={link.terms.amount} />
    <div className="grid justify-items-start gap-3 border-t border-line-sheet pt-4">
      {browser.wallet ? (
        <>
          <p>Noir Wallet was not found in this browser. It is a Zcash wallet, an extension of Chrome made by others, and it pays from shielded ZEC.</p>
          <Button kind="outline" onPress={() => window.location.reload()}>
            I have installed it
          </Button>
        </>
      ) : (
        <TwoWays snapshot={s} openOther={openOther} />
      )}
    </div>
    <div className="grid justify-items-start gap-3 border-t border-line-sheet pt-4">
      <p>A simulation. It does not pay this request.</p>
      <ToSimulation />
    </div>
  </div>
);

/** In place of a part that comes after the first load (otherParts.ts). */
export const Unloaded = ({ failed }: { failed: boolean }) => <p>{failed ? 'This part of the page could not be loaded. Look at your connection, then load the page again.' : 'This part of the page is being loaded.'}</p>;

/** One sentence, and what else is known. */
export function Sentence({ snapshot: s, view, parts = null, find = { at: 'idle' }, look = () => {} }: { snapshot: PaySnapshot; view: View; parts?: OtherParts; find?: FindView; look?: () => void }) {
  const { chain, link } = s;
  if (link.at === 'refused') return <p className="text-lead">{link.text}</p>;
  if (view.row === 'storage') return <p className="text-lead">{s.storage?.text}</p>;
  if (view.row === 'unread')
    return (
      <div className="grid gap-2">
        <p className="text-lead">{unreadText(s)}</p>
        <Folded title="What could not be read">
          <p className="pb-3">{chain.at === 'unread' && chain.text}</p>
        </Folded>
      </div>
    );
  // The moment itself stands above, in the head of the sheet.
  if (view.row === 'late') return <p className="text-lead">{s.blockers.find((b) => b.code === 'EXPIRED' || b.code === 'TIME_SHORT')?.text}</p>;
  if (chain.at !== 'blocked') return <p className="text-lead">{s.blockers.find((b) => b.code === 'WALLET_BUSY' || b.code === 'OTHER_TAB')?.text}</p>;
  const { why } = chain;
  return (
    <div className="grid gap-6">
      <p className="text-lead">{why.text}</p>
      {why.code === 'NO_FACTORY' && !s.simulated && <ToSimulation />}
      {/* Whoever paid from a phone may open the link here and look for the receipt. */}
      {why.code === 'ALREADY_PAID' && (parts && parts !== 'failed' ? <parts.Arrived snapshot={s} find={find} look={look} /> : <Unloaded failed={parts === 'failed'} />)}
    </div>
  );
}
