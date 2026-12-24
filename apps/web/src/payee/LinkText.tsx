import { useState } from 'react';
import { Button } from '../kit/index.ts';

/** The pay link in one line. It holds the whole request, so all of it takes ten: they come on request. */
export function LinkText({ link }: { link: string }) {
  const [whole, setWhole] = useState(false);
  return (
    <>
      {/* No width of its own: a line that does not break would make the row as wide as the link. */}
      <bdi dir="ltr" className={`block w-0 min-w-full font-mono ${whole ? 'wrap-anywhere' : 'truncate'}`}>
        {link}
      </bdi>
      <Button kind="text" onPress={() => setWhole(!whole)}>
        {whole ? 'Show one line of it' : 'Show the whole link'}
      </Button>
    </>
  );
}
