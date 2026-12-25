import type { ReactNode } from 'react';

interface SectionProps {
  /** Its name in the document: no two parts have the same. */
  id: string;
  title: ReactNode;
  /** One or two sentences beside the title or under it. */
  lead?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A part of the page under its title. How it is composed is for each part to say, by its class: no two in a row do it alike. */
export const Section = ({ id, title, lead, className = '', children }: SectionProps) => (
  <section aria-labelledby={id} className={`part px-frame ${className}`}>
    <div className="part-head">
      <h2 id={id} className="text-section">
        {title}
      </h2>
      {lead && <div className="part-lead">{lead}</div>}
    </div>
    {children}
  </section>
);
