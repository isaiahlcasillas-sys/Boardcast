/** What the phone and server agree on for one-step Moxfield imports. */
export type DeckBoard = 'commander' | 'main' | 'excluded';
export interface MoxfieldCard { qty: number; name: string; /** Lower case, like Scryfall's, or ''. */ set: string; number: string; board: DeckBoard; /** For excluded cards: where they were. */ from: string }
export interface MoxfieldDeck { name: string; cards: MoxfieldCard[] }

export const MOXFIELD_ERRORS = ['no_access', 'refused', 'not_found', 'busy', 'unreachable', 'unreadable'] as const;
export type MoxfieldError = (typeof MOXFIELD_ERRORS)[number];

export const isDeckId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{10,40}$/.test(v);

/** The deck ID in a moxfield.com deck link, or ''. Only the link itself is accepted, not text around it. */
export function moxfieldId(text: string): string {
  const m = /^(?:https?:\/\/)?(?:www\.)?moxfield\.com\/decks\/([\w-]+)(?:[/?#]\S*)?$/i.exec(text.trim());
  return m && isDeckId(m[1]) ? m[1] : '';
}
/** Rebuilt from the ID, so tracking parts of a copied link are neither kept nor opened. */
export const moxfieldUrl = (id: string) => `https://moxfield.com/decks/${id}`;
