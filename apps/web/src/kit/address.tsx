import { Fragment, useId } from 'react';
import { groups, shortHex } from '../ground/format.ts';
import { Copy } from './copy.tsx';

/** An address in groups of four. Between them is room and no character: what a person selects and copies has no spaces. */
export const Pieces = ({ address }: { address: string }) =>
  groups(address).map((piece, i) => (
    <Fragment key={i}>
      <span className="piece">{piece}</span>
      <wbr />
    </Fragment>
  ));

/** The whole address in rows of five or ten groups, to compare by eye. */
const Groups = ({ address }: { address: string }) => (
  <span className="groups" data-prefix={address.startsWith('0x') || undefined}>
    <Pieces address={address} />
  </span>
);

type AddressProps = { address: string } & (
  | { whole: true }
  | {
      whole?: false;
      /** Whose it is: "the payee's wallet". */
      name: string;
      /** Without it the whole address is there only to compare. */
      copy?: (text: string) => Promise<boolean>;
    }
);

/** `whole` where a person has to compare it. Everywhere else short, and a press shows the whole one. */
export function Address(props: AddressProps) {
  const id = useId();
  if (props.whole) return <Groups address={props.address} />;
  const { address, name, copy } = props;
  return (
    <>
      <button type="button" className="address" popoverTarget={id} aria-label={`${name}: ${shortHex(address)}. Show the whole address`}>
        {shortHex(address)}
      </button>
      <span id={id} popover="auto" className="slip" role="dialog" aria-label={name}>
        <Groups address={address} />
        {copy && (
          <Copy text={address} copy={copy}>
            Copy the address
          </Copy>
        )}
      </span>
    </>
  );
}
