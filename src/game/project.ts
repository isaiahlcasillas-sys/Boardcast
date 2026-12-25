import { IMAGE_URL, LIMITS, type HiddenCard, type PublicCard, type PublicFace, type PublicSnapshot, type VisibleCard } from '../../shared/snapshot.ts';
import { defOf, faceOf, groupCards, isLand, taxFor } from './engine.ts';
import type { Card, CardDef, Face, Game, Reveal, Zone } from './types.ts';

/**
 * The only path from private state to the network. Every field is copied by name; nothing is
 * spread from a private object, so new private fields cannot leak by accident.
 */
const publicFace = (f: Face): PublicFace => ({
  name: f.name.slice(0, LIMITS.name),
  manaCost: f.manaCost.slice(0, 100),
  typeLine: f.typeLine.slice(0, LIMITS.name),
  text: f.text.slice(0, LIMITS.text),
  pt: f.pt.slice(0, 20),
  image: IMAGE_URL.test(f.image) ? f.image : '',
});

function visible(def: CardDef, faceIndex: number, card: Card | null, meta: { entered: number; members: string[]; attachedTo: string }): VisibleCard {
  const f = def.faces[faceIndex] ?? def.faces[0];
  const other = def.faces.length > 1 ? def.faces[1 - faceIndex] : null;
  return {
    hidden: false, id: meta.members[0], entered: meta.entered, count: meta.members.length, members: meta.members, attachedTo: meta.attachedTo,
    ...publicFace(f),
    kind: /\bCreature\b/.test(f.typeLine) ? 'creature' : isLand(f) ? 'land' : 'other',
    tag: card?.commander ? 'commander' : card?.virtual ?? '',
    flipped: !!def.flipLayout && faceIndex === 1,
    otherFace: other ? publicFace(other) : null,
    tapped: card?.tapped ?? false,
    counters: card ? publicCounters(card) : [],
    note: card ? card.note.slice(0, LIMITS.note) : '',
  };
}
const publicCounters = (c: Card) => Object.entries(c.counters).slice(0, 30).map(([name, n]) => ({ name: name.slice(0, 40), n }));

const HIDDEN_LABEL: Partial<Record<Zone, HiddenCard['label']>> = { battlefield: 'Face-down permanent', pending: 'Face-down spell' };

function zoneCards(g: Game, zone: Zone, grouped: boolean): PublicCard[] {
  const groups = groupCards(g, g.zones[zone], grouped && zone === 'battlefield');
  return groups.slice(0, LIMITS.cards).map((iids): PublicCard => {
    const card = g.cards[iids[0]];
    const attachedTo = card.attachedTo ? g.cards[card.attachedTo]?.pub ?? '' : '';
    if (card.faceDown) {
      return {
        hidden: true, id: card.pub, label: HIDDEN_LABEL[zone] ?? 'Face-down card', tapped: card.tapped,
        counters: publicCounters(card), note: card.note.slice(0, LIMITS.note), attachedTo, entered: card.entered,
      };
    }
    const entered = Math.max(...iids.map((i) => g.cards[i].entered));
    return visible(defOf(g, iids[0]), card.face, card, { entered, members: iids.map((i) => g.cards[i].pub), attachedTo });
  });
}

const REVEAL_FROM: Record<Zone, string> = {
  hand: 'hand', library: 'library', exile: 'exile', battlefield: 'battlefield', pending: 'play', command: 'play', graveyard: 'play',
};

export function project(g: Game, reveals: Reveal[], revision: number, grouped = true, applied: string[] = [], showTop = false): PublicSnapshot {
  const top = showTop ? g.zones.library[0] : undefined;
  return {
    v: 1, revision, life: g.life, poison: g.poison, turn: g.turn, note: g.note.slice(0, LIMITS.note),
    handCount: g.zones.hand.length, libraryCount: g.zones.library.length,
    commanders: Object.keys(g.casts).slice(0, 2).map((iid) => ({
      name: defOf(g, iid).faces[0].name.slice(0, LIMITS.name), casts: g.casts[iid], tax: taxFor(g, iid),
    })),
    commanderDamage: g.damage.slice(0, 20).map((d) => ({ source: d.source.slice(0, 60), amount: d.amount })),
    battlefield: zoneCards(g, 'battlefield', grouped),
    pending: zoneCards(g, 'pending', false),
    command: zoneCards(g, 'command', false),
    graveyard: zoneCards(g, 'graveyard', false),
    exile: zoneCards(g, 'exile', false),
    reveals: reveals.slice(0, 100).map((r) => ({
      from: REVEAL_FROM[r.from],
      card: visible(g.defs[r.def], r.face, null, { entered: r.entered, members: [r.pub], attachedTo: '' }),
    })),
    libraryTop: top ? visible(defOf(g, top), 0, null, { entered: 0, members: [g.cards[top].pub], attachedTo: '' }) : null,
    applied: applied.slice(-50),
  };
}

export const newReveal = (g: Game, iid: string, from: Zone, pub: string): Reveal => ({
  pub, def: g.cards[iid].def, face: g.cards[iid].face, from, entered: Date.now(),
});
export const displayName = (g: Game, iid: string) => faceOf(g, iid).name;
