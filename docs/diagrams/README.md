# Diagrams

The pictures of the [readme](../../README.md) and of [ARCHITECTURE.md](../ARCHITECTURE.md), as SVG.

| File | Shows |
|---|---|
| `hero.svg` | A payment on its way, as the app draws it |
| `system-architecture.svg` | The parts, whose they are, and what passes between them |
| `user-flow.svg` | What payee, payer and anyone else do |
| `sequence-diagram.svg` | One payment in order |
| `data-flow.svg` | What is computed, handed over and public |
| `receipt-checks.svg` | Who is asked for a receipt, six checks, the verdicts |
| `component-architecture.svg` | Which module imports which |
| `deployment-architecture.svg` | From source to what runs |
| `testnet-run.svg` | Every case and every bill of the [run on testnet](../../evidence/testnet/README.md), drawn from its record |

Do not edit an SVG by hand. Each has a file of the same name in `src/`, where every box and line stands with its position:

```sh
cd docs/diagrams
npm ci
npm run build
npm run look -- <folder>
```

`build` writes the SVG files and fails on a fault. `look` photographs them in Chrome and needs `pnpm install` in the root.

The build finds words that leave their box, boxes that overlap, lines that run through a box or a text, and lines that cross or end nowhere. It cannot see whether a picture is true or easy to read, so look at it after each change.

**Why a program and not Mermaid or a drawing tool?** GitHub draws Mermaid with its own fonts and places the parts itself. Here the pictures use the colours and letters of the app and look the same everywhere: the letters are written as outlines, so no font has to be loaded.

The hero takes its scene from `apps/web/src/path/stills`, and `fonts/` holds the two typefaces of the app, Host Grotesk and JetBrains Mono, both under the SIL Open Font License.
