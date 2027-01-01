# Design system

Status: 1 January 2027. What the styles hold and what they are for. The values live in `apps/web/src/styles/app.css`; `apps/web/test/kit/tokens.test.ts` holds this file's numbers against them. What the home page shows is decided in `design/v4/DIRECTION.md`, what every page says and does in `docs/WEB.md`. How it was tested: `docs/QA_REPORT.md`. Every part is shown on both grounds at `/_kit` (dev server).

## 1. Identity

What is shielded is dark. What is public is clear. Gold is this payment, on both sides: light and points in the dark, a solid area in the clear. Nothing else is gold but the one main press. Two strokes are the name: they stand in the logo and across a request whose terms are fixed, and no sign borrows them. One angle holds the strokes, the edge between the grounds and the ends of the gold bars: 0.4, run over rise. Ivory type on near-black, black type on ivory, Host Grotesk for people, JetBrains Mono for machines and for text that came with a link.

## 2. Grounds and colours

A page is dark unless it says otherwise. Three say so on `<html>`: `/r`, `/demo/r` and `/live`, which show what everybody can read (`ground` in `apps/web/src/pages.ts`). `data-ground="clear"` on an element gives it, and everything in it, the clear values; `data-ground="dark"` inside gives the dark ones back. The element paints its ground, sets the colour of its text and tells the browser its colour scheme. A part never asks which ground it is on: it uses the names, as a variable (`var(--color-sheet)`) or as a class (`bg-sheet`, `text-ink-2`).

| Ground | Pages |
|---|---|
| Both | `/`: dark at the top, clear from the crossing on, dark again at the close (section 7) |
| Dark | `/new`, `/requests`, `/pay`, `/shops`, `/terms`, the 404 page, `/demo/new`, `/demo/requests`, `/demo/pay`, `/demo/shop` |
| Clear | `/r`, `/demo/r`, `/live` |

| `--color-…` | Dark | Clear | For |
|---|---|---|---|
| `ground` | `#0b0b09` | `#f4f2ea` | The page |
| `ground-2` | `#12120f` | `#ebe8dd` | A second plane of the page |
| `sheet` | `#181815` | `#fbfaf5` | A sheet, a block of code |
| `field` | `#22221d` | `#ffffff` | What can be typed in, the chosen tab |
| `ink` | `#f4f2ea` | `#0b0b09` | Text, marks, focus |
| `ink-2` | `#aaa79c` | `#5b584d` | Second text |
| `line`, `line-sheet` | `#2b2b25`, `#34342d` | `#d3cfc0`, `#d9d5c7` | Hairlines on the ground and on a sheet: decoration |
| `gold` | `#efdb8a` | `#efdb8a` | This payment, the main press |
| `on-gold` | `#0b0b09` | `#0b0b09` | Type on gold |
| `gold-deep` | `#54491f` | `#c9a83f` | Gold that rests; the shaded side of a gold block |
| `block-top`, `-front`, `-side` | `#57574b`, `#38382f`, `#282822` | `#fdfcf8`, `#dcd9cc`, `#c8c5b7` | The blocks of BNB Chain in a picture |
| `dark`, `clear` | `#0b0b09`, `#f4f2ea` | the same | The two grounds by name. They never change: for a picture with both, and for the code that a camera reads |

Made of these, and declared with the grounds and not in the theme, because a variable is worked out where it is declared:

