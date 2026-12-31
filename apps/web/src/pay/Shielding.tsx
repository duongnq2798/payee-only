// The payer's ZEC is not shielded, or not enough of it: what that means, and how it goes on. The press for it stands in the
// place of the main action.
import { LINKED, type PaySnapshot } from '@payeeonly/session';
import { useAnnounce } from '../ground/announce.tsx';
import { Mark } from '../kit/index.ts';
import { Small } from './texts.tsx';

export function Shielding({ wallet, shield }: Pick<PaySnapshot, 'wallet' | 'shield'>) {
  // What the last try ended with is news until the funds are enough.
  const news = shield.at === 'idle' && wallet.at === 'connected' && wallet.enough !== 'yes' ? shield.notice : null;
  useAnnounce(shield.at === 'moving' ? 'Your ZEC is being shielded' : (news?.text ?? null));
  if (wallet.at !== 'connected') return null;
  if (shield.at === 'moving')
    return (
      <div className="grid gap-1">
        <p>
          <Mark state="now">Being shielded</Mark>
        </p>
        <p>Your ZEC can be spent after a few blocks. This page looks again by itself.</p>
      </div>
    );
  const notice = news && <p>{news.text}</p>;
  if (wallet.enough !== 'after-shielding')
    return (
      <>
        {notice}
        {wallet.enough === 'no' && <p>The wallet seems to hold less shielded ZEC than this.</p>}
      </>
    );
  return (
    <div className="grid gap-1">
      {notice || <p>Your wallet holds enough ZEC, but too little of it is shielded. Shield it first, then pay from here.</p>}
      <Small>Noir Wallet moves all transparent ZEC of this account into its own shielded funds. Everyone can see that this address did so, and how much it was. {LINKED.shielding}</Small>
    </div>
  );
}
