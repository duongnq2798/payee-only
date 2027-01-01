# Design intelligence

Status: research of 1 January 2027, before the fourth design round. It says what was read, what was measured, and what follows for the site. It decides nothing by itself: the look in force is `design/v3/DIRECTION.md`, the rules of every page are in `docs/WEB.md`.

How to read the numbers. "Measured" means measured on the build of 1 January 2027, in Chrome, on one computer with an Intel UHD graphics unit and a screen of 144 Hz that did other work at the same time. Slowing the processor in the browser does not slow the graphics unit, so it does not stand for a weak phone. "Estimate" means nobody has built it yet. Licences and dates of repositories come from GitHub on the same day.

## 1. The project today

**The product.** A payment request in USDT on BNB Chain, paid from shielded ZEC, with a receipt that anybody can check without a wallet (`docs/PRODUCT.md`). Readers are the payee who asks, the payer who approves, and a third person who checks.

**The identity is settled and strong.** Three materials with one meaning each: points are what stays in the dark, gold light is this payment, ivory type is what everyone can read. Around them one picture, the path: pool, six gates, blocks. And one sign, the two strokes of a crossed cheque. The picture shows real states. A gate opens when its check has passed.

**What is there to build on.**

| What | Why it matters | Source |
|---|---|---|
| The path is already a small 3D world with its own camera model and drawing code | A moving camera needs one new function, not a 3D library | `apps/web/src/path/model.ts`, `draw.ts` |
| The light can run, stop and turn round half way | New scenes can drive it in place of a second engine | `apps/web/src/path/light.ts` |
| Points gather into type when a fact becomes public | A typographic motion that carries the meaning of the product | `apps/web/src/kit/gather.ts` |
| One changed cent shuts a gate, decided by the real checks of the library | The best demonstration on the site | `apps/web/src/landing/cheat.ts` |
| Everything a visitor can do in the example also works in the simulation, without a wallet | A complete walk for somebody who only wants to see it | `/demo/new` |

**What the next round is about.** The first screen is the one large scene, and it holds the promise, the proof and the thing to try at the same time. The sections after it stand evenly. The task is pacing: give the strong parts a scene each, say each thing once, and carry the picture through the page.

| Home page, measured | 1440 x 900 | 390 x 844 |
|---|---|---|
| Height | 8,650 px | 11,206 px |
| Words in the hero | 133 | 111 |
| Controls in the hero, without the head | 11 in the page, 10 to be seen at rest | the same |
| Height of the picture in the hero | 816 px | 192 px |
| "What is proven today" begins at | 5,333 px | 6,944 px |
| Space between main sections | 120.6 px nearly everywhere | |

Length alone is not the point: the landing pages of Linear, Increase, Oxide and Tempo are 9 to 12 windows long, ours is 9.6.

## 2. Technical architecture

| Topic | Today | Source |
|---|---|---|
| Framework | React 19, Vite 8, TypeScript, Tailwind 4 with our own tokens only | `apps/web/package.json`, `docs/WEB.md` section 5 |
| Pages | One document and one entry per page, no router in the browser, written as HTML at build time | `apps/web/src/pages.ts`, `scripts/build.ts` |
| Logic | `packages/core` (terms, addresses, checks) and `packages/session` (states of a payment). A screen shows a snapshot and holds no rule of its own | `docs/WEB.md`, `docs/SESSION.md` |
| Services | No server of ours. Each page may ask only the services named for it. `/` asks nobody | `src/services.ts`, `scripts/policy.ts` |
| Static parts of `/` | What nobody can change is HTML only and in no script (`Kept`). Motion there has to be CSS or a small script on the document | `src/shared/Kept.tsx`, `src/landing/LandingScreen.tsx` |
| Motion | CSS, the canvas of the path, a canvas of `gather.ts`. No motion library | `docs/WEB.md` section 5 |
| Fonts | Host Grotesk and JetBrains Mono, subsets from the own origin | `src/styles/app.css` |
| Delivery | Static files with fixed headers; the public address is compared with the build | `scripts/vercel.ts`, `scripts/check-live.ts` |
| Checks | Type check, unit tests, and the rules of the built site in CI. The drives in a real browser are started by hand | `.github/workflows/`, `scripts/check-dist.ts`, `apps/web/drives/` |

