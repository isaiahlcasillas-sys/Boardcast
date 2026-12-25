import { MOXFIELD_ERRORS, type MoxfieldDeck, type MoxfieldError } from '../../shared/moxfield.ts';
import { parseCardText, type ParsedLine } from './parse.ts';

export type ImportProblem = MoxfieldError | 'offline';

/** Asks this app's own server, which holds the Moxfield credential. */
export async function loadMoxfield(id: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<MoxfieldDeck | ImportProblem> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30_000);
  try {
    const res = await fetcher('/api/moxfield', {
      method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    });
    const json = await res.json();
    if (res.ok) return json as MoxfieldDeck;
    return MOXFIELD_ERRORS.includes(json.error) ? json.error : 'unreachable';
  } catch { return 'offline'; } finally { clearTimeout(timer); }
}

const LABELS: Record<string, string> = { signatureSpells: 'Signature spells' };
/** The same lines a pasted deck produces, so the lookup and review screen need no second path. */
export function deckLines(deck: MoxfieldDeck): ParsedLine[] {
  return deck.cards.map((c, id) => {
    const raw = `${c.qty} ${c.name}${c.set ? ` (${c.set.toUpperCase()})${c.number ? ` ${c.number}` : ''}` : ''}`;
    const { error } = parseCardText(raw);
    return { id, raw, section: c.board, heading: c.from ? LABELS[c.from] ?? c.from[0].toUpperCase() + c.from.slice(1) : '', qty: c.qty, name: c.name, set: c.set, number: c.number, error };
  });
}

export const problemText: Record<ImportProblem, string> = {
  no_access: 'One-step import isn’t set up here. It needs access approved by Moxfield.',
  refused: 'Moxfield refused the request. The deck may be private, or this server’s access may not be approved.',
  not_found: 'Moxfield couldn’t find that deck. It may be private or deleted.',
  busy: 'Too many imports right now. Wait a minute and try again.',
  unreachable: 'Moxfield couldn’t be reached.',
  unreadable: 'Moxfield sent a deck that Boardcast couldn’t read completely, so nothing was imported.',
  offline: 'Boardcast’s server couldn’t be reached. Check the phone’s connection.',
};
