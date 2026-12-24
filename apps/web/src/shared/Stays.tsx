import { Row } from '../kit/sheet.tsx';

/** The other side of the band: what a payment shows nobody. */
export const SHIELDED = ['Balance', 'Shielded history', 'Shielded address'];

export const Stays = () => (
  <Row name="Stays shielded">
    <ul className="flex flex-wrap gap-x-6 font-medium">
      {SHIELDED.map((what) => (
        <li key={what}>{what}</li>
      ))}
    </ul>
    <p className="text-small text-ink-2">This page never sends, stores or shows them.</p>
  </Row>
);
