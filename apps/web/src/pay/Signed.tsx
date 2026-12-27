// The payer can show that a payment was theirs: the wallet signs the receipt with the key of the refund address.
import type { ProofView } from '@payeeonly/session';
import { useAnnounce } from '../ground/announce.tsx';
import { copyText } from '../ground/copy.ts';
import { shortHex } from '../ground/format.ts';
import { Button, Copy, Field, Folded, Mark } from '../kit/index.ts';
import { Small } from './texts.tsx';

interface SignedProps {
  proof: ProofView;
  sign: (note: string) => void;
  /** Null: nothing was typed yet. */
  note: string | null;
  typeNote: (text: string) => void;
}

export function Signed({ proof, sign, note, typeNote }: SignedProps) {
  const notice = proof.at === 'ready' ? proof.notice : null;
  useAnnounce(proof.at === 'signed' ? 'Signed with your refund address' : (notice?.text ?? null));
  if (proof.at === 'none') return null;
  return (
    <Folded title="Show that you paid" open={proof.at === 'wallet' || proof.at === 'signed' || notice !== null || note !== null}>
      <div className="grid justify-items-start gap-3 pb-3">
        {proof.at === 'signed' ? (
          <>
            <p>
              <Mark state="done">
                Signed with your refund address <span className="font-mono whitespace-nowrap">{shortHex(proof.address)}</span>
              </Mark>
            </p>
            <Copy text={proof.link} copy={copyText}>
              Copy the signed receipt link
            </Copy>
            <Small>Whoever has this link can check that you paid. This page does not keep it.</Small>
          </>
        ) : (
          <>
            <p>A shielded payment names no sender. Sign the receipt in your wallet, and whoever you give the link to can check that it was you.</p>
            <div className="w-full">
              <Field kind="text" label="Your note" hint="if you like: an order number, or for whom it is" problem={notice?.code === 'PROOF_NOTE' ? notice.text : undefined} value={note ?? ''} onChange={typeNote} />
            </div>
            <Button kind="outline" busy={proof.at === 'wallet'} busyWord="Answer in the wallet window" onPress={() => sign(note ?? '')}>
              Sign the receipt
            </Button>
            {notice && notice.code !== 'PROOF_NOTE' && <p>{notice.text}</p>}
            <Small>Signing sends nothing and costs nothing.</Small>
          </>
        )}
      </div>
    </Folded>
  );
}
