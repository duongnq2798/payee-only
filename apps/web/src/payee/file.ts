/** "payee-only-requests-2027-01-03.csv", and a simulated list says what it is. */
export const fileName = (now: number, simulated: boolean): string => `payee-only-${simulated ? 'simulated-' : ''}requests-${new Date(now).toISOString().slice(0, 10)}.csv`;

/** Hands the list to the browser as a file. The mark in front tells a spreadsheet that the text is UTF-8. */
export function save(csv: string, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  // The browser reads the text after the press.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
