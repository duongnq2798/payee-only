import { useId, type ReactNode } from 'react';

interface SectionProps {
  title: string;
  /** One or two sentences under the title. */
  lead?: ReactNode;
  /** What stands under them, one button. */
  under?: ReactNode;
  /** On the darker of the two grounds. */
  dark?: boolean;
  /** The title stands at the left of what it names, where there is room. */
  beside?: boolean;
  children: ReactNode;
}

export function Section({ title, lead, under, dark, beside, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`px-frame py-16 min-[60rem]:py-24 ${dark ? 'bg-ground-2' : ''}`}>
      <div className={`grid gap-8 min-[60rem]:gap-12 ${beside ? 'min-[60rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : ''}`}>
        <div className="grid content-start gap-3">
          <h2 id={id} className="text-section">
            {title}
          </h2>
          {lead && <p className="max-w-text text-lead">{lead}</p>}
          {under && <div className="mt-3">{under}</div>}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}
