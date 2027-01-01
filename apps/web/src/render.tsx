// The HTML inside #root of every page, for the build (scripts/build.ts). A page is rendered as it stands before the
// first script: no world, no session, no address.
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { tree as notFound } from './entries/404.tsx';
import { tree as demoNew } from './entries/demo-new.tsx';
import { tree as demoPay } from './entries/demo-pay.tsx';
import { tree as demoReceipt } from './entries/demo-r.tsx';
import { tree as demoRequests } from './entries/demo-requests.tsx';
import { tree as demoShop } from './entries/demo-shop.tsx';
import { tree as landing } from './entries/index.tsx';
import { tree as live } from './entries/live.tsx';
import { tree as newRequest } from './entries/new.tsx';
import { tree as pay } from './entries/pay.tsx';
import { tree as receipt } from './entries/r.tsx';
import { tree as requests } from './entries/requests.tsx';
import { tree as shops } from './entries/shops.tsx';
import { tree as terms } from './entries/terms.tsx';
import { whole } from './ground/start.tsx';
import type { PageName } from './pages.ts';

const TREES: Record<PageName, ReactElement> = {
  index: landing,
  new: newRequest,
  requests,
  pay,
  r: receipt,
  live,
  shops,
  terms,
  '404': notFound,
  'demo/new': demoNew,
  'demo/requests': demoRequests,
  'demo/pay': demoPay,
  'demo/r': demoReceipt,
  'demo/shop': demoShop,
};

export const render = (page: PageName): string => renderToString(whole(TREES[page]));
