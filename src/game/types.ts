import type { PublicFace } from '../../shared/snapshot.ts';

export type Face = PublicFace & { loyalty: string };

/** Printed card data, shared by every copy. */
export interface CardDef {
  key: string;
  /** Full name, e.g. "Fire // Ice". */
  name: string;
  /** Two entries only when the physical card can be turned over or flipped. */
  faces: Face[];
  /** Kamigawa flip cards share one image that is turned upside down. */
  flipLayout?: boolean;
  /** Scryfall data was unavailable; only the name is known. */
  textOnly?: boolean;
}

export const ZONES = ['library', 'hand', 'battlefield', 'pending', 'command', 'graveyard', 'exile'] as const;
export type Zone = (typeof ZONES)[number];

export interface Card {
  /** Private, permanent for the game. Never leaves the phone. */
  iid: string;
  def: string;
  /** Public display ID, replaced on every zone change so a hidden card cannot be traced. */
  pub: string;
  commander: boolean;
  /** Tokens, copies and borrowed cards cease to exist when they leave play. */
  virtual: '' | 'token' | 'copy' | 'borrowed';
  tapped: boolean;
  faceDown: boolean;
  face: number;
  counters: Record<string, number>;
  note: string;
  attachedTo: string;
  entered: number;
}

export interface Game {
  defs: Record<string, CardDef>;
  cards: Record<string, Card>;
  /** Index 0 of the library is the top card. Other zones are oldest first. */
  zones: Record<Zone, string[]>;
  phase: 'opening' | 'bottom' | 'playing';
  mulligans: number;
  toBottom: number;
  life: number;
  poison: number;
  turn: number;
  note: string;
  casts: Record<string, number>;
  damage: { source: string; amount: number }[];
}

export interface Destination {
  zone: Zone;
  tapped?: boolean;
  faceDown?: boolean;
  /** Library only. With several cards, the first selected ends up nearest the top. */
  at?: 'top' | 'bottom' | 'bottom-random';
  face?: number;
}

export interface Reveal { pub: string; def: string; face: number; from: Zone; entered: number }
export interface Pairing { id: string; controller: string; viewer: string; /** Present while table controls are on. */ table?: string }
/** Where the deck came from. Private: stays on the phone. */
export interface DeckSource { name: string; /** A Moxfield deck ID, or ''. */ moxfield: string }
export interface DeckEntry { def: CardDef; qty: number; commander: boolean }
