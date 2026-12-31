// The parts of every page. What each is for: docs/WEB.md section 9. How each looks: /_kit on the dev server.
export { Address } from './address.tsx';
export { Amount } from './amount.tsx';
export { Band, NothingPublic, type PublicFact } from './band.tsx';
export { Button, type ButtonKind } from './button.tsx';
export { Checks, type Check, type CheckSource } from './checks.tsx';
// `Code` is taken from code.tsx itself: /pay loads it later, which it could not if it stood here.
export { Copy } from './copy.tsx';
export { Facts, type Fact } from './facts.tsx';
export { Field } from './field.tsx';
export { Folded } from './folded.tsx';
export { Beside, Frame, type WayItem } from './frame.tsx';
export { Holding } from './holding.tsx';
export { InPlace } from './in-place.tsx';
export { Link } from './link.tsx';
export { Machine } from './machine.tsx';
export { Mark, type MarkState } from './mark.tsx';
export { Notice } from './notice.tsx';
export { Action, Body, Face, Fields, Plain, Row, Sheet, Terms } from './sheet.tsx';
export { Steps, type Step } from './steps.tsx';
export { Strokes, type Crossed } from './strokes.tsx';
export { TabPanel, Tabs, type Tab } from './tabs.tsx';
export { Tick } from './tick.tsx';
export { Token, type TokenName } from './token.tsx';
