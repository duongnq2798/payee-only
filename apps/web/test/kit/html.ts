import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tagsOf, type Tag } from '../../scripts/built.ts';

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
/** What a person can select and copy: the text without its tags. */
export const wordsIn = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e] ?? e);

/** What a screen reader says: the words without those that are hidden from it, or that nobody can reach now. */
function heardIn(html: string): string {
  const silent: boolean[] = [];
  let said = '';
  for (const [, closes, attributes = '', alone, text] of html.matchAll(/<(?:(\/)?[a-z][\w-]*([^>]*?)(\/)?)>|([^<]+)/g)) {
    if (text !== undefined) said += silent.at(-1) ? '' : text;
    else if (closes) silent.pop();
    else if (!alone) silent.push(silent.at(-1) === true || / (?:inert=""|aria-hidden="true")/.test(attributes));
  }
  return wordsIn(said);
}

export interface Html {
  html: string;
  words: string;
  heard: string;
  tags: Tag[];
  /** Every value of an attribute, in the order of the page. */
  all(attribute: string): string[];
  /** The one tag with this name, or with this name and attribute. */
  one(name: string, attribute?: string, value?: string): Tag;
}

export function htmlOf(element: ReactElement): Html {
  const html = renderToStaticMarkup(element);
  const tags = tagsOf(html);
  return {
    html,
    words: wordsIn(html),
    heard: heardIn(html),
    tags,
    all: (attribute) => tags.flatMap((t) => t.attributes.get(attribute) ?? []),
    one(name, attribute, value) {
      const found = tags.filter((t) => t.name === name && (attribute === undefined || (value === undefined ? t.attributes.has(attribute) : t.attributes.get(attribute) === value)));
      if (found.length !== 1 || !found[0]) throw new Error(`${found.length} times <${name} ${attribute ?? ''}> in ${html}`);
      return found[0];
    },
  };
}
