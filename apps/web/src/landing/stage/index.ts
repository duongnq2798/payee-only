/** The picture of the stage comes after the page: what stands there needs nothing of it. */
export function onStage(): () => void {
  const root = document.querySelector<HTMLElement>('.stage');
  let end: (() => void) | null = null;
  let gone = false;
  // Without its file the page stays the still one, and says nothing: no word of it is missing.
  if (root) import('./stage.ts').then(({ mount }) => void (gone || (end = mount(root))), () => root.toggleAttribute('data-still', true));
  return () => {
    gone = true;
    end?.();
  };
}
