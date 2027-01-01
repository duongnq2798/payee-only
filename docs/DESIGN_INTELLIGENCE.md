# Design intelligence

Status: 1 January 2027. What was read and tried for the look and the motion of the site, what came of it, and where that is in the code. It decides nothing: the look is decided in `design/v4/DIRECTION.md`, its values are in `docs/DESIGN_SYSTEM.md`, the rules of every page in `docs/WEB.md`, and what was tested in `docs/QA_REPORT.md`.

How to read the numbers. They were measured in Chrome, on one computer with an Intel UHD graphics unit and a screen of 144 Hz that did other work at the same time. Slowing the processor in the browser does not slow the graphics unit, so it does not stand for a weak phone. A "trial" is a small page built only to answer a question. Licences and dates of repositories are those that GitHub showed on 1 January 2027.

## 1. The project

**The product.** A payment request in USDT on BNB Chain, paid from shielded ZEC, with a receipt that anybody can check without a wallet (`docs/PRODUCT.md`). Readers are the payee who asks, the payer who approves, and a third person who checks.

**The identity.** What is shielded is dark, what is public is clear, and gold is this payment on both sides. Around that stands one picture, the path: pool, six gates, blocks. And one sign, the two strokes of a crossed cheque, whose angle is also the edge between dark and clear. The picture shows real states. A gate opens when its check has passed.

**What the site is built on.**

| What | Why it matters | Source |
|---|---|---|
| The path is a small 3D world with its own camera model and drawing code | The stage of the home page needed a camera and a second pen, not a 3D library | `apps/web/src/path/model.ts`, `src/landing/stage/world.ts`, `camera.ts` |
| The light of the path can run, stop and turn round half way | A picture follows what the visitor does, also back again | `apps/web/src/path/light.ts` |
| Points gather into type when a fact becomes public | A motion that carries the meaning of the product | `apps/web/src/kit/gather.ts` |
| One changed cent shuts a gate, decided by the real checks of the library | The strongest demonstration on the site | `apps/web/src/landing/cheat.ts`, `Cent.tsx` |
| Everything a visitor can do in the example also works in the simulation, without a wallet | A complete walk for somebody who only wants to see it | `/demo/new` |

**The home page** gives each strong part a scene, says each thing once, and carries one picture through its first half.

| Home page, measured | 1440 x 900 | 390 x 844 |
|---|---|---|
| Height | 11,768 px | 12,763 px |
| Of this the stage, its first four scenes | 4,870 px | 4,743 px |
| Words in the first scene, without the labels of the picture | 46 | 46 |
| Controls in the first scene, without the head | 4: two ways in, a real payment, pause | the same |
| Space inside a chapter, and before a new one | 80 and 160 px | 40 and 72 px |

That is 13 windows at 1440. The landing pages of Linear, Increase, Oxide and Tempo are 9 to 12 windows long.

## 2. Technical architecture

| Topic | How it is | Source |
|---|---|---|
| Framework | React 19, Vite 8, TypeScript, Tailwind 4 with our own tokens only | `apps/web/package.json`, `docs/WEB.md` section 5 |
| Pages | One document and one entry per page, no router in the browser, written as HTML at build time | `apps/web/src/pages.ts`, `scripts/build.ts` |
| Logic | `packages/core` (terms, addresses, checks) and `packages/session` (states of a payment). A screen shows a snapshot and holds no rule of its own | `docs/WEB.md`, `docs/SESSION.md` |
| Services | No server of ours. Each page may ask only the services named for it. `/` asks nobody | `src/services.ts`, `scripts/policy.ts` |
| Static parts of `/` | What nobody can change is HTML only and in no script (`Kept`). Motion there is CSS or a small script on the document | `src/shared/Kept.tsx`, `src/landing/LandingScreen.tsx` |
| Grounds | Two sets of values under one set of names, chosen by `data-ground` | `src/styles/app.css` |
| Motion | CSS, the Web Animations API, the canvas of the path, a canvas of `gather.ts`, and WebGL for the stage. No motion library | `docs/DESIGN_SYSTEM.md` section 6 |
| Fonts | Host Grotesk and JetBrains Mono, subsets from the own origin | `src/styles/fonts.css` |
| Delivery | Static files with fixed headers; the public address is compared with the build | `scripts/vercel.ts`, `scripts/check-live.ts` |
| Checks | Type check, unit tests, and the 17 rules of the built site in CI. The drives in a real browser are started by hand | `.github/workflows/`, `scripts/check-dist.ts`, `apps/web/drives/` |

**The budget is two limits for scripts and one for styles** (`scripts/check-dist.ts`; kB, gzip):

| `/` | Measured | Limit | Free |
|---|---|---|---|
| Scripts of the first load | 92.5 | 120 | 27.5 |
| All scripts the page can load, also later | 227.7 | 233 | 5.3 |
| Styles | 31.4 | 33 | 1.6 |

