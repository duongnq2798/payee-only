import { TERMS_VERSION } from '@payeeonly/session';
import { WatchDemo } from '../film/index.ts';
import { JURISDICTIONS_PAGE } from '../ground/links.ts';
import type { PageProps } from '../ground/page.ts';
import { Link } from '../kit/link.tsx';
import { PageFrame } from '../shared/PageFrame.tsx';
import { INTRODUCTION, SECTIONS, TABLE, type Block } from './text.ts';

const idOf = (title: string): string => `section-${Number.parseInt(title, 10)}`;

function Text({ block }: { block: Block }) {
  if (typeof block === 'string') return <p>{block}</p>;
  if ('link' in block)
    return (
      <p>
        {block.before}
        <Link href={JURISDICTIONS_PAGE} away>
          {block.link}
        </Link>
        {block.after}
      </p>
    );
  return (
    <ul className="border-b border-line">
      {block.map(([name, text]) => (
        <li key={text} className="border-t border-line py-3">
          {name && <strong className="font-medium">{name}</strong>} {text}
        </li>
      ))}
    </ul>
  );
}

const Services = () => (
  <table className="w-full border-b border-line text-left text-small max-[48rem]:block [&_td]:align-top [&_th]:align-top">
    <thead className="text-ink-2 max-[48rem]:sr-only">
      <tr>
        {['Service', 'When', 'What it learns'].map((h) => (
          <th key={h} scope="col" className="py-3 pr-4 font-normal">
            {h}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="max-[48rem]:block">
      {TABLE.map(([service, when, learns]) => (
        <tr key={service} className="border-t border-line max-[48rem]:block max-[48rem]:py-3">
          <th scope="row" className="font-medium max-[48rem]:block min-[48rem]:w-1/3 min-[48rem]:py-3 min-[48rem]:pr-4">
            {service}
          </th>
          <td className="max-[48rem]:block max-[48rem]:text-ink-2 min-[48rem]:py-3 min-[48rem]:pr-4">{when}</td>
          <td className="max-[48rem]:block min-[48rem]:w-1/3 min-[48rem]:py-3">{learns}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** A column of text, and beside it the list of its sections, which stays in view while somebody reads. */
export const TermsPage = ({ name, band }: PageProps) => (
  <PageFrame name={name} always={<WatchDemo />} band={band}>
    <div className="grid gap-x-12 gap-y-8 min-[60rem]:grid-cols-[16rem_minmax(0,1fr)]">
      <div className="min-[60rem]:col-start-2">
        <h1 className="text-headline">Terms of use</h1>
        <p className="mt-4 text-ink-2">Version {TERMS_VERSION}</p>
        <p className="mt-6 max-w-text text-lead">{INTRODUCTION}</p>
      </div>
      <nav aria-label="Sections" className="min-[60rem]:col-start-1 min-[60rem]:row-span-2 min-[60rem]:row-start-1">
        <ul className="border-b border-line text-small min-[40rem]:grid min-[40rem]:grid-flow-col min-[40rem]:grid-cols-2 min-[40rem]:grid-rows-5 min-[40rem]:gap-x-12 min-[60rem]:sticky min-[60rem]:top-6 min-[60rem]:block">
          {SECTIONS.map(({ title }) => (
            <li key={title} className="border-t border-line">
              <a href={`#${idOf(title)}`} className="grid min-h-11 content-center underline-offset-4 hover:underline">
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="grid gap-12 min-[60rem]:col-start-2">
        {SECTIONS.map(({ title, blocks }) => (
          <section key={title} id={idOf(title)} aria-labelledby={`${idOf(title)}-title`} className="grid max-w-text gap-4 min-[48rem]:max-w-[36rem]">
            <h2 id={`${idOf(title)}-title`} className="text-title">
              {title}
            </h2>
            {blocks.map((b, i) => (b === 'services' ? <Services key={i} /> : <Text key={i} block={b} />))}
          </section>
        ))}
      </div>
    </div>
  </PageFrame>
);