| Name | Dark | Clear | For |
|---|---|---|---|
| `--edge` | 63% of `ink-2` on `ground` | 75% | The border of a control, the resting line of a link |
| `--tag` | `field` | 9% of `ink` on `ground` | A short word on a plane of its own |
| `--held`, `--held-sheet` | `sheet`, `ground` | `ground-2` | The place of a value that is being read, on the page and on a sheet. On a plane of `ground-2` it is `line`: the tiles of `/live`, the band of a receipt |
| `--gold-edge` | none | `ink` | The hairline around a gold area |
| `--gold-inset` | none | 0.86 | The size of a gold disc on its dark one |
| `--gold-hover` | 45% `ink` in gold | 12% `ink` in gold | The gold button under a pointer |
| `--gold-rest` | `gold-deep` | `ink` | The line between two steps that are done |
| `--shadow-light` | A light hairline on the upper edge | A hairline around | A plane |
| `--shadow-press` | the same light | none | A control, which has its own border |
| `--shadow-scan` | none | A hairline around | The ivory tile of a code |
| `--shadow-float` | Hairline, light, the dark under it | Hairline, a soft shade | A menu, a slip, the film |

Contrast, rounded down, on the planes `ground`, `ground-2`, `sheet`, `field`:

| | Dark | Clear | At least |
|---|---|---|---|
| `ink` | 17.5, 16.7, 15.8, 14.2 | 17.5, 16.0, 18.8, 19.6 | 7 |
| `ink-2` | 8.1, 7.7, 7.3, 6.6 | 6.3, 5.8, 6.8, 7.1 | 4.5 |
| `--edge` | 3.8, 3.6, 3.4, 3.0 | 3.5, 3.2, 3.8, 4.0 | 3 |
| `gold` | 14.2, 13.5, 12.8, 11.5 | 1.2, 1.1, 1.3, 1.3 | 3, in the clear by its dark edge |

Type on gold has 14.2, under a pointer 15.6 in the dark and 11.0 in the clear. In the clear gold is never text, a line or a mark alone.

The head of the page is dark and lies over everything. Where a clear ground passes under it, it is clear: `HeadOver` is the same head once more, sticky in the same place, in a layer that is cut with its ground (`.head-over`). So the edge of a ground is the edge in the head, also a slanted one, and nothing measures or listens to the scroll. It needs an ancestor with `position: relative` and the ground it shows; a ground with a slanted edge puts it into a box with the same `clip-path` (`src/landing/Close.tsx`, and the scenes of the stage that stand still). Only while the stage moves, its script cuts the one that says on which `side` of the edge it is. It is hidden from a screen reader, takes no focus and lets every press through to the head itself. While the focus is in the head or its menu is open, only the head itself is seen.

Gold is never text in the clear. It is an area (`.gold-area`): from the left edge of the window, with a dark line over and under it, its end cut at the angle of the strokes, dark type on it.

## 3. Type

Sizes grow in a straight line between a window of 390 and one of 1440, in rem, so that the reader's own text size counts. Size and line height in pixels:

| Step | 390 | 1440 | Weight, tracking | For |
|---|---|---|---|---|
| `headline` | 40/42 | 76/78 | 500, -0.045em | The one sentence of a page |
| `section` | 32/36 | 52/56 | 500, -0.04em | A section, a verdict |
| `amount` | 40/44 | 64/68 | 500, -0.04em | The amount of a request. It becomes smaller where its length asks for it |
| `lead` | 18/27 | 20/30 | 400 | The sentence under a headline |
| `title` | 18/24 | 20/28 | 500 | A part, a question |
| `body` | 16/24 | 16/24 | 400 | Text |
| `small` | 14/20 | 14/20 | 400 | Second text, links in head and foot |
| `mark` | 13/18 | 13/18 | 400 | The smallest size there is |

On `/` large type has sizes of its own. Each belongs to one scene and grows with the width of the window or of its scene; the values here are measured.

| On `/` | 390 | 1440 |
|---|---|---|
| Amount in the crossing | 144 | 428 |
| Number of payments | 128 | 352 |
| Amount that is changed by one cent | 93 | 300 |
| "472 of 473" | 74 | 265 |
| Amount that is asked, in the first scene | 75 | 210 |
| `true` and `false` | 129 | 208 |
| Headline of the page | 49 | 125 |
| "Six checks" | 49 | 101 |
| Headline of the close | 45 | 95 |
| "Everyone can see" | 35 | 90 |
| Seconds of a payment | 56 | 84 |
| Short answers | 40 | 59 |

