# Quality report

Status: 2 January 2027. How the web app was tested after its redesign, "from dark to clear": what was run, what came out, and what nobody has tried. The app itself is described in [WEB.md](WEB.md), its look in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

Every number comes from a log of a run or from the build. The logs are not part of the repository; section 9 has the commands that make them again.

## 1. In short

| | Result |
|---|---|
| Unit and component tests of the workspace | 5,840 pass, 47 are skipped, none fails |
| Drives in a real browser | 142 parts run, 142 well |
| axe-core | No finding on 367 states at two widths |
| Rules of the built site | All 17 kept |
| Layout shift of `/` | 0.0000 |
| Dependencies added for the redesign | None |
| Not tried | A real phone, Safari, Firefox, a screen reader with its voice (section 7) |

## 2. What was tested, and with what

**State.** The code after the third review and its repairs, on 1 January 2027. All 141 parts ran on one state: a checksum over the sources was the same before and after. After that run one waiting time in a drive was made longer, and the two parts it touches ran again. No check made a payment, used a wallet or wrote to a chain. Two parts (`live real` and `live late`) and the fork tests of the contracts read public data.

| | |
|---|---|
| Browser | Google Chrome 159.0.8154.113, without a window, driven by playwright-core 1.66.1 |
| Accessibility rules | axe-core 4.14.1 |
| Computer | Windows 10, Node 24.12.0, pnpm 10.10.0, a screen of about 144 pictures a second, other work running at the same time |
| Graphics | The graphics unit is on for the stage of `/` and for pictures a second |
| Pixel ratio | 2 |

| View | Size |
|---|---|
| Phone | 390 x 844, emulated |
| Narrow | 320 x 700 |
| Tablet | 768 x 1024 |
| Desktop | 1440 x 900 |
| The stage of `/` | 15 sizes: 1440x900, 1920x1080, 1280x720, 1024x768, 768x1024, 390x844, 390x664, 320x640, 1366x650, 660x800, 480x800 and 960x600, which move, and 720x560, 844x390 and 932x430, which have the still page |
| `/live` | 16 widths from 320 to 1920 |

"Emulated" means that Chrome on a computer takes the size of the window and the pixel ratio, and where it is said a slower network and processor. It is not a phone.

## 3. The three reviews

Each review looked at the finished pages and not at the work in progress. The reviewers were AI agents that had not built what they judged. "Blocks" is what had to be repaired before anything else.

| | Looked at | Findings | Of these block |
|---|---|---|---|
| First | The whole home page: its look, and attacks on it | 25 | 6 |
| Second | The home page in use, and every other page beside it | 26 | 4 |
| Third | The look, the truth of every text, the engine | 39 | 5 |

### First: the home page as one piece

| Found | Done |
|---|---|
| The ZEC that was sent stood on the dark side, although it is public | All four public facts stand on the clear side |
| Black windows without content between two scenes | The pool of points travels with the reader from scene to scene |
| A flat cut between the last scene of the stage and the page after it | The edge has one slant everywhere |
| With text at 200 percent, lines were cut off on a phone | Limits in rem: whoever needs more room gets the still page |
| A reader was thrown 700 to 2,000 px when the page changed between moving and still | The page keeps the line that is being read in its place |
| Reload and the way back landed somewhere else in scenes 2 to 4 | The same repair |
| The picture ran at the full rate while nobody scrolled | At rest it is drawn at most about 33 times a second, and not at all out of sight or under the film |
| Headings were lost in forced colours; the links to both chains were gone | Both are back |

One small finding was left: the dark stroke beside the edge ends under the head of the page. Carried on to the top, it would run through "Watch demo".

### Second: in use, and beside the other pages

| Found | Done |
|---|---|
| On a phone held sideways the head of `/` was covered by the first scene, with menu and film | It lies over the scene at every size |
| A label of the picture was printed over the two buttons at real phone heights | Labels have places of their own, or are left out where there is no room, and a drive tries the sizes |
| "Your part" on `/shops` had lost its styles | The build now refuses a class without a rule |
| The band of the simulation covered the state of a payment on `/demo/pay` | After "Pay" the head of the sheet stands below the band |
| A press that was refused gave no answer | The focus goes to the first wrong field, which says why |
| Arrow keys in the tabs used up the example | They move the focus only; Enter and Space choose |
| A screen reader was not told about a changed cent | It is announced |
| Hollow (asked) and solid (paid) amounts were kept on the home page only | They hold on every page |

