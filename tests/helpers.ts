import { createGame } from '../src/game/engine.ts';
import type { CardDef, DeckEntry, Game } from '../src/game/types.ts';

export const def = (name: string, typeLine: string, extra: Partial<CardDef['faces'][0]> = {}): CardDef => ({
  key: `key-${name}`, name,
  faces: [{ name, typeLine, manaCost: '{1}', text: `Rules of ${name}`, pt: '', loyalty: '', image: `https://cards.scryfall.io/normal/front/${name.replace(/\W/g, '')}.jpg?1`, ...extra }],
});
export const deck: DeckEntry[] = [
  { def: def('Eriette', 'Legendary Creature — Human', { pt: '4/4' }), qty: 1, commander: true },
  { def: def('Partner', 'Legendary Creature — Elf'), qty: 1, commander: true },
  { def: def('Sol Ring', 'Artifact'), qty: 1, commander: false },
  { def: def('Counterspell', 'Instant'), qty: 1, commander: false },
  { def: def('Pacifism', 'Enchantment — Aura'), qty: 1, commander: false },
  { def: def('Elspeth', 'Legendary Planeswalker — Elspeth', { loyalty: '4' }), qty: 1, commander: false },
  { def: def('Forest', 'Basic Land — Forest'), qty: 30, commander: false },
];
export const game = () => createGame(deck);
export const find = (g: Game, name: string, n = 0) => Object.values(g.cards).filter((c) => g.defs[c.def].name === name)[n].iid;
