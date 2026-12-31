// The terms of use: the text of docs/TERMS.md between its two lines, word for word. A test holds one against the other.
import { SERVICES } from '../services.ts';

export type Block =
  | string
  /** The list the route's operator keeps (JURISDICTIONS_PAGE). */
  | { before: string; link: string; after: string }
  /** Points of a list, some with a first sentence that names them. */
  | ReadonlyArray<[name: string, text: string]>;
export interface TermsSection {
  title: string;
  /** `services`: the table below. */
  blocks: ReadonlyArray<Block | 'services'>;
}

export const INTRODUCTION = 'The site asks you to accept these terms before Noir Wallet pays. Whoever pays from another wallet with the address shown here uses the site under the same terms. They are short because the site does little: it shows a request, asks your own wallet to pay it, to shield ZEC for it or to sign its receipt, and reads public data.';

export const SECTIONS: readonly TermsSection[] = [
  {
    title: '1. What this is',
    blocks: [
      'Payee Only is open source software, made by one developer for the BNB Privacy Hackathon. No company stands behind it, and there is no support desk. It is not a bank, an exchange, a custodian or a payment service. It never holds your money and cannot move it: only your wallet can.',
      'We take no fee.',
    ],
  },
  {
    title: '2. Who may not use it',
    blocks: [
      {
        before: "You may not use this site if a sanctions list names you or your wallet address, or if you are owned or controlled by somebody on such a list. You may not use it if you live in, are in, or act for somebody in a country or region that the route excludes. The route's operator keeps the list and can change it: ",
        link: 'restricted jurisdictions',
        after:
          '. On 23 December 2026 it named Belarus, Central African Republic, Cuba, Democratic Republic of the Congo, Haiti, Iran, Iraq, Kuwait, Lebanon, Libya, Mali, Myanmar, North Korea, Papua New Guinea, Russia, Somalia, South Sudan, Sudan, Syria, Venezuela and Yemen, and in Ukraine the regions Crimea, Donetsk, Kherson, Luhansk, Sevastopol and Zaporizhzhia. Do not use a VPN or another person to get around this.',
      },
      'The refund address must be your own.',
    ],
  },
  {
    title: '3. The route',
    blocks: [
      'Your ZEC is changed into USDT by the 1Click Swap API, a public service of Intents Technology Limited (British Virgin Islands). They provide the technology. We do not run it, we are not their partner, and they have not looked at this site.',
      'You have no contract with Intents Technology and no claim against them because of this site. As far as the law allows, you release them, their affiliates and their people from liability for your use of it. They give you no warranty of any kind, and they do not promise a price, that a swap goes through, or that the service is up.',
      'Since 27 October 2026 the route settles every swap on a part of the NEAR network that is not public. What goes in and what comes out can be seen, the steps between cannot be checked. That your ZEC paid for the USDT is said by the route alone.',
    ],
  },
  {
    title: '4. What can happen to a payment',
    blocks: [
      [
        ['It is final.', 'Nobody can take back a transaction on Zcash or BNB Chain. Money sent to a wrong address or on a wrong network is gone.'],
        ['It has one address and a time limit.', 'Every payment gets its own deposit address. Do not send to it a second time, or after its time has passed: the money can be lost.'],
        ['It can wait.', 'The route, a bridge or a network can delay, block or hold a payment, for a time or without an end. Their rules against crime and sanctions can be the reason, and nobody has to tell you.'],
        ['It can come back.', 'If the route cannot deliver, it sends the ZEC to your refund address, less its fees. Fees are not returned, even when a swap fails.'],
        ['It can go wrong on the way between chains.', 'A bridge is software, run by others. It can fail or stand still.'],
        ['It can take longer than we think.', 'Our own four payments took one to three minutes after the Zcash block. Allow 15 minutes. That is an estimate and not a promise.'],
        ['It can come from another wallet.', 'If you pay from a wallet that this site does not ask, such as Zodl on a phone, you deal with that wallet: its quote, price, fee, refund address and refunds are its own. This site shows you the address and the amount, and reads on BNB Chain what arrives. It cannot undo a wrong network, a wrong amount or a second payment.'],
      ],
    ],
  },
  {
    title: '5. The price',
    blocks: [
      'The price you see first is a preview. When you press Pay, the site takes the real price. It has to carry the signature of the route, otherwise nothing is sent. If it is more than 2% higher than the one on your screen, you are asked again. More than 10% higher is refused. You are also asked when it is more than 5% above the average price of ZEC on BNB Chain in the last half hour. The payee gets exactly the USDT amount of the request.',
      "The ZEC amount that your wallet shows is the most the payment takes, apart from Zcash's network fee. It holds:",
      [
        ['', "the route's fees: the services that change and move the money are paid from it, and the route charges 0.25% more because this site uses it without a key;"],
        ['', 'a margin of 1%, in case the price moves against you before the swap is done.'],
      ],
      'What the swap does not need goes back to your refund address. The route can take a fee from it, so after a small payment there may be nothing left to send. If the price moves in your favour, the route keeps a part of the gain, half of it by its fee page on 23 December 2026. If it moves against you within the margin, you bear all of it.',
    ],
  },
  {
    title: '6. Your part',
    blocks: [
      'You take the risks of wallets, blockchains and digital assets yourself. You are responsible for your wallet, its recovery phrase and your computer, and for checking the request before you pay: who is paid, how much, for what. We do not know the payee and do not check what they sell. Refunds for goods are between you and them. So are taxes.',
    ],
  },
  {
    title: '7. The contracts',
    blocks: [
      'The money goes through a small contract on BNB Chain that can only send it to the payee. The contract is tested. It has not been audited. A mistake in it can cost the whole payment, so do not send an amount that you cannot afford to lose.',
    ],
  },
  {
    title: '8. What is public, and what we store',
    blocks: [
      "The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.",
      'That holds for a payment with Noir Wallet. A wallet that this site does not ask chooses the refund address by itself. It can be a shielded address of the payer, and the public record of the payment names it all the same.',
      'This site has no server of its own that stores anything, no cookies and no statistics. Your browser keeps your payments and requests on your computer until you remove them. The terms of a request stand behind the # of its link, and a browser does not send that part to the host.',
      'The site asks these services from your browser. Each of them sees your IP address, and that you come from this site.',
      'services',
      'The page with live data asks all of them when you open it: for the newest blocks, for the ZEC on the bridge and about four payments of our own. It asks nothing about you.',
      'Your wallet asks services of its own. Its maker says which.',
    ],
  },
  {
    title: '9. No advice, no promise',
    blocks: [
      'Nothing here is advice about money, law or tax, and nothing here recommends that you buy, sell or hold a cryptoasset. The site is a tool that you use on your own initiative. This holds for people in the United Kingdom in particular: neither we nor Intents Technology recommend trading in cryptoassets, and nothing here is an invitation or an inducement to deal in them.',
      'The site and the contract come as they are, without a warranty. As far as the law allows, we are not liable for a loss that comes from using them.',
    ],
  },
  {
    title: '10. Changes and contact',
    blocks: [
      'When the meaning of these terms changes, the version changes too, and the site asks you again before the next payment. Questions and mistakes: the issues page of the public repository.',
    ],
  },
];

