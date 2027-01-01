# User guide

Four things you can do with Payee Only: ask for a payment, pay one, settle one, and check one. To try all of them without money, open the [simulation](https://payeeonly.xyz/demo/new).

**Before real money:** the contracts are tested but not audited, and a payment cannot be taken back. Start small.

## Ask for a payment

You need an address on BNB Chain that is yours. To ask, no wallet has to be connected, and you need no Zcash software. To receive the money at the end you need a BNB Chain wallet with a little BNB, or somebody who presses Settle for you.

1. Open [Request a payment](https://payeeonly.xyz/new).
2. Fill in the reference, the amount (1.50 to 500 USDT), your wallet and the expiry (1 hour to 90 days). Check the wallet twice: nobody can change it later.
3. Press **Create the request**. Now the address of this request exists.
4. Copy the link and send it, or let the payer scan the code.

Choose an expiry that gives the payer time. The app starts no payment when less than 30 minutes are left, and after the expiry you need a new request.

Keep the link. The whole request is in it, and only in it and in this browser. Without it nobody can settle. If the data of your browser was cleared, add the link again under [Your requests](https://payeeonly.xyz/requests).

## Pay a request

This page asks one wallet by itself: Noir Wallet. Another one can pay too, for example on a phone: see [From another Zcash wallet](#from-another-zcash-wallet).

You need [Noir Wallet](https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn) in desktop Chrome, with shielded ZEC. ZEC is the coin of Zcash. Shielded ZEC does not show its owner, balance or history on the chain; transparent ZEC does, and has to be shielded first. When your ZEC is still transparent, for example after a withdrawal from an exchange, the page offers **Shield your ZEC first**: Noir Wallet moves all transparent ZEC of the account into its own shielded funds, and after a few blocks you can pay. Everyone can see that your transparent address did so, and how much it was.

Your ZEC goes to a service that we do not run, NEAR Intents. We call it the route. It gives every payment its own Zcash address, the deposit address, takes the ZEC through a bridge, and delivers USDT on BNB Chain.

1. Open the link you got. Check the reference, the amount and the payee.
2. Press **Connect Noir Wallet** and approve. The page uses your transparent address for refunds and, only when you press for it, to shield ZEC that lies there or to sign a receipt.
3. Read what the page says about your refund address, and what will be public. Accept the terms of use.
4. Press **Pay from shielded ZEC**. Compare the amount and the address in the wallet's window with the page, then approve there.
5. Wait. Our own four payments took one to three minutes from the Zcash block to the USDT. Allow 15 minutes. You may close the page; the same browser shows the payment again.
6. Press **Copy the receipt link** and send it to the payee. It is the quickest way for them to see what you paid; they can also look for the receipt themselves.

**Show that you paid.** A shielded payment names no sender. If somebody has to know that it was you, open **Show that you paid** once the payment has arrived, write a note if you like (an order number, for example) and press **Sign the receipt**. Noir Wallet shows the text and signs it with your refund address; nothing is sent and it costs nothing. Give the signed link only to those who should know. Only the account with the refund address of the payment can sign. That is the one you paid from, unless you entered another refund address.

The amount of ZEC you approve holds the route's fees and a margin of 1%. What is not needed goes back to your refund address, unless it is too small to send. The payee gets the exact USDT.

### From another Zcash wallet

Some Zcash wallets can pay an exact amount of USDT on BNB Chain by themselves. Zodl, a wallet for phones, is one of them. Your payment is that wallet's own then: it shows the price, takes its fee, and chooses the address for a refund.

1. On the page of the request press **Pay from another Zcash wallet**. It shows the address and the amount, and until when to pay.
2. In that wallet choose to pay an exact amount, not to swap. Choose USDT on BNB Chain, which it may call Binance Smart Chain. **On any other network the money is lost.**
3. Give it the address of this request and the exact amount. Compare the amount, the network and the address before you confirm. Pay once.
4. Come back to the page and press **I have sent it**. The page then waits for the USDT and keeps you from paying twice in this browser. It cannot see the other wallet: read the status of the payment there.
5. When the USDT has arrived, press **Find the receipt**. Only a payment of exactly the amount of the request has one.

If that wallet says that the payment was refunded, open **Nothing was sent, or it was refunded** on the page. After that you can pay again, as long as the request has not expired.

## Settle

When the USDT has arrived, it waits at the address of the request. Moving it to the payee is one transaction.

1. Open [Your requests](https://payeeonly.xyz/requests) in the browser that made the request, or open the receipt. A request made at payeeonly.vercel.app, the earlier address, is in the list there; here, add it by its link.
2. Connect a BNB Chain wallet, for example MetaMask, with a little BNB for the network fee.
3. Press **Settle to the payee** and sign.

Anyone who has the link or the receipt can do this. The money can only go to the payee. Up to 50 requests can be settled in one transaction.

### Find the receipt

When money has arrived and the payer has not sent the receipt, open the request in your list and press **Find the receipt**. Your browser asks ZecBlock, a public index, which payment came to the address of the request, and checks what it names like any receipt. The index is some minutes behind, so the page looks again for a while. When nothing is found, ask the payer for the link: it does not mean that nothing was paid.

Your list shows what one node of BNB Chain says. The receipt compares two. Before you hand over something of value, open the receipt.

## Check a receipt

The payer gets the receipt link after paying and can send it to anyone. It opens in any browser, on any device, without a wallet. Six checks run:

1. The terms give this address, computed again on your device.
2. A Zcash service shows the payment: in a block, from shielded funds only, to the deposit address.
3. A second Zcash service says the same.
4. The route's record names this payment, this address and this amount.
5. The USDT arrived in full and before the expiry.
6. It was moved on to the payee.

Your browser does part of this itself. It computes the id of the Zcash transaction from its bytes where the source gives them, compares two operators of BNB Chain nodes, and after the verdict it looks at one block: open the first Zcash check to see whether that block holds the transaction. "Not checked here" beside the block only means that it could not be loaded. The verdict does not depend on it.

One verdict stands at the top:

| Verdict | What it means | What to do |
|---|---|---|
| Paid on time from shielded funds | All six checks pass | Nothing |
| Paid on time, one Zcash source | The same, but only one Zcash service confirms that shielded funds paid this. A second one did not answer, or could not say so | Check again later |
| Arrived, not settled | The USDT is at the address of the request (the invoice address) and waits | Settle |
| Payment in progress | It is on its way | Check again later |
| Partially paid, Paid after the expiry | The amount or the time does not match the request | Payee and payer talk to each other |
| Paid from transparent funds | The payment is fine, but the payer's address is visible | Nothing |
| Refunded by the route | The ZEC went back to the payer | The payer can pay the same link again until it expires. After that, make a new request |
| Not verifiable | Something contradicts the receipt, or a service gave no answer | Read which check says no. Do not ship |

A receipt can also carry the signature of the payer. The page then says **Signed by the payer**, with their note, or **Not signed by the payer** when the signature belongs to somebody else. The verdict is the same with and without it.

**Try to cheat** on the receipt page changes the amount, the payee or the expiry and shows which check notices.

## When something goes wrong

| What you see | Why | What to do |
|---|---|---|
| "Do not pay again yet" | The wallet's answer got lost. The ZEC may be on its way | Open the Activity of your wallet. If the payment is there, put its transaction id into the page, and the page follows it. If it is not there, open "The wallet did not send it" on the page, confirm what it asks and give the payment up. That can take a wait of 30 to 90 minutes. Pay again only after that |
| The price has moved | The real price is more than 2% higher than the one you saw | Look at the new one and decide. Above 10% the page stops and sends nothing; look at the new amount, then press Pay again |
| The route asks for more than the market | The price is more than 5% above the average price of ZEC on BNB Chain in the last half hour | Compare both amounts and decide |
| The signature of the route is missing or wrong | The answer with the deposit address may have been changed on its way, or this browser cannot check it | Nothing was sent. Try again later, or in a current version of Chrome |
| The transaction pays less than the route asked for | Another amount was sent than the page showed | Wait. The route may send it back. If it does, ask the payee for a new request |
| More USDT arrived than the request asked for | Two people, or two browsers, paid the same request | Everything goes to the payee. Ask them |
| A warning about the bridge | The bridge that credits ZEC has not moved for 15 minutes or more | Better wait |
| The wallet cannot confirm | Noir Wallet 2.3.0 cannot confirm a payment in its side panel | Close the side panel before you press Pay, so that the wallet opens in a window of its own |
| Nothing arrives for a long time | The route can hold or delay a payment | Keep the receipt link. If the route cannot deliver, it refunds to your transparent address |
| Another token was sent to the address of a request | `settle` moves USDT only | It is not lost: anyone can call `recover` in the contract, and it goes to the payee. The app has no button for that ([API](API.md#contract)) |
| USDT was sent to the address on another network | The address is valid on BNB Chain only | It cannot be recovered |

**Never send to the deposit address a second time.** It belongs to one payment and has a time limit.

## What others can see

> The payer's funds stay shielded: the payment reveals no balance, history or shielded address of the payer. The payment itself is public (amount, time, payee), and the refund address the payer supplies is publicly linked to it.

If your refund address has been used elsewhere, for example with an exchange, somebody could connect that use with this payment. The page says so before you pay.