In this round `/r` and `/live` moved to the clear ground, after every state had been compared on both. All 26 findings are repaired, and four more that came up in the proof.

### Third: look, truth, engine

| Found | Done |
|---|---|
| In the first window the texts cut a bite out of the pool at common sizes | The pool is whole at every size, and a drive measures the distance |
| The picture of a shared link showed the older product | New, made from the build by a script |
| The commands in the readme missed the build of one package | Added |
| A step of the guide for judges led somewhere else | The step names the way that exists |
| `/r` shifted by 0.05 to 0.08 at 1440 when a service was silent. This is older than the redesign | The verdict has its room from the first moment; the drive `receipt silent` cuts off each service in turn |
| On `/live` the places of values that were being read could not be seen; waiting gates were thin lines | Both have a body |
| One number written in the wrong way made the browser lay out the whole page, 55 to 63 ms at 390 with a slowed processor | It changes the text in place. The longest picture there now: 21 and 42 ms (section 6) |
| Every page waited for the styles of the home page | They are a sheet of their own. Other pages load about 22 kB of styles instead of 31 |
| About 7 kB of a library that no page uses | Left out of the build |
| From the clear half of `/` to a dark page the browser faded through a grey | A clean cut |

The full run after these repairs found five more faults, among them a home page over its height limit and 17 px of sideways scroll at 320 with letters twice as large. They are repaired too.

Checks that changed in this round, because the behaviour they described had been changed on purpose: the keyboard part of the kit, the sheet after "Pay", and how a hollow amount is read on paper. `live real` now names and counts a public node that answers 403 or 429, and then another node has to answer. New are the parts and rules for silent services, late answers, the height of `/`, the styles of each page and the distance of labels.

### After the third: the last repairs

An independent proof of the third round found no fault that blocks and seven smaller points, and two readers then looked at their repairs. Done: what stands on `/r`, `/pay`, `/requests` and `/demo/new` no longer moves when a verdict, the USDT or an example comes; shorter headlines on `/r`; two crowded windows of `/` hold fewer words; in forced colours the address of the payee disappeared from fixed terms, which is repaired and has a part of its own, `payee forced`. After these repairs all unit tests ran again, and every part of the drives but `stage frames` and `live real`.

## 4. Tests and build

| Suite | Passed | Skipped |
|---|---|---|
| `packages/core`, the library | 1,554 | 47, which are off without a switch: they ask real services, or need a local chain or an older version |
| `packages/session`, the app without its screens | 1,724 | 0 |
| `packages/checkout`, the payment button for shops | 88 | 0 |
| `packages/verify-cli` | 45 | 0 |
| `apps/web` | 2,360 | 0 |
| `examples/storefront` | 28 | 0 |
| `examples/locked-sale`, its TypeScript | 41 | 0 |
| `contracts` (Foundry) | 140, eight of them on a copy of BNB Chain | 0 |
| `examples/locked-sale` (Foundry) | 38 | 0 |

The type check passes in all packages. The contracts did not change in the redesign.

The build writes 107 files and then checks them against 17 rules: the pages, their ground, classes, styles, translation, the policy, inline code, links, sizes, one React for all, the wallet adapter, the simulation, the addresses a page may ask, places, words, the files for shops, and the licences.

## 5. Drives in the browser

A drive uses a page as a person would and compares what it finds. It also fails when the console says something, when a request fails, or when a page asks a host it should not.

| Drive | Parts | What they cover |
|---|---|---|
| `stage` | 14 | The first four scenes of `/`: places, labels, low windows, the still page, what lies under a text, wheel and keys, the place of the reader, large letters, the film, the head, every way to fail, starting twice, axe, pictures a second |
| `landing` | 15 | The rest of `/`: the example by mouse and by keyboard, one changed cent, wrong terms, reduced motion, no script, sizes, axe, 320 px |
| `kit` | 15 | Every part on both grounds: keyboard, focus, typing, targets, reduced motion, fonts, paper |
| `pay` | 18 | `/pay`: good and declined payments, a lost answer, expiry, refund, another wallet, reload, two tabs, a service that is cut off |
| `receipt` | 13 | `/r`: paid and not paid, changed receipts, pasting, silent services, paper |
| `flow` | 13 | The whole simulation from request to receipt at 1440 and at 390, by keyboard, with reload, tabs and time |
| `demo` | 9 | The band, the simulated wallet, the control panel |
| `payee` | 9 | `/new` and `/requests` |
| `shop` | 8 | `/shops` and `/demo/shop` |
| `live` | 8 | `/live`, also with the real public services |
| `shared` | 6 | What several pages use |
| `film` | 6 | The film: mouse, keys, phone, axe |
| `path` | 5 | The picture of a payment |
| `ground` | 3 | What holds for every page |
| **Together** | **142** | **142 well** |

