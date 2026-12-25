import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { gather } from './gather.ts';

export interface PublicFact {
  name: string;
  /** Until it is public: when it will be. "once sent" */
  when: string;
  /** Once it is public. */
  value?: ReactNode;
  time?: string;
}

/** Before it is public its place says when, in quiet type. It is never drawn in points: that would say that it is hidden. */
function Cell({ name, when, value, time }: PublicFact) {
  const isPublic = value !== undefined;
  const was = useRef(isPublic);
  const is = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (was.current === isPublic) return;
    was.current = isPublic;
    if (isPublic && is.current) return gather(is.current);
  }, [isPublic]);
  return (
    <div className="fact" data-public={isPublic || undefined}>
      <dt>{name}</dt>
      <dd>
        <span className="fact-when" aria-hidden={isPublic || undefined}>
          {when}
        </span>
        <span className="fact-is">
          <span ref={is}>{value}</span>
          <span className="fact-time">{time}</span>
        </span>
      </dd>
    </div>
  );
}

/** The outside: what everyone can see. A fact is written there when it has become public, never before. */
export function Band({ title, facts }: { title: string; facts: readonly PublicFact[] }) {
  const id = useId();
  return (
    <div className="band">
      <div className="band-head">
        <p id={id} className="text-title">
          {title}
        </p>
        <p className="band-count">
          {facts.filter((f) => f.value !== undefined).length} of {facts.length}
        </p>
      </div>
      <dl aria-labelledby={id} className="band-facts">
        {facts.map((f) => (
          <Cell key={f.name} {...f} />
        ))}
      </dl>
    </div>
  );
}

/** The band of a request that nobody has paid: `title` and what follows it are one sentence. */
export const NothingPublic = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="band band-nothing">
    <strong>{title}</strong> {children}
  </p>
);