/** "bnbchain.org": whose node it is, without the name of the machine. */
const owners = (origins: readonly string[]): string => origins.map((o) => new URL(o).hostname.split('.').slice(-2).join('.')).join(', ');

/** Who is asked, when, and what it learns. The hosts are those that the content security policy of the pages lets through. */
export const TABLE: ReadonlyArray<[service: string, when: string, learns: string]> = [
  ['1Click Swap API', 'You open a request, you look at a price, you pay, somebody checks a receipt', 'When you open a request, only that somebody did. After you accept the terms the amount, the address of the request and your refund address, again and again while the page is open. The id of your transaction'],
  ['ZecBlock and Blockchair', 'Before you pay, while a payment is on its way, somebody checks a receipt', 'The refund address, the deposit address, the id of the transaction and its block'],
  ['ZecBlock', 'Somebody presses Find the receipt', 'The address of a request that was paid, and which payments may belong to it. What is found is then checked like any receipt'],
  ['A Zcash node of ChainSafe', 'A payment is on its way, somebody checks a receipt', 'The deposit address, the id of the transaction and its block'],
  [`Public nodes of BNB Chain: ${owners(SERVICES.bnb)}`, 'Every page with a request', 'The address, the payee, the amount and the expiry of the request. From the list of a payee, all of its requests together. Just before the wallet is asked, and when you take back that another wallet has paid, publicnode.com hears the id and the address of the request as well'],
  [`More nodes of BNB Chain: ${owners(SERVICES.nodes)}`, 'Somebody checks a receipt or looks for one', 'The transactions of the payment on BNB Chain, and the id, the address, the payee, the amount and the expiry of the request'],
  [`A public node of NEAR: ${owners(SERVICES.near)}`, 'Before you pay, while a payment is on its way', 'That somebody asked whether the ZEC bridge moves. Nothing about your payment'],
  ['The host of this site', 'Always', 'Which page you open, not which request'],
];
