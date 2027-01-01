import { C, Picture } from './kit.js';

export default () => {
  const p = new Picture({
    slug: 'deployment-architecture', w: 1200, h: 880, title: 'From the source to what runs',
    lead: 'Nothing of ours runs on a server. A host hands out files, and the browser may only talk to what each page needs.',
    desc: 'The contracts are compiled, their address is predicted from the code, they are deployed at that address, and the deployed code is compared with the build. That address is built into the web app. The web app is rendered into fourteen static pages, checked against seventeen rules, packed and handed to a static host by hand; a script then compares the public address with the build. In the browser each page may reach only the services it needs: the start page, the page for shops, the terms and the simulation none, the pages of the payee four nodes of BNB Chain, the receipt also the route and three Zcash services, and the pay page and the page with live data also one NEAR node.',
  });
  const w = 200;
  const X = [60, 290, 520, 750, 950];
  p.zone('chain', 40, 124, 1120, 160, 'Contracts, once');
  const c = (i, id, name, rows, o) => p.box(id, [60, 345, 630, 915][i], 172, 225, 92, name, rows, o);
  c(0, 'sol', 'Compile', ['Solidity 0.8.27, no', 'owner, no upgrade']);
  c(1, 'pre', 'Predict', ['The address follows', 'from the code']);
  c(2, 'dep', 'Deploy', ['Signed in our wallet, at', 'the predicted address'], { kind: 'chain' });
  c(3, 'cmp', 'Compare', ['Code on the chain equals', 'our build']);
  p.run([[285, 218], [345, 218]], { from: 'sol', to: 'pre' });
  p.run([[570, 218], [630, 218]], { from: 'pre', to: 'dep' });
  p.run([[855, 218], [915, 218]], { from: 'dep', to: 'cmp' });
  p.zone('web', 40, 350, 1120, 184, 'Web app, each time');
  const b = (i, id, name, rows, o) => p.box(id, [60, 345, 630, 915][i], 398, 225, 92, name, rows, o);
  b(0, 'build', 'Build', ['14 static pages, with the', 'address built in']);
  b(1, 'rules', 'Check', ['17 rules: policy, budget,', 'words, licences']);
  b(2, 'pack', 'Pack and send', ['By hand, from the', 'command line']);
  b(3, 'host', 'Static host', ['Vercel: files and', 'headers, no function'], { kind: 'theirs' });
  p.run([[285, 444], [345, 444]], { from: 'build', to: 'rules' });
  p.run([[570, 444], [630, 444]], { from: 'rules', to: 'pack' });
  p.run([[855, 444], [915, 444]], { from: 'pack', to: 'host' });
  p.run([[1027, 264], [1027, 318], [252, 318], [252, 398]], { label: 'the compared address', at: [600, 310], from: 'cmp', to: 'build' });
  p.run([[172, 490], [172, 512], [1027, 512], [1027, 490]], { kind: 'read', from: 'build', to: 'host' });
  p.text(600, 517, 'compared byte by byte after sending', { size: 14.5, fill: C.ink2, anchor: 'middle', ground: C.ground2, free: true });
  p.zone('run', 40, 580, 1120, 216, 'In the browser: whom a page may talk to', { note: 'Enforced by the policy of each page' });
  const r = (i, id, name, rows) => p.box(id, [60, 335, 610, 885][i], 630, 255, 146, name, rows);
  r(0, 'none', 'Start, terms, simulation', ['And the page for shops.', 'They ask nobody']);
  r(1, 'payee', 'New and your requests', ['New: 4 nodes of BNB Chain', 'Requests: as a receipt,', 'to find one']);
  r(2, 'receipt', 'Receipt', ['6 nodes of BNB Chain', 'The route', '3 Zcash services']);
  r(3, 'pay', 'Pay and live data', ['4 to 6 nodes of BNB Chain', 'The route', '3 Zcash services', '1 NEAR node, for the bridge']);
  p.legend([['own', 'Next step'], ['read', 'Reading only'], ['ours', 'Ours'], ['chain', 'On the chain'], ['theirs', 'Used as it is']], 842);
  return p;
};