So loading a part later does not make room: new script needs something else to go. The styles of `/` alone are a sheet of their own, and every other page loads 21.9 to 22.8 kB of 24.

**Cost of the living picture.** While somebody scrolls through the stage it runs at 143 pictures a second at 1440 and 144 at 390, and with the processor slowed four times at 112 and at 116 to 125. At rest it is drawn at most every 30 ms, and out of sight not at all.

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

Tools for explainer videos, cinematic styles, reels and moving images were searched by name too. What turned up makes video files or sells a service. Nothing there helps a web page.

**Sites that were opened** at 1440, most also at 390. What they teach: one object owns the first window (Oxide, AirPods, Increase). At most one or two pinned scenes on a page (Tempo). The ground or the scale changes a few times (Mullvad, Mercury). One control stands directly under the picture it changes (a well-known article on the mechanical watch). First windows with few words: Tempo 26, Increase 33, Family 45, Mercury 53.

**What is common in this field** and would make us look like everybody: gold or amber on near-black by itself, a sphere of points, a stream between two ends, padlocks and coins, pills with the block height, a grey second half of a headline, a giant name in the foot, and a pinned list of steps beside a card. What nobody else has: six gates that answer to real checks, the block that moves when a term changes, and the two strokes. Those carry the scenes of our page.

## 4. What came of it

### 4.1 Used, from the browser and our own code

Nothing from outside was installed.

| What | Use | Where |
|---|---|---|
| The world and the drawing of the path | One world for the stage, the still pictures and the app | `src/path/`, `src/landing/stage/world.ts` |
| WebGL, written by hand | The stage of `/`: the grounds, the points and the blocks, one small program for each | `src/landing/stage/pen.ts` |
| `position: sticky` | The stage, and the head over its grounds. No script takes over the scrolling | `src/styles/stage.css`, `parts.css` |
| IntersectionObserver | Starts a drawing once, stops what is out of sight. The text stands complete without it | `src/landing/once.ts`, `src/path/picture.ts` |
| `clip-path` | The slanted edge between the grounds, and the head that is cut with it | `src/landing/stage/edge.ts`, `src/styles/landing.css` |
| View transitions between documents | A short fade between two dark pages | `scripts/document.ts`, `src/styles/app.css` |

### 4.2 Adapted

| Technique | From | Our form |
|---|---|---|
| A changing text keeps its place | Torph | The address of a request turns over, character by character, in half a second (`src/landing/Turning.tsx`, 37 lines) |
| A mark drawn at the right moment | Rough Notation | The two strokes: across a request when its terms are fixed, and beside the edge at the close |
| A line with a direction | LineHoverStyles | Links of one line in head, foot and evidence, only where a pointer hovers |
| One state for every position | HyperFrames | The camera, the gold and the edge are pure functions of the scroll position, so they also run backwards |
| Keep one thing recognisable | Cinetic | The gold of one payment goes from the pool through the gates to the address |
| A view from outside, then close | Dimensional Drawing | The camera of the stage |
| Countable rules | Hallmark | Limits for words in a window and for the height of the page, two distances in place of one |
| Cause before word | emilkowalski/skills | No gate has its writing before the gold has reached it, and a test holds that |

### 4.3 Studied

FlowToken, Taste, UI UX Pro Max, GSAP skills, Web Design Studio, awesome-design-md, and the sites of section 3. Their use was a checklist or a comparison. None of their looks is copied.

### 4.4 Left out on purpose

