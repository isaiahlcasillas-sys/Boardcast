/**
 * The complete contract for what may leave the phone. The phone builds this from an
 * explicit allowlist and the server rejects anything that does not match it exactly.
 */
export type PublicCounter = { name: string; n: number };

export interface PublicFace {
  name: string;
  manaCost: string;
  typeLine: string;
  text: string;
  pt: string;
  image: string;
}

interface PublicBase {
  /** Random display ID, replaced whenever a card changes zones. */
  id: string;
  tapped: boolean;
  counters: PublicCounter[];
  note: string;
  attachedTo: string;
  /** Phone clock time the card entered this zone; only compared with other values from the phone. */
  entered: number;
}

export interface VisibleCard extends PublicBase, PublicFace {
  hidden: false;
  kind: 'creature' | 'land' | 'other';
  tag: '' | 'token' | 'copy' | 'borrowed' | 'commander';
  count: number;
  /** Display IDs of every card in the pile; the first is `id`. */
  members: string[];
  flipped: boolean;
  otherFace: PublicFace | null;
}
/** Deliberately has no field that could describe the real card. */
export interface HiddenCard extends PublicBase {
  hidden: true;
  label: 'Face-down card' | 'Face-down permanent' | 'Face-down spell';
}
export type PublicCard = VisibleCard | HiddenCard;

export interface PublicSnapshot {
  v: 1;
  revision: number;
  life: number;
  poison: number;
  turn: number;
  note: string;
  handCount: number;
  libraryCount: number;
  commanders: { name: string; casts: number; tax: number }[];
  commanderDamage: { source: string; amount: number }[];
  battlefield: PublicCard[];
  pending: PublicCard[];
  command: PublicCard[];
  graveyard: PublicCard[];
  exile: PublicCard[];
  reveals: { from: string; card: VisibleCard }[];
  /** Only while the player keeps the top of their library revealed. */
  libraryTop: VisibleCard | null;
  /** IDs of recent table actions this board already includes. */
  applied: string[];
}

export interface BoardResponse {
  snapshot?: PublicSnapshot | null;
  revision: number;
  phoneAgeMs: number;
}

export const LIMITS = { name: 200, text: 4000, note: 200, cards: 600, count: 100_000 };
export const IMAGE_URL = /^https:\/\/cards\.scryfall\.io\/[\w./?=-]{1,200}$/;
const ID = /^[\w-]{8,40}$/;

export type Check = (v: unknown) => boolean;
export const str = (max: number): Check => (v) => typeof v === 'string' && v.length <= max;
export const int = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const bool: Check = (v) => typeof v === 'boolean';
export const is = (...options: unknown[]): Check => (v) => options.includes(v);
export const list = (item: Check, max: number): Check => (v) => Array.isArray(v) && v.length <= max && v.every(item);
/** Exact keys only: missing and unexpected fields both fail. */
export const shape = (fields: Record<string, Check>): Check => (v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length === Object.keys(fields).length
    && keys.every((k) => Object.hasOwn(fields, k) && fields[k]((v as Record<string, unknown>)[k]));
};

export const id: Check = (v) => typeof v === 'string' && ID.test(v);
const image: Check = (v) => v === '' || (typeof v === 'string' && IMAGE_URL.test(v));
const counters = list(shape({ name: str(40), n: int(1, LIMITS.count) }), 30);
const base = {
  id, tapped: bool, counters, note: str(LIMITS.note),
  attachedTo: ((v) => v === '' || id(v)) as Check, entered: int(0, Number.MAX_SAFE_INTEGER),
};
const face = {
  name: str(LIMITS.name), manaCost: str(100), typeLine: str(LIMITS.name),
  text: str(LIMITS.text), pt: str(20), image,
};
const visible = shape({
  ...base, ...face, hidden: is(false), kind: is('creature', 'land', 'other'),
  tag: is('', 'token', 'copy', 'borrowed', 'commander'), count: int(1, LIMITS.count), members: list(id, 5000), flipped: bool,
  otherFace: (v) => v === null || shape(face)(v),
});
const hidden = shape({ ...base, hidden: is(true), label: is('Face-down card', 'Face-down permanent', 'Face-down spell') });
const zone = list((v) => visible(v) || hidden(v), LIMITS.cards);

const snapshot = shape({
  v: is(1), revision: int(1, Number.MAX_SAFE_INTEGER),
  life: int(-LIMITS.count, LIMITS.count), poison: int(0, LIMITS.count), turn: int(0, LIMITS.count),
  note: str(LIMITS.note), handCount: int(0, LIMITS.count), libraryCount: int(0, LIMITS.count),
  commanders: list(shape({ name: str(LIMITS.name), casts: int(0, 999), tax: int(0, 1998) }), 2),
  commanderDamage: list(shape({ source: str(60), amount: int(0, 999) }), 20),
  battlefield: zone, pending: zone, command: zone, graveyard: zone, exile: zone,
  reveals: list(shape({ from: is('hand', 'library', 'exile', 'battlefield', 'play'), card: visible }), 100),
  libraryTop: (v) => v === null || visible(v),
  applied: list(id, 50),
});

export const isPublicSnapshot = (v: unknown): v is PublicSnapshot => snapshot(v);