Parts that only take pictures are not counted and were not run.

In the run with real services, `/live` showed that all four payments pass at each of three widths. At 390 it made 156 requests, and 15 of them were refused by public nodes that count their visitors; another node answered. At 768 and 1440 it made 130 each, and none was refused.

### Accessibility

| Check | Result |
|---|---|
| axe-core, states at 390 and at 1440 | No finding. 367 states: pay 128, receipt 58, shared 57, payee 54, landing 30, demo 20, shop 13, live 7 |
| axe-core, kit at 390, 768 and 1440 on both grounds | No finding |
| axe-core, the stage in five places while it moves, and the still one | No finding |
| The same states at 320, and at 390 with text of twice the size | No sideways scroll |
| Keyboard alone | The example on `/`, the whole simulation, and 175 stops on the page of the kit |
| Targets | At least 44 px high and wide |
| Reduced motion | The end state at once, on every page |
| Without script | `/` says everything that matters |
| Contrast | Worked out from the tokens by a test; the values are in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md#2-grounds-and-colours) |
| Paper | All 58 states of a receipt, black on white |

axe finds only what a program can find. What is heard was checked through the accessibility tree and the announcements of the page, not by listening. Forced colours were looked at by hand in the first two reviews; one drive holds the fixed terms.

## 6. Sizes and speed

### Scripts and styles

kB after gzip, as the build counts them, with the limit beside it. "First" is what the page loads at once, "all" includes what comes after a press.

| Page | First | Limit | All | Limit | Styles | Limit |
|---|---|---|---|---|---|---|
| `/` | 92.5 | 120 | 227.7 | 233 | 31.4 | 33 |
| `/new` | 151.8 | 220 | 162.1 | 220 | 22.1 | 24 |
| `/requests` | 162.9 | 220 | 186.9 | 220 | 21.9 | 24 |
| `/pay` | 194.9 | 220 | 251.2 | 253 | 22.1 | 24 |
| `/r` | 194.3 | 220 | 208.0 | 220 | 22.1 | 24 |
| `/live` | 176.8 | 220 | 187.1 | 220 | 21.9 | 24 |
| `/shops` | 73.3 | 80 | 73.3 | 80 | 21.9 | 24 |
| `/terms` | 83.0 | 220 | 83.0 | 220 | 21.9 | 24 |
| `/404` | 73.5 | 220 | 73.5 | 220 | 21.9 | 24 |
| `/demo/new` | 218.5 | 270 | 253.5 | 275 | 22.8 | 24 |
| `/demo/requests` | 210.7 | 270 | 250.7 | 275 | 21.9 | 24 |
| `/demo/pay` | 244.2 | 270 | 272.3 | 275 | 22.8 | 24 |
| `/demo/r` | 218.9 | 270 | 255.8 | 275 | 22.8 | 24 |
| `/demo/shop` | 179.8 | 195 | 236.8 | 240 | 21.9 | 24 |

Measured on the way to the browser, `/` loads 107 kB of scripts before the first press and 231 after all of them. That count includes what the server adds to each file.

The third round made the limits tighter: `/` from 236 to 233, `/pay` from 259 to 253, the simulation from 283 to 275, `/demo/shop` from 255 to 240. The limits for styles are new.

### Loading

390 x 844 with a pixel ratio of 2.6, 150 ms of delay, 1.44 Mbit/s, a processor four times slower, outside services cut off. The median of three runs, in ms.

| Page | First paint | Largest paint | Blocking time | Layout shift |
|---|---|---|---|---|
| `/` | 1,704 | 1,704 | 418 (303 to 522) | 0.0000 |
| `/new` | 1,084 | 1,428 | 133 | 0.0001 |
| `/pay` without a link | 1,068 | 2,424 | 134 | 0.0000 |
| `/pay` with a link | 1,064 | 5,016 | 126 | 0.0023 |
| `/r` without a link | 1,080 | 2,624 | 250 | 0.0000 |
| `/r` with a receipt | 1,068 | 1,068 | 255 | 0.0005 |
| `/live` | 1,060 | 1,060 | 205 | 0.0000 |

