import { useId, type ReactNode } from 'react';

export interface PublicFact {
  name: string;
  /** Until it is public: when it will be. "once sent" */
  when: string;
  /** Once it is public. */
  value?: ReactNode;
  time?: string;
}

/** The outside: what everyone can see. A fact is written on the ground when it has become public, never before. */
export function Band({ title, facts }: { title: string; facts: readonly PublicFact[] }) {
  const id = useId();
  return (
    <div className="band">
      <div className="band-head">
        <p id={id} className="text-title">
          {title}
        </p>
        <p className="text-small font-medium">
          {facts.filter((f) => f.value !== undefined).length} of {facts.length}
        </p>
      </div>
      <dl aria-labelledby={id} className="band-facts">
        {facts.map((f) => (
          <div key={f.name} className="fact" data-public={f.value !== undefined || undefined}>
            <dt>{f.name}</dt>
            <dd>
              <span className="fact-when" aria-hidden={f.value !== undefined || undefined}>
                {f.when}
              </span>
              <span className="fact-is">
                <span>{f.value}</span>
                <span className="fact-time">{f.time}</span>
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The band of a request that nobody has paid: `title` and what follows it are one sentence. */
export const NothingPublic = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="band">
    <strong className="font-medium">{title}</strong> {children}
  </p>
);