| Tool | Why |
|---|---|
| GSAP with ScrollTrigger | 46.4 kB, where 5.3 are free. It is free of charge under a licence of its own that is not an open-source one. What it would do here is `position: sticky` and one number |
| Motion, React Spring | No use on a screen that CSS, the Web Animations API and our light do not cover |
| Three.js, React Three Fiber | The world exists and is orthographic; three small programs draw it |
| Lenis and every other smooth scroll | It takes over the scrolling of the page. The picture follows softly, the page does not |
| CSS scroll timelines (`animation-timeline`) | What depends on the scroll is drawn by the stage, and nothing below it does. The [support](https://api.webstatus.dev/v1/features/scroll-driven-animations) is young: Chrome 115, Safari 26, Firefox 159 |
| FlowToken, Torph, Rough Notation, React Text Transition as packages | Far larger than the few lines they would save; Torph and Rough Notation also write a style element, which our policy refuses |
| TypewriterJS | Writes `innerHTML` and a style element, and makes people wait for a text that is known |
| Blur, scrambled and split letters | The tests forbid blur. And here points mean "hidden": a headline has to be readable in the first frame |
| Scrubbed video, loaders, custom cursors, sound | Weight or waiting without a gain for somebody who pays |

## 5. Choices of technology, and the reasons

1. **No new dependency.** React, CSS and our own drawing code are the whole stack.
2. **A hand-written WebGL pen for the home page only.** A trial with a free camera over our own world ran at 135 to 144 pictures a second at 1440, with 0.8 ms of script for each. The same trial on canvas 2D ran at 35, and at 18 with a pixel ratio of 2. It runs under our policy, with trusted types. The stage is a file of 12 kB that comes after the first picture.
3. **Canvas 2D for the path** in the app, where a picture is small and mostly at rest.
4. **The still version is a full version.** One fallback for reduced motion, no script, a low or very narrow window, paper, and a computer without a graphics unit, where the WebGL trial reached only 23 pictures a second. The browser can tell: it gives no context when asked with `failIfMajorPerformanceCaveat`.
5. **Both versions come from one world.** The still pictures are written from the same blocks, camera and colours, and a test says when one of them is out of date.

## 6. Motion and its jobs

Each motion names its job. The durations are in `docs/DESIGN_SYSTEM.md` section 6.

| Where | Motion | Job |
|---|---|---|
| Stage | The camera goes along the path with the scroll: the pool, the crossing, the gates, the address | Place: one picture carries the first half of the page |
| Crossing | The edge between dark and clear goes through the window, and the amount stands across it | Meaning: this payment becomes public, the rest stays in the dark |
| Six checks | A gate gets its gold top and its writing when the gold has passed it | Cause: the picture explains the checks |
| One cent more | The gate shuts, the gold stops before it, the address turns over | Cause and effect, by the visitor's own press |
| 473 points | The field is counted from one side; the one that was refused is open | Attention: the one exception |
| Close | The two strokes are drawn once | The sign of the name, learned on the way |
| The app | A public fact gathers out of points when it becomes public; a picture moves only when the payment does | Feedback |

Rules for all of them:

- Text stands in the document and scrolls natively. Scroll moves the camera and the edge. It never hides, fades or moves something that has to be read.
- `transform`, `opacity`, `clip-path`, `stroke-dashoffset` and a canvas only.
- The picture that moves by itself can be paused, and rests out of sight.
- Durations and easings have names in `app.css`, and a test reads them.

## 7. What a visitor gets at each step

| Step | How the site answers |
|---|---|
| First impression | One headline, one sentence, one gold way and one outlined way, a line to a real payment, and the picture |
| Understanding | The payment in its own order: it leaves the pool, becomes public, passes six checks, lands on the address of the request |
| Trust | The four real payments come directly after the checks, each with its receipt and its two transactions |
| Difference | "One cent more" has a scene, with its control and its effect in one window |
| Doing it | The walk of three people, on the page itself, and then the same in the simulation |
| Building with it | The contract that waits for a payment, and the payment button for shops |
| Action | The close offers both ways in |

Words in one window of 900 px, by our own count: at most 152 at 1440 and 129 at 390 in the stage and the payments, up to 194 and 139 where "One cent more" and the walk meet, and 186 and 124 where the part for developers meets the answers.

## 8. Visual direction

- **Three materials:** points and black for what is shielded, gold for this payment, black type on ivory for what everyone can read.
- **One payment, one path, one page.** The picture is the place in which the first half of the page happens.
- **Rhythm in two steps,** and wide scenes next to dense ones.
- **Gold is strict.** It is this payment or the one main press. Payments of other people are in the colour of the text, also the one that was refused.
- **The strokes mean the name and a fixed request.** No control borrows their form.
- **The gates are the sign of the site, not the pool.** A sphere of points is common; a gate that shuts is ours.
- **Depth without tricks:** solid blocks with three sides. No glow, no blur, no gradient behind text.
- **In the clear gold is an area** with a dark edge, because it is too pale on ivory for a line or a text.

## 9. Constraints for whoever goes on

| Constraint or risk | What follows |
|---|---|
| `default-src 'none'`, own origin only, trusted types without a policy | No `innerHTML` with a text, no style element but the one named by its hash, no style attribute in a document. Styles from a script and the Web Animations API are fine |
| 5.3 kB of script and 1.6 kB of styles are free on `/` | Something has to go before something large comes |
| 32 px of height are free at 1440, 37 at 390 | A new section needs room from another one |
| Two pens draw one world | After a change of world, camera or colours the still pictures are written again (`scripts/stills.ts`) |
| No phone has been measured, nor Safari or Firefox with the stage | One real cheap Android phone and both browsers are the next thing to try |
| Tests that name the look | `test/kit/tokens.test.ts`, `test/path/`, `test/landing/`, `drives/stage.ts`, `drives/landing.ts`. Change a test only with the rule it tests, and name it |
| Texts that stay word for word | The privacy sentence, "Tested, not audited", "Example", "Simulation", "between our own wallets" |
| Graphics context lost, or a picture that takes too long | The idle life stops, or the still version takes over |
