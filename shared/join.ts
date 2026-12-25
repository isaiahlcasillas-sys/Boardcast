/**
 * Board-first pairing. The board makes up a one-time secret and shows it as a QR code. The phone
 * that scans it leaves its board link with the server under that secret, and the board collects it.
 * The code itself grants nothing: whoever scans it can only offer that screen a board to show.
 */
const LINK = /^#[\w-]{22}\.[\w-]{43}(\.[\w-]{43})?$/;
export const isBoardLink = (v: unknown): v is string => typeof v === 'string' && LINK.test(v);
export const joinSecret = (hash: string) => /^#join\.([\w-]{43})$/.exec(hash)?.[1] ?? '';