Three weights: 400, 500, and 600 for the word of a notice. Figures that are compared are tabular. A line of text is at most 32rem wide, about 68 characters.

## 4. Space

One grid: the page is 1280 wide, with margins of 80 at 1440 and 16 at 390 (`px-frame`). Steps: 4, 8, 12, 16, 24, 32, 48, 64, 96. 44 is the height of a target. What leans leans by one angle, `--slant`, 0.4 to the side for each 1 up: the strokes, the edge between the grounds, the end of a gold bar.

On the clear half of the landing page a column begins at one of four places: the margin, a third, the half, two thirds (80, 523, 744 and 965 at 1440), with 48 between two columns (`--third` in `src/styles/landing.css`).

Two distances make the rhythm of a long page. The clear half of the landing page uses these and no third: `.scene` puts the second over a chapter. The four scenes before it are as high as the window asks, and their distances are parts of it (`src/styles/stage.css`):

| Name | 390 | 1440 | For |
|---|---|---|---|
| `--spacing-inside` | 40 | 80 | Between two parts of one chapter |
| `--spacing-before` | 72 | 160 | Before a new chapter |

Radius: 8 for a field and a button, 12 for a plane inside a sheet, 20 for a sheet and for the plane it lies on.

## 5. Parts and their states

The list of the kit and what each part is for: `docs/WEB.md` section 9. How they look and answer:

| Part | At rest | Hover, where a pointer hovers | Press | Other states |
|---|---|---|---|---|
| Button `gold` | Gold, dark type; in the clear a dark hairline | `--gold-hover` | 0.98 of its size | Busy: a turning mark and its word, same width. Off: no plane, `ink-2`, and the reason under it |
| Button `ink`, `outline` | Plane of a field, or none; border `--edge` | Border `ink-2`, 9% `ink` | the same | the same |
| Button `text`, link | A line in `--edge` under the words | The line in the colour of the text | | |
| Link with a line for itself: head, foot, evidence | Head and foot without a line, evidence with the resting one | The line is drawn from the left, and leaves to the right | | The page one is on: its line stands |
| Dial: minus and plus | Plane of a field, border `--edge` | 9% `ink` | The sign at 0.86 | Changed: border in `ink` |
| Field | Plane of a field, border `--edge` | Border `ink-2` | | Typing: a ring. Wrong: border of 2 in `ink`, its mark and a sentence. Fixed: the plane goes, the text stays |
| Tabs | The chosen one is a plane that is pressed | Text in `ink` | | The arrows move the focus, Enter and Space choose |
| A gate of a picture, in the clear | | | | Waits: a body in the colours of the blocks. Passed: dark with a gold top. Refused: shut |
| Amount of a request | | | | Asked: hollow, its outline alone. Paid: solid. A very long one is always solid |
| Gold area | Gold with a dark line | | | For a request that nobody has paid: the line alone, as its amount is hollow (the bar of the walk) |
| Verdict of a receipt | | | | Its headline and its reason have their room from the first moment, whatever the services answer |
| Mark | `ink`; a tick of this payment is a gold disc, in the clear on a dark one | | | Waiting, now (turns), partway, done, refused, unknown: six shapes, so no colour carries a state |
| Code for a camera | Dark on ivory, on both grounds | | | |
| Selection | `ink` with type in the colour of the ground | | | |

Focus: a ring of 2 in `ink`, 2 away, with a ring of the ground inside it, so one of the two is seen on every colour. Targets are at least 44 high and wide. In forced colours planes get outlines; on paper everything is black on white.

## 6. Motion

| Name | Value | For |
|---|---|---|
| `--time-press` | 100 ms | The answer to a press |
| `--time-out` | 80 ms | What goes |
| `--time-in` | 160 ms | What comes |
| `--time-draw` | 240 ms | A line that is drawn: a stroke, a hover, a fact that is public |
| `--time-gather` | 480 ms | Points that gather into type, or come up with their picture; the gold of a track |
| `--time-scene` | 900 ms | The one moment of a scene, once per visit |
| `--ease-move` | `cubic-bezier(0.2, 0.7, 0.2, 1)` | Everything that moves |

