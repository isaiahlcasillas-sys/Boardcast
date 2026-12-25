import type { Refusal, TableAction } from '../../shared/actions.ts';
import { newId, randomInt, shuffled, type Rng } from './random.ts';
import type { Card, CardDef, DeckEntry, Destination, Face, Game, Zone } from './types.ts';

/** Every function here mutates the game it is given. The store runs them on an immer draft. */

const PERMANENT = /\b(Land|Creature|Artifact|Enchantment|Planeswalker|Battle)\b/;
export const MAX_TOKENS = 200;
export const STARTING_LIFE = 40;

export const defOf = (g: Game, iid: string): CardDef => g.defs[g.cards[iid].def];
export const faceOf = (g: Game, iid: string): Face => {
  const def = defOf(g, iid);
  return def.faces[g.cards[iid].face] ?? def.faces[0];
};
export const isLand = (f: Face) => /\bLand\b/.test(f.typeLine);
/** A face-up card that goes on another permanent. */
export const isAttachable = (g: Game, iid: string) => !g.cards[iid].faceDown && /\b(Equipment|Aura|Fortification)\b/.test(faceOf(g, iid).typeLine);
export const isPermanent = (f: Face) => PERMANENT.test(f.typeLine);
export const zoneOf = (g: Game, iid: string): Zone =>
  (Object.keys(g.zones) as Zone[]).find((z) => g.zones[z].includes(iid))!;
export const taxFor = (g: Game, iid: string) => 2 * (g.casts[iid] ?? 0);

function newCard(def: string, extra: Partial<Card> = {}): Card {
  return {
    iid: newId(), def, pub: newId(), commander: false, virtual: '', tapped: false, faceDown: false,
    face: 0, counters: {}, note: '', attachedTo: '', entered: Date.now(), ...extra,
  };
}

export function createGame(deck: DeckEntry[], rng: Rng = randomInt): Game {
  const g: Game = {
    defs: {}, cards: {},
    zones: { library: [], hand: [], battlefield: [], pending: [], command: [], graveyard: [], exile: [] },
    phase: 'opening', mulligans: 0, toBottom: 0, life: STARTING_LIFE, poison: 0, turn: 1, note: '', casts: {}, damage: [],
  };
  for (const { def, qty, commander } of deck) {
    g.defs[def.key] = def;
    for (let i = 0; i < qty; i++) {
      const card = newCard(def.key, { commander: commander && i === 0 });
      g.cards[card.iid] = card;
      g.zones[card.commander ? 'command' : 'library'].push(card.iid);
      if (card.commander) g.casts[card.iid] = 0;
    }
  }
  shuffleLibrary(g, rng);
  draw(g, 7);
  return g;
}

export function shuffleLibrary(g: Game, rng: Rng = randomInt) {
  g.zones.library = shuffled(g.zones.library, rng);
}

/** Moves cards in the given order and gives each one a clean slate, as a new object. */
export function move(g: Game, iids: string[], dest: Destination, rng: Rng = randomInt) {
  const arriving: string[] = [];
  for (const iid of iids) {
    const card = g.cards[iid];
    if (!card) continue;
    const from = zoneOf(g, iid);
    g.zones[from] = g.zones[from].filter((x) => x !== iid);
    for (const other of Object.values(g.cards)) if (other.attachedTo === iid) other.attachedTo = '';
    if (card.virtual && dest.zone !== 'battlefield' && dest.zone !== 'pending') {
      delete g.cards[iid];
      continue;
    }
    const resolving = from === 'pending' && dest.zone === 'battlefield';
    card.pub = newId();
    card.entered = Date.now();
    card.tapped = dest.zone === 'battlefield' && !!dest.tapped;
    card.faceDown = ['battlefield', 'exile', 'pending'].includes(dest.zone) && (dest.faceDown ?? (resolving && card.faceDown));
    card.face = dest.face ?? (resolving ? card.face : 0);
    card.counters = {};
    card.attachedTo = '';
    if (!resolving) card.note = '';
    const loyalty = Number(faceOf(g, iid).loyalty);
    if (dest.zone === 'battlefield' && !card.faceDown && loyalty > 0) card.counters.loyalty = loyalty;
    arriving.push(iid);
  }
  if (dest.zone !== 'library') g.zones[dest.zone].push(...arriving);
  else if ((dest.at ?? 'top') === 'top') g.zones.library.unshift(...arriving);
  else g.zones.library.push(...(dest.at === 'bottom-random' ? shuffled(arriving, rng) : arriving));
}

export function draw(g: Game, n: number) {
  move(g, g.zones.library.slice(0, n), { zone: 'hand' });
}
export function mill(g: Game, n: number, dest: Destination = { zone: 'graveyard' }) {
  move(g, g.zones.library.slice(0, n), dest);
}

