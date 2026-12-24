import { useState } from 'react';
import { Button, type ButtonKind } from '../kit/index.ts';

/** Reads the list now. It is busy for whoever pressed it: what the page reads by itself is no news. */
export function CheckAgain({ kind, check }: { kind: ButtonKind; check: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      kind={kind}
      wide={kind === 'ink'}
      busy={busy}
      busyWord="Checking"
      onPress={() => {
        setBusy(true);
        void check().finally(() => setBusy(false));
      }}
    >
      Check again
    </Button>
  );
}