The largest paint of `/pay` with a link is the sentence that BNB Chain could not be read, which comes late because the services were cut off. These values were taken before one last rule in the styles of `/pay`. They are our own measurement and not a Lighthouse score.

### Pictures a second

An even scroll of ten seconds through the stage of `/`, two runs on the same build.

| Width | Processor | Pictures a second | Longest time between two |
|---|---|---|---|
| 1440 | as it is | 143.4 and 143.6 | 14 and 21 ms |
| 1440 | 4 times slower | 112.0 and 112.1 | 21 and 35 ms |
| 390 | as it is | 144.0 and 144.1 | 14 and 10 ms |
| 390 | 4 times slower | 125.3 and 116.0 | 21 and 42 ms |

With the slower processor 95 of 100 pictures came within 13.9 ms. Slowing the processor does not slow the graphics unit, so this says little about a weak phone.

### Layout shift and height

The stage shifts by 0.0000 at all 15 sizes, moving and still. With a service cut off, nothing on `/r` or `/live` moves by more than the limits of their drives (0.005 and 0.0005).

`/` is 11,768 px high at 1440 and 12,763 at 390. The limits are 11,800 and 12,800, and a drive holds them.

## 7. What was not tested

- A real phone: its graphics unit, its address bar that comes and goes, a double tap to zoom.
- Safari and Firefox.
- A screen reader with its voice.
- People. No test with users was made.
- Lighthouse on the redesigned pages.
- A computer with a weak graphics unit. Without one the page shows its still pictures, and that was tested.
- A real payment through the redesigned pages, and a real wallet on them. The drives use simulated ones.
- The commands of the readme in a fresh copy of the repository, since the missing one was added.
- Forced colours by a drive, but for fixed terms, and a page that lies in a hidden tab.

## 8. Known limits

- `/` has little room: 32 px of height at 1440 and 37 at 390, and 5.3 kB of script.
- The blocking time of `/` is 418 ms on the slowed phone, and the three runs lie far apart. The reviews did not make it better.
- On a phone the upper half of the window is empty and dark for a stretch of the crossing.
- `/pay` shifts by 0.0005 when the amount takes the place that was kept for it, and by 0.0018 on a phone when BNB Chain cannot be read.
- `/pay` shifts by up to 0.11 at some widths when it is loaded anew after the answer of a wallet got lost: the page then says how to find the payment first.
- On `/r` at 390 the row of the second Zcash source can grow by 20 px after the reader asks that source.
- With text at 200 percent the head of the page takes three lines on a phone. Nothing is cut off.
- The example on `/` loads 6.2 kB of a library that it never uses.
- The drives of `/live` need public nodes. One part ran out of time once while it waited for one, got a longer wait, and then passed. The rule for a skipped block height (answer 422) has not met one since it was written.
- The part `stage under` failed once at 960 x 600 in the second round, on earlier code. The cause was not found. It has passed in every run since.
- The films show the look before the redesign.

**Dependencies.** Against the last version before the redesign no `package.json` and no lockfile has changed: nothing was added and nothing removed. Two font packages among the development dependencies of `apps/web` (`@fontsource-variable/chivo` and `chivo-mono`) are not used by anything.

## 9. Run it again

First the installation and the first build of [DEVELOPMENT.md](DEVELOPMENT.md#first-build). Then, in the root of the repository:

```sh
pnpm typecheck
pnpm -r --workspace-concurrency=1 test
pnpm --filter @payeeonly/web build     # ends with the 17 rules and the table of sizes
pnpm --filter @payeeonly/web check     # the rules alone, on the build that is there
```

The contracts, with Foundry. `SKIP_FORK=1` leaves out the eight tests that read BNB Chain:

```sh
cd contracts
forge test
```

A drive runs one part and needs Google Chrome. Most parts start the development server by themselves when no `--dist` is given:

```sh
cd apps/web
npx tsx drives/stage.ts frames --dist dist          # pictures a second; let nothing else run
npx tsx drives/landing.ts weight --dist dist        # sizes, layout shift and height of /
npx tsx drives/flow.ts tour 1440 390 --dist dist    # the whole simulation at two widths
npx tsx drives/receipt.ts axe                       # every state of a receipt at two widths
```

The head of each file in `apps/web/drives` lists its parts.
