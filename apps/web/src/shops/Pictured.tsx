// What a buyer sees of the button, drawn: this page runs no button, and has to show one without a script as well. The words and
// the marks are those of packages/checkout/src/button.ts, and a test compares them.

export const PICTURED = {
  note: 'If you have already paid, do not pay again.',
  paid: 'Paid.',
  more: 'The shop has the full amount.',
  strokes: 'M1 15.5l6-15M10 15.5l6-15',
  done: 'M10 1a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM6.6 9.7l-1.2 1.2 3.53 3.54 5.7-6.37-1.26-1.14-4.5 5.03z',
} as const;

const Amount = () => <span className="block text-title font-strong">48.50 USDT</span>;

/** The button as a buyer finds it. */
const Unpaid = () => (
  <div className="rounded-field border border-ink-2 p-4 min-[30rem]:p-6">
    <Amount />
    <span className="block text-small">Pay before 1 Mar 2027, 12:00 UTC</span>
    <span className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-field bg-gold px-4 py-2 text-center font-strong text-on-gold">
      <svg viewBox="0 0 17 16" className="h-4 w-4 flex-none fill-none stroke-current stroke-2">
        <path d={PICTURED.strokes} />
      </svg>
      Pay from shielded ZEC
    </span>
    <span className="mt-3 block text-small">{PICTURED.note}</span>
  </div>
);

/** The first half of the picture, for the landing page. */
export const PicturedUnpaid = () => (
  <figure>
    <div role="img" aria-label="The button before the payment, with the amount, the time to pay and the press" className="rounded-sheet bg-ink p-4 text-ground">
      <Unpaid />
    </div>
    <figcaption className="mt-3 text-small text-ink-2">A picture of the button.</figcaption>
  </figure>
);

export const Pictured = () => (
  <figure>
    <div role="img" aria-label="The button before the payment, with the amount, the time to pay and the press, and after it, with the word Paid" className="grid gap-4 rounded-sheet bg-ink p-4 text-ground min-[30rem]:p-8">
      <Unpaid />
      <div className="rounded-field border border-ink-2 p-4 min-[30rem]:p-6">
        <Amount />
        <span className="mt-3 flex gap-2">
          <svg viewBox="0 0 20 20" fillRule="evenodd" className="h-6 w-6 flex-none fill-current">
            <path d={PICTURED.done} />
          </svg>
          <span>
            <span className="block font-strong">{PICTURED.paid}</span>
            <span className="block">{PICTURED.more}</span>
          </span>
        </span>
      </div>
    </div>
    <figcaption className="mt-3 text-small text-ink-2">A picture of the button in a shop: before the payment, and after it.</figcaption>
  </figure>
);
