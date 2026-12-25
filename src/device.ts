import { isBoardLink, joinSecret } from '../shared/join.ts';
import { newToken } from './game/random.ts';

/** Each device is asked once whether it is the hand or the board, and remembers the answer. */
export type Role = 'hand' | 'board';
const ROLE = 'boardcast-role';
/** The last board link, so that the plain address leads back to the board. */
const LINK = 'boardcast-board-link';
const JOIN = 'boardcast-join';
const read = (key: string, from = () => localStorage) => { try { return from().getItem(key) ?? ''; } catch { return ''; } };
const write = (key: string, value: string, to = () => localStorage) => { try { to().setItem(key, value); } catch { /* lasts until reload */ } };

/** What to show here, or '' to ask. */
export function savedRole(): Role | '' {
  if (new URLSearchParams(location.search).has('choose')) return '';
  const role = read(ROLE);
  // Scanning a board's code makes this the hand.
  if (joinSecret(location.hash)) { write(ROLE, 'hand'); return 'hand'; }
  if (location.pathname.replace(/\/$/, '') === '/board') {
    // A phone that opens its own board link for a look is still the hand.
    if (role !== 'hand') write(ROLE, 'board');
    if (isBoardLink(location.hash)) { if (role !== 'hand') write(LINK, location.hash); }
    else if (isBoardLink(read(LINK))) history.replaceState(null, '', `/board${read(LINK)}`);
    return 'board';
  }
  if (role === 'board') history.replaceState(null, '', `/board${isBoardLink(read(LINK)) ? read(LINK) : ''}`);
  return role === 'hand' || role === 'board' ? role : '';
}
export function setRole(role: Role) {
  write(ROLE, role);
  history.replaceState(null, '', role === 'board' ? '/board' : '/');
}
export const isHand = () => read(ROLE) === 'hand';
/** Back to showing a code. A new one, so that an earlier phone can't answer it. */
export function forgetBoard() {
  try { localStorage.removeItem(LINK); sessionStorage.removeItem(JOIN); } catch { /* nothing was saved */ }
}
export function switchTo(role: Role) { write(ROLE, role); location.assign(role === 'board' ? '/board' : '/'); }

/** Kept for this tab, so a reload shows the same code. */
export function boardSecret(): string {
  const old = read(JOIN, () => sessionStorage);
  if (joinSecret(`#join.${old}`)) return old;
  const made = newToken();
  write(JOIN, made, () => sessionStorage);
  return made;
}

/** iPadOS Safari calls itself a Mac, but no Mac has a touch screen. */
export const isTablet = () => /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** The "#…" part of a pasted board link, or ''. */
export function linkHash(text: string): string {
  const at = text.indexOf('#');
  const hash = at < 0 ? '' : text.slice(at).trim();
  return isBoardLink(hash) ? hash : '';
}