**The budget is two limits, not one** (`budgetOf` in `scripts/check-dist.ts`; kB of JavaScript, gzip):

| `/` | Measured | Limit | Free |
|---|---|---|---|
| First load | 103.0 | 120 | 17.0 |
| Everything the page can load, also later | 234.8 | 236 | 1.2 |

So loading a part later does not make room. New script needs something else to go, or a decision to raise the second limit. The one style sheet has 23.3 kB and no limit yet.

**Cost of the living picture.** At 1440 the two moving canvases of the hero take about 190 ms of script in a second and the page runs at about 95 pictures a second. With the picture paused, and everywhere below the hero, it is 144. With the processor slowed four times, three runs gave 87, 129 and 142. The sections below are cheap, so there is room for motion there; the hero has to become lighter before it gets anything new.

## 3. Repositories that were read, and their strengths

Read as text only. Nothing was installed.

| Repository | Licence | Strength | For us |
|---|---|---|---|
| [flowtoken](https://github.com/Ephibbs/flowtoken) | MIT | Streamed text: what is settled never moves again | Study |
| [torph](https://github.com/lochie/torph) | MIT | Changing text: what stays keeps its place, only the difference moves | Adapt |
| [rough-notation](https://github.com/rough-stuff/rough-notation) | MIT, last commit 2020 | A mark that is drawn when the reader needs it | Adapt |
| [react-text-transition](https://github.com/WinterCore/react-text-transition) | MIT, last commit 2023 | Simple swap of one line for another | Adapt |
| [LineHoverStyles](https://github.com/codrops/LineHoverStyles) | MIT | Hover lines in CSS that come in on one side and leave on the other | Adapt |
| [OnScrollTypographyAnimations](https://github.com/codrops/OnScrollTypographyAnimations) | MIT | Pacing: one line gets a whole screen | Leave out |
| [ScrollBlurTypography](https://github.com/codrops/ScrollBlurTypography) | MIT | Letters that come into focus | Leave out |
| [typewriterjs](https://github.com/tameemsafi/typewriterjs) | MIT | Typed text with a cursor | Leave out |
| [cinetic](https://github.com/Leonxlnx/cinetic) | MIT | Guides on directing: one thing stays recognisable through every change | Adapt |
| [hyperframes](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Rules for a camera: one main direction, stillness before the climax, one state for every position | Adapt |
| [impeccable](https://github.com/pbakaus/impeccable) | Apache-2.0 | One authored moment; no identical entrance on every section | Adapt |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | MIT | One idea per section, few words per screen | Study |
| [ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | MIT | A broad list of basics: targets, focus, loading | Study |
| [hallmark](https://github.com/Nutlope/hallmark) | MIT | Rules that can be counted: words per window, equal gaps, repeated facts | Adapt |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | MIT | Purpose, cause before effect, short answers to a press | Adapt |
| [anthropics/skills](https://github.com/anthropics/skills) | none for the whole; `frontend-design` has Apache-2.0 | Boldness in one place, structure that carries information | Adapt |
| [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) | MIT | Descriptions of the look of known brands | Study |
| [logo-design-skill](https://github.com/kaankiziltug/logo-design-skill) | MIT | Tests for a mark at 16 px and in one colour | Leave out |
| [gsap-skills](https://github.com/greensock/gsap-skills) | MIT | Good habits for scroll work, tied to GSAP | Study |
| [dimensional-drawing](https://github.com/enesozturk/dimensional-drawing) | MIT | An exploded view with leaders, lines first and faces after | Adapt |
| [web-design-studio](https://github.com/MustBeSimo/web-design-studio) | MIT | Found in the search: a checklist for scroll stories (opening, change, readable hold, exit) | Study |

The categories without an address in the brief (explainer videos, cinematic styles, reels, image to motion) were searched by name. What turned up makes video files or sells a service. Nothing there helps a web page.

**Sites that were opened** at 1440, most also at 390. What they teach: one object owns the first window (Oxide, AirPods, Increase). At most one or two pinned scenes on a page (Tempo). The ground or the scale changes a few times (Mullvad, Mercury). One control stands directly under the picture it changes (the article on the mechanical watch by Bartosz Ciechanowski). First windows with few words: Tempo 26, Increase 33, Family 45, Mercury 53.

**What is common in this field** and would make us look like everybody: gold or amber on near-black by itself, a sphere of points, a stream between two ends, padlocks and coins, pills with the block height, a grey second half of a headline, a giant name in the foot, and a pinned list of steps beside a card. What nobody else has: six gates that answer to real checks, the block that moves when a term changes, and the two strokes. Those have to carry the scenes.

## 4. The four lists

### 4.1 Worth integrating

Nothing from outside has to be installed. What is worth wiring in is in the browser or in our own code.

| What | Use | Condition |
|---|---|---|
| `path/model.ts`, `draw.ts`, `light.ts` | The one world for every scene of the home page | A function for a free camera, and only what is in the frame is drawn |
| `kit/gather.ts` | The public facts beside the pool | Needs a second origin: the pool and not only the surroundings of the letter |
| WebGL, written by hand, as a second pen beside the canvas pen | The points of a moving camera | Only on `/`, loaded after the first picture, with a still version for everybody else |
| `position: sticky` | The stage, a heading beside a long list | No script takes over the scrolling |
| IntersectionObserver | Start a scene once, stop what is out of sight | The text stands complete without it |
| CSS scroll timelines (`animation-timeline: view()`) | Small drawings below the stage | Chrome 115, Safari 26, Firefox 159 ([status](https://api.webstatus.dev/v1/features/scroll-driven-animations)). Inside `@supports`, with the end state as default |
| Names for view transitions | The head stands while pages change | Nothing more than that on pages of a payment |

### 4.2 Worth adapting

| Technique | From | Our form |
|---|---|---|
| Only the difference moves | Torph | An address turns over character by character when a term changes, about 500 ms, 45 lines |
| A mark drawn at the right moment | Rough Notation | The ring around the one open point of 473, in ivory |
| Swap of one line | React Text Transition | The new verdict rises a little; the old one goes at once, so a refusal is never late |
| A line with a direction | LineHoverStyles | Links of one line in head, foot and evidence, only where a pointer hovers |
| One state for every position | HyperFrames | The camera is a pure function of the scroll position, so it also runs backwards |
| Keep one thing recognisable | Cinetic | The gold light goes through every scene |
| Zoom by factors, lines first and faces after | Dimensional Drawing | The camera; later perhaps the block that opens into its four terms |
| Countable rules | Hallmark | Words per window, height of a section, different gaps |
| Cause before word | Emil Kowalski's skills | No label says "Pass" before the light has reached its gate |

### 4.3 Worth studying

FlowToken, Taste, UI UX Pro Max, GSAP skills, Web Design Studio, awesome-design-md, and the sites of section 3. Their use is a checklist or a comparison. None of their looks is to be copied.

### 4.4 Left out on purpose

| Tool | Why |
|---|---|
| GSAP with ScrollTrigger | 46.4 kB, where 17 are free in the first load and 1.2 in all. It is free of charge under a licence of its own that is not an open-source one. What it would do here is `position: sticky` and one number |
| Motion, React Spring | No use on a screen that CSS, the Web Animations API and our light do not cover |
| Three.js, React Three Fiber | The world exists and is orthographic; only the points need the graphics unit |
| Lenis and every other smooth scroll | It takes over the scrolling of the page. The picture may follow softly, the page may not |
| FlowToken, Torph, Rough Notation, React Text Transition as packages | Far larger than the 12 to 45 lines they would save; Torph and Rough Notation also write a style element, which our policy refuses |
| TypewriterJS | Writes `innerHTML` and a style element, and makes people wait for a text that is known |
| Blur, scrambled and split letters | The tests forbid blur. And here points mean "hidden": a headline has to be readable in the first frame |
| Scrubbed video, loaders, custom cursors, sound | Weight or waiting without a gain for somebody who pays |
| A polyfill for scroll timelines | The end state is a complete fallback |

## 5. Recommended technology

1. **No new dependency.** React, CSS and our own path code stay the whole stack.
2. **A hand-written WebGL pen for the home page only.** A trial with a free camera over our own world ran at 135 to 144 pictures a second at 1440, with 0.8 ms of script for each. The same trial on canvas 2D ran at 35, and at 18 with a pixel ratio of 2. Under our kind of policy, with trusted types, it runs.
3. **Canvas 2D stays** for the first picture, the app and every other page.
4. **The still version is a full version.** One fallback for reduced motion, no script, a very low window, and a computer without a graphics unit, where the WebGL trial reached only 23 pictures a second. The browser can tell: it gives no context when asked with `failIfMajorPerformanceCaveat`.
5. **CSS scroll timelines for lines and fields.** Tried on the finished page: no measurable loss of pictures and no layout shift. A test with our build tools: write `animation-timeline` after `animation`. In the other order the style compiler drops it without a word.
6. **Budget.** The camera and the pen are estimated at 5 kB. First remove what the new order no longer needs, then measure, and only then decide about the limit of 236. Give the style sheet a limit too.

## 6. Motion opportunities

Each one names its job. At most one rehearsed moment per scene, each in another form.

| Where | Motion | Job |
|---|---|---|
| Hero, first run | The word of a gate and the tick of the verdict come when the light is there, 160 ms | Cause: the run explains the checks |
| Stage | The camera goes along the path with the scroll: whole way, pool, gates, block of the request | Place: one picture carries the page |
| Pool | The ZEC amount leaves the pool as points and becomes type; the other facts gather in place. 1.7 s, once | Meaning: this payment is public, the rest stays in the dark |
| Change one cent | The gate shuts close to the viewer, the light piles up, the address turns over | Cause and effect, by the visitor's own press |
| 473 points | The field opens from one side; the open ring is drawn last. The number stands from the start | Attention: the one exception |
| Close | The two strokes are drawn once | The sign of the name, learned on the way |
| Controls | The minus and plus answer in 100 ms like every other button; the film and the menu close and open alike | Feedback |

Rules for all of them:

- Text stands in the document and scrolls natively. Scroll moves the camera or draws a line. It never hides, fades or moves something that has to be read.
- `transform`, `opacity`, `clip-path`, `stroke-dashoffset` and a canvas only. Answers to a press within 300 ms, the picture within 500.
- The picture can be paused, rests out of sight, and runs at the full rate only while the camera moves.
- On `/new`, `/pay` and `/r` a picture moves only when the payment does. This stays as it is.
- Durations and easings get names in `app.css` first, and the test of the tokens learns to read them.

## 7. UX opportunities

| Step of a visitor | Opportunity |
|---|---|
| First impression | One job for the hero: headline, one sentence, one gold way and one outlined way, the picture, one line to the real payments. Aim: about 55 words. On a phone the picture gets 300 px and more |
| Understanding | Follow the payment in its own order: it leaves the pool, passes six checks, lands on the address of the request. Only then invite the visitor to change a term. The walk of the three people comes after that, as the thing to do |
| Value | One sentence for what a request adds to a wallet, beside the thing it explains |
| Trust | The four real payments come before the part for developers. One number leads, one link per payment; the links to the explorers stand on `/live` and on each receipt |
| Difference | "Change one cent" gets a scene, with its control and its effect in one window at every size |
| Action | Every walk ends with a next step: from the example to one changed cent and to a real receipt, from the simulation to a real receipt. The close offers both ways in |
| In the simulation | The gold button is the next step of the tour |
| On a phone | On `/new` and `/pay` the main press comes before the picture and the side notes |

Goals that can be counted: at most 120 words in a window of 900 px, no section over 1.3 windows at 1440 or 2 at 390, each fact once where it does work, the start of the next scene visible at the fold.

## 8. Visual direction

- **Keep** the three materials, the type, the tokens, the gates, the strokes. No new style, no second accent.
- **One payment, one path, one page.** The picture stops being an opening image and becomes the place in which the first half of the page happens.
- **Order:** promise, what stays shielded, six checks, one request and one address, change one cent, the walk of three people, real payments, for developers, short answers, close.
- **Rhythm in two steps.** About 80 px inside a chapter and 160 before a new one at 1440, in place of one distance. A scene that is almost only picture next to one that is almost only type.
- **Gold stays strict.** It is this payment or the one main press. Payments of other people are ivory, also the one that was refused.
- **The strokes mean the name and a fixed request.** No control borrows their form.
- **The gates are the sign of the site, not the pool.** A sphere of points is common; a gate that shuts is ours.
- **A light picture of depth:** what the scene is about is fully lit, the rest sinks back. No glow, no blur, no gradient behind text.
- **Open, to be judged on a picture:** the public record once on an ivory ground. It fits the meaning of ivory. It needs an exception to "dark only" and another treatment of gold, which is too pale on ivory.

## 9. Risks and constraints

| Constraint or risk | What follows |
|---|---|
| `design/v3/DIRECTION.md` says "nothing moves on scroll", "canvas 2D of our own", at most 9 kB for the path, and wants the verdict and the amount in the first screen of a phone | These four lines have to be changed by decision before anybody builds a stage or moves the instrument |
| `default-src 'none'`, own origin only, trusted types without a policy | No `innerHTML`, no style element, no style attribute in a document. Styles from a script and the Web Animations API are fine |
| Second limit of the budget, 1.2 kB free | See section 5. A builder must not meet it at the end |
| Height: a stage of five windows and a much shorter page exclude each other | Stage with the hero 4 to 4.5 windows; the whole page not longer than today (estimate: about 8,500 px at 1440, 9,500 at 390) |
| Two pens draw one picture | A test holds both against each other at every stop |
| Labels on a phone | Places are worked out once for each stop, with the code that exists; the text stands under the picture |
| No weak phone has been measured, nor Safari or Firefox with the stage | One real cheap Android phone and both browsers before it goes public |
| Tests that name today's look | `test/kit/tokens.test.ts` (durations, no blur, no gradient), `test/path/*` (labels, stills), `test/landing/*` (order, one gold press), `drives/landing.ts` (phone screen, three canvases, still below). Change a test only with the rule it tests, and name it |
| Texts that stay word for word | The privacy sentence, "Tested, not audited", "Example", "Simulation", "between our own wallets" |
| Graphics context lost, or a picture that takes too long | Lower the pixel ratio, then stop the idle life, then the still version |

## 10. Order of work

1. Names for motion, layers and distances; the small repairs (ring in ivory, answer of the dials, hover only for pointers, straight bars for pause).
2. Hero with one job; the instrument as a scene of its own; the new order with its cuts. This is complete without any new motion.
3. The stage, first as still chapters, then the camera on top. If the camera does not hold on a real phone, the chapters stand.
4. The facts out of the pool and the address that turns over.
5. Next steps at the end of each walk; the order on phones; drawings below the stage.
6. Three rounds of review against the numbers of section 7, in real browsers.