/** Put the same top cards back in a new order. */
export function reorderTop(g: Game, order: string[]) {
  const set = new Set(order.filter((iid) => g.zones.library.includes(iid)));
  g.zones.library = [...set, ...g.zones.library.filter((iid) => !set.has(iid))];
}

/** The same for the bottom: the last card given ends up at the very bottom. */
export function reorderBottom(g: Game, order: string[]) {
  const set = new Set(order.filter((iid) => g.zones.library.includes(iid)));
  g.zones.library = [...g.zones.library.filter((iid) => !set.has(iid)), ...set];
}
/** Scry and surveil: some cards stay on top in this order, the others leave together. */
export function sift(g: Game, top: string[], away: string[], to: 'bottom' | 'graveyard') {
  move(g, away, to === 'bottom' ? { zone: 'library', at: 'bottom' } : { zone: 'graveyard' });
  reorderTop(g, top);
}

/** A split card has both halves' types. A creature with an adventure or similar is only the creature. */
export function libraryType(def: CardDef): string {
  const line = def.faces[0].typeLine;
  const [front, back] = line.split(' // ');
  const spell = /\b(Instant|Sorcery)\b/;
  return back && spell.test(back) && !spell.test(front) ? front : line;
}
/** Mana value of a card that isn't on the stack, so X is 0. */
export function manaValue(def: CardDef): number {
  const f = def.faces[0];
  const cost = libraryType(def) === f.typeLine ? f.manaCost : f.manaCost.split(' // ')[0];
  let total = 0;
  for (const [, symbol] of cost.matchAll(/\{([^}]+)\}/g)) {
    const n = /^\d+/.exec(symbol);
    total += n ? Number(n[0]) : /^[XYZ]$/.test(symbol) ? 0 : 1;
  }
  return total;
}
/** Goes through the library from the top until a card matches. Changes nothing. */
export function digUntil(g: Game, match: (def: CardDef) => boolean): { passed: string[]; hit: string } {
  const at = g.zones.library.findIndex((iid) => match(defOf(g, iid)));
  return at < 0 ? { passed: [...g.zones.library], hit: '' } : { passed: g.zones.library.slice(0, at), hit: g.zones.library[at] };
}
export type RestTo = Destination | 'shuffle' | 'stay';
export function finishDig(g: Game, d: { hit: string; hitTo: Destination | 'cast' | 'rest'; passed: string[]; restTo: RestTo }, rng: Rng = randomInt) {
  const rest = [...d.passed, ...(d.hit && d.hitTo === 'rest' ? [d.hit] : [])];
  if (d.hit && d.hitTo === 'cast') cast(g, [d.hit]);
  else if (d.hit && d.hitTo !== 'rest') move(g, [d.hit], d.hitTo as Destination);
  if (d.restTo === 'shuffle') shuffleLibrary(g, rng);
  else if (d.restTo !== 'stay') move(g, rest, d.restTo, rng);
}

/** Commander tax goes up on casting from the command zone, whatever happens to the spell afterwards. */
export function cast(g: Game, iids: string[], opts: { face?: number; faceDown?: boolean } = {}) {
  for (const iid of iids) {
    if (g.cards[iid].commander && zoneOf(g, iid) === 'command') g.casts[iid] = (g.casts[iid] ?? 0) + 1;
    move(g, [iid], { zone: 'pending', ...opts });
  }
}
/** The usual resolution: permanents (also face-down spells and text cards of unknown type) stay, everything else goes to the graveyard. */
export const usualZone = (g: Game, iid: string): Zone =>
  g.cards[iid].faceDown || isPermanent(faceOf(g, iid)) || !faceOf(g, iid).typeLine ? 'battlefield' : 'graveyard';

