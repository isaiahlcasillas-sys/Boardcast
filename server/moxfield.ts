import type { DeckBoard, MoxfieldCard, MoxfieldDeck, MoxfieldError } from '../shared/moxfield.ts';

/**
 * Moxfield has no open API. It approves an app by issuing a User-Agent, which works as a password:
 * it stays on this server and is only ever sent to Moxfield.
 */
export interface MoxfieldAccess { userAgent: string; fetcher?: typeof fetch; /** Between requests to Moxfield. */ spacingMs?: number }

const API = 'https://api2.moxfield.com/v3/decks/all/';
const TIMEOUT_MS = 15_000;
const MAX_WAITING = 5;
const BOARDS: Record<string, DeckBoard> = { commanders: 'commander', partners: 'commander', mainboard: 'main' };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const quantity = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 250 ? v as number : 0);

/** Keeps only names, quantities, printings and boards. Null if anything is unclear, rather than a deck with cards missing. */
export function readDeck(json: unknown): MoxfieldDeck | null {
  const deck = obj(json);
  const boards = obj(deck?.boards);
  if (!deck || !boards) return null;
  const cards: MoxfieldCard[] = [];
  for (const [key, value] of Object.entries(boards)) {
    // Unknown boards stay out of the library, but are still listed for review.
    const board = Object.hasOwn(BOARDS, key) ? BOARDS[key] : 'excluded';
    const entries = obj(obj(value)?.cards);
    if (!entries) { if (board === 'excluded') continue; return null; }
    for (const e of Object.values(entries).map(obj)) {
      const card = obj(e?.card);
      const name = str(card?.name).trim();
      const qty = quantity(e?.quantity);
      if (!e || !card || !name || !qty) { if (board === 'excluded') continue; return null; }
      const add = (n: number, printing: Json) => cards.push({ qty: n, name, set: str(printing.set).toLowerCase(), number: str(printing.cn), board, from: board === 'excluded' ? key : '' });
      // One entry covers every copy of a card. If the copies are different printings, they are listed here.
      const copies = (Array.isArray(e.printingData) ? e.printingData : []).map((p) => ({ n: quantity(obj(p)?.quantity), printing: obj(obj(p)?.card) ?? obj(p) ?? {} }));
      const listed = copies.reduce((n, c) => n + c.n, 0);
      if (!copies.length || listed > qty || copies.some((c) => !c.n || !str(c.printing.set) || !str(c.printing.cn))) add(qty, card);
      else {
        copies.forEach((c) => add(c.n, c.printing));
        if (listed < qty) add(qty - listed, card);
      }
    }
  }
  if (!cards.some((c) => c.board !== 'excluded')) return null;
  return { name: str(deck.name).trim().slice(0, 200), cards };
}

/** Loads decks one at a time. Nothing about them is stored or logged. */
export function moxfieldClient({ userAgent, fetcher = fetch, spacingMs = 1000 }: MoxfieldAccess) {
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const get = async (id: string): Promise<MoxfieldDeck | MoxfieldError> => {
    try {
      const res = await fetcher(API + encodeURIComponent(id), {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        redirect: 'error', // never carry the credential to another host
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) return 'not_found';
      if (res.status === 401 || res.status === 403) return 'refused';
      if (res.status === 429) return 'busy';
      if (!res.ok) return 'unreachable';
      const text = await res.text();
      try { return readDeck(JSON.parse(text)) ?? 'unreadable'; } catch { return 'unreadable'; }
    } catch { return 'unreachable'; }
  };
  return async (id: string): Promise<MoxfieldDeck | MoxfieldError> => {
    if (!userAgent) return 'no_access';
    if (waiting >= MAX_WAITING) return 'busy';
    waiting++;
    const turn = last.then(() => get(id));
    last = turn.then(() => new Promise((r) => setTimeout(r, spacingMs)));
    try { return await turn; } finally { waiting--; }
  };
}
