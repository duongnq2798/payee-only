import { useState, type FormEvent } from 'react';
import type { Note } from '@payeeonly/session';
import { Button, Field } from '../kit/index.ts';

export const ADD = 'Add a request from its link';

/** The way back to the money for a payee whose wallet is in another browser, or whose browser lost its data. */
export function AddLink({ add }: { add: (link: string) => Note | null }) {
  const [link, setLink] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const refused = link.trim() === '' ? 'Paste the link of the request first.' : (add(link)?.text ?? null);
    setNote(refused);
    if (refused === null) setLink('');
    else e.currentTarget.querySelector('textarea')?.focus();
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <p className="max-w-text">Nobody can settle a request without its link. Add it here when your wallet is in this browser and the request is not, when the data of this browser was cleared, or when you made it at payeeonly.vercel.app, our earlier address.</p>
      <Field
        kind="text"
        label="The link of the request"
        value={link}
        problem={note}
        onChange={(value) => {
          setLink(value);
          setNote(null);
        }}
      />
      <div>
        <Button kind="outline" submit>Add the request</Button>
      </div>
    </form>
  );
}