export function setTapped(g: Game, iids: string[], tapped: boolean) {
  for (const iid of iids) if (g.zones.battlefield.includes(iid)) g.cards[iid].tapped = tapped;
}
/** Applies a request from the iPad, or says why not. All of it or none of it. */
export function applyTableAction(g: Game, a: TableAction): Refusal | null {
  if (g.phase !== 'playing') return 'not_playing';
  if (a.type === 'untapAll') { setTapped(g, g.zones.battlefield, false); return null; }
  const byPub = new Map(g.zones.battlefield.map((iid) => [g.cards[iid].pub, iid]));
  const iids = [...new Set(a.cards)].map((pub) => byPub.get(pub));
  if (iids.some((iid) => !iid)) return 'moved';
  if (a.type === 'tap') setTapped(g, iids as string[], a.tapped);
  else addCounters(g, iids as string[], a.name, a.delta);
  return null;
}
export function addCounters(g: Game, iids: string[], name: string, delta: number) {
  const key = name.trim().slice(0, 40);
  if (!key) return;
  for (const iid of iids) {
    const c = g.cards[iid].counters;
    const n = Math.min(99_999, (c[key] ?? 0) + delta);
    if (n > 0) c[key] = n;
    else delete c[key];
  }
}
export function transform(g: Game, iids: string[]) {
  for (const iid of iids) if (defOf(g, iid).faces.length > 1) g.cards[iid].face = 1 - g.cards[iid].face;
}
export function setFaceDown(g: Game, iids: string[], faceDown: boolean) {
  for (const iid of iids) {
    g.cards[iid].faceDown = faceDown;
    // On the battlefield everyone sees which permanent was turned over, so it keeps its place.
    if (!g.zones.battlefield.includes(iid)) g.cards[iid].pub = newId();
    g.cards[iid].entered = Date.now();
  }
}
export function attach(g: Game, iids: string[], target: string) {
  for (const iid of iids) if (iid !== target) g.cards[iid].attachedTo = target;
}
export function setNote(g: Game, iids: string[], note: string) {
  for (const iid of iids) g.cards[iid].note = note.trim().slice(0, 200);
}

export interface TokenSpec { name: string; typeLine: string; pt?: string; text?: string; virtual?: 'token' | 'borrowed'; note?: string }
export const TOKEN_PRESETS: TokenSpec[] = [
  { name: 'Treasure', typeLine: 'Token Artifact — Treasure', text: '{T}, Sacrifice this artifact: Add one mana of any color.' },
  { name: 'Clue', typeLine: 'Token Artifact — Clue', text: '{2}, Sacrifice this artifact: Draw a card.' },
  { name: 'Food', typeLine: 'Token Artifact — Food', text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.' },
];

export function createTokens(g: Game, spec: TokenSpec, qty: number, tapped = false) {
  const face: Face = {
    name: spec.name.trim().slice(0, 100), typeLine: spec.typeLine.slice(0, 150), pt: (spec.pt ?? '').slice(0, 20),
    text: (spec.text ?? '').slice(0, 1000), manaCost: '', image: '', loyalty: '',
  };
  const virtual = spec.virtual ?? 'token';
  const key = `${virtual}:${JSON.stringify([face.name, face.typeLine, face.pt, face.text])}`;
  g.defs[key] = { key, name: face.name, faces: [face] };
  for (let i = 0; i < Math.min(qty, MAX_TOKENS); i++) {
    const card = newCard(key, { virtual, tapped, note: spec.note ?? '' });
    g.cards[card.iid] = card;
    g.zones.battlefield.push(card.iid);
  }
}
export function createCopies(g: Game, iid: string, qty: number) {
  const source = g.cards[iid];
  const zone = zoneOf(g, iid) === 'pending' ? 'pending' : 'battlefield';
  for (let i = 0; i < Math.min(qty, MAX_TOKENS); i++) {
    const card = newCard(source.def, { virtual: 'copy', face: source.face });
    const loyalty = Number(defOf(g, iid).faces[source.face].loyalty);
    if (zone === 'battlefield' && loyalty > 0) card.counters.loyalty = loyalty;
    g.cards[card.iid] = card;
    g.zones[zone].push(card.iid);
  }
}

/** Multiplayer London mulligan: always a fresh seven, and the first one is free. */
export function mulligan(g: Game, rng: Rng = randomInt) {
  move(g, g.zones.hand, { zone: 'library' });
  shuffleLibrary(g, rng);
  draw(g, 7);
  g.mulligans += 1;
  g.toBottom = Math.max(0, g.mulligans - 1);
}
export function keep(g: Game) {
  g.phase = g.toBottom > 0 ? 'bottom' : 'playing';
}
export function bottomOpening(g: Game, iids: string[]) {
  move(g, iids, { zone: 'library', at: 'bottom' });
  g.phase = 'playing';
}

/**
 * Collapse interchangeable face-up cards into piles. Only lands and tokens are grouped, and never
 * hidden cards: a pile of two would tell the table they are the same card.
 */
export function groupCards(g: Game, iids: string[], enabled = true): string[][] {
  const attachedTo = new Set(Object.values(g.cards).map((c) => c.attachedTo));
  const groups = new Map<string, string[]>();
  for (const iid of iids) {
    const c = g.cards[iid];
    const alone = !enabled || c.faceDown || c.attachedTo || attachedTo.has(iid) || (!c.virtual && !isLand(faceOf(g, iid)));
    const key = alone ? iid : JSON.stringify([c.def, c.virtual, c.tapped, c.face, c.note, Object.entries(c.counters).sort()]);
    groups.set(key, [...(groups.get(key) ?? []), iid]);
  }
  return [...groups.values()];
}
