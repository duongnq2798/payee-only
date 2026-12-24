import { shortHex } from '../ground/format.ts';
import { Link } from '../kit/index.ts';

/** Short, for an id that is named and not compared. A simulated one is on no chain, so it leads nowhere. */
export const TransactionId = ({ id, href }: { id: string; href: string | null }) => {
  const short = <span className="font-mono">{shortHex(id)}</span>;
  return href === null ? short : <Link href={href} away>{short}</Link>;
};
