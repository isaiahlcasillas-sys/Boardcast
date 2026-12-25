import { parseLink } from './board/poll.ts';

/**
 * Tablets open as the board and everything else as the controller, whichever is started first.
 * The last board link is remembered on a tablet, so the plain address leads back to the board.
 */
const LINK = 'boardcast-board-link';
const ROLE = 'boardcast-controller-here';
const read = (key: string) => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const write = (key: string, value: string) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* lasts until reload */ } };

export function isTablet(): boolean {
  // iPadOS Safari calls itself a Mac, but no Mac has a touch screen.
  if (/iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return true;
  return navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) >= 700 && matchMedia('(pointer: coarse)').matches;
}

/** What to show here. Never starts the controller on a tablet unless someone asked for it. */
export function chooseView(): 'board' | 'phone' {
  const asked = new URLSearchParams(location.search).has('controller');
  if (asked) { write(ROLE, '1'); history.replaceState(null, '', '/'); }
  const atBoard = location.pathname.replace(/\/$/, '') === '/board';
  if (!isTablet()) return atBoard ? 'board' : 'phone';
  if (!atBoard && read(ROLE)) return 'phone';
  if (parseLink(location.hash)) { if (!read(ROLE)) write(LINK, location.hash); }
  else history.replaceState(null, '', `/board${parseLink(read(LINK)) ? read(LINK) : ''}`);
  return 'board';
}

export const useAsController = () => location.assign('/?controller');
export function useAsBoard() { write(ROLE, ''); location.assign('/board'); }

/** The "#…" part of a pasted board link, or ''. */
export function linkHash(text: string): string {
  const at = text.indexOf('#');
  const hash = at < 0 ? '' : text.slice(at).trim();
  return parseLink(hash) ? hash : '';
}
