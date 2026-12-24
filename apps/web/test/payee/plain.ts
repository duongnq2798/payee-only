/** The same with ordinary spaces: the texts of the app keep an amount and its unit on one line. */
export const plain = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value).replaceAll('\u00a0', ' ')) as T));
