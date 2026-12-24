/** Puts a text on the clipboard. False when the browser refuses or has none: the screen then shows the text to select. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