What moves on `/`:

| Where | Motion | When |
|---|---|---|
| The stage | The camera, the gold and the edge between the grounds are functions of the scroll position, which the picture follows with 60 ms of softness | While somebody scrolls |
| The stage at rest | The points in the pool drift, drawn at most every 30 ms. They stand when a device needs longer than 17 ms for a picture, when the scene is paused, out of sight or under the film | The first scene only |
| One cent more | The address turns over from left to right, each character in 240 ms and 6 ms after the one before: half a second in all. Everything after the 0x turns | After each change |
| The field of 473 points | Counted from one side, `--time-scene` | Once, when it is seen |
| The two strokes of the close | Drawn, `--time-gather`; then the words between them | Once, when they are seen |
| The walk | The gold bar goes on by a third, `--time-draw` | With the chosen person |

The stage moves in a window of at least 320 by 560 that is 960 wide or upright, without the wish for less motion and with a graphics unit. The three sizes are in rem, so larger letters count as a smaller window. Everybody else has the same scenes with still pictures (`apps/web/public/stills`).

A delay is a sum of these names. Three times stand outside: the turning mark of a wait (1.2 s), the opening of the film (360 ms) and the ten seconds after which a page without its script says so. Only `transform`, `opacity`, `clip-path`, `stroke-dashoffset` and a canvas move. What depends on the scroll is a function of its position and runs backwards too. With reduced motion every end state stands at once.

Layers: `--layer-under` (-1), `--layer-over` (1), `--layer-head` (2), `--layer-skip` (3).

## 7. The home page

Sections in their order, with the ground each stands on:

| | Section | Ground |
|---|---|---|
| 1 | The promise, with an amount that is asked and two ways in | Dark, with a clear part behind the edge |
| 2 | What stays shielded | Dark |
| 3 | The crossing: everyone can see | The edge goes through the window, from dark to clear |
| 4 | Six checks, one address | Clear |
| 5 | Payments on mainnet, and the contract | Clear |
| 6 | One cent more is another address | Clear |
| 7 | One request, three people | Clear |
| 8 | 472 of 473 payments on the route | Clear |
| 9 | For developers, with the payment button for shops | Clear |
| 10 | Costs, limits, and who runs this | Clear |
| 11 | The close: two strokes, "payee only" between them | The edge comes back and brings the dark |

Sections 1 to 4 are one picture, the stage: 4,870 px at 1440 and 4,743 at 390. No two sections in a row are composed alike.

| Limit | Value | Today | Held by |
|---|---|---|---|
| Height at 1440 | 11,800 px | 11,768 | `drives/landing.ts weight` |
| Height at 390 | 12,800 px | 12,763 | the same |
| Scripts, first and all | 120 and 233 kB | 92.5 and 227.7 | `scripts/check-dist.ts` |
| Styles of `/` | 33 kB | 31.4 | the same |
| Styles of every other page | 24 kB | 21.9 to 22.8 | the same |

Kilobytes after gzip. The styles of `/` alone are `src/styles/home.css`; no other page loads them.

## 8. Never

- A fade from one colour to another, a blur, glass or a glow. The edge between the grounds is a cut, also from page to page. Only between two dark pages the browser fades, in `--time-in`; a clear page and `/` take no part in that.
- Gold for a refusal, for somebody else's payment or for decoration; two gold buttons in one window.
- Points for something that can be read.
- The two strokes as a sign for anything else. Pause has straight bars.
- A solid large amount that nobody has paid yet, outside a field that is being filled in. It is hollow until the USDT is there.
- Scroll that hides, moves or fades a text that has to be read, or that is taken over by a script.
- A style attribute in a document, a colour, a time or a layer without a name, type under 13 px.
- A hover rule outside `@media (hover: hover)`.
