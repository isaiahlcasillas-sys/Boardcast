import type { ParsedLine } from './parse.ts';
import type { CardDef, Face } from './types.ts';

/** Direct phone-to-Scryfall client. Card lookups never pass through the room server. */
const API = 'https://api.scryfall.com';
/** Scryfall allows two collection requests a second, 75 cards each. */
const SPACING_MS = 550;
const BATCH = 75;

export interface ScryCard {
  id: string; name: string; layout: string; set: string; collector_number: string;
  type_line?: string; mana_cost?: string; oracle_text?: string; power?: string; toughness?: string; loyalty?: string; defense?: string;
  flavor_name?: string; image_uris?: { normal?: string };
  card_faces?: (Partial<Omit<ScryCard, 'card_faces'>> & { name: string })[];
}
export interface Cache { get(key: string): Promise<CardDef | undefined>; set(key: string, def: CardDef): Promise<void> }
export interface LookupResult { defs: Map<number, CardDef>; notes: Map<number, string>; missing: Set<number>; offline: boolean }
type Line = Pick<ParsedLine, 'id' | 'name' | 'set' | 'number'>;
type Identifier = { name?: string; set?: string; collector_number?: string };

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}/']+/gu, ' ').trim().toLowerCase();
/** The collection endpoint only matches the front face of "Front // Back" (or Moxfield's "Front / Back"). */
const frontName = (s: string) => s.split(/\s+\/{1,2}\s+/)[0].trim();

const BASICS: Record<string, string> = { plains: 'Plains', island: 'Island', swamp: 'Swamp', mountain: 'Mountain', forest: 'Forest' };

export function textDef(name: string): CardDef {
  const basic = BASICS[normalize(name)];
  return {
    key: `text:${normalize(name)}`, name, textOnly: true,
    faces: [{ name, typeLine: basic ? `Basic Land — ${basic}` : '', manaCost: '', text: '', pt: '', loyalty: '', image: '' }],
  };
}

export function toDef(c: ScryCard): CardDef {
  const face = (f: Partial<ScryCard> & { name: string }, image: string): Face => ({
    name: f.name, typeLine: f.type_line ?? c.type_line ?? '', manaCost: f.mana_cost ?? '', text: f.oracle_text ?? '',
    pt: f.power !== undefined ? `${f.power}/${f.toughness}` : '', loyalty: f.loyalty ?? '', image,
  });
  const whole = c.image_uris?.normal ?? '';
  const faces = c.card_faces ?? [];
  let out: Face[];
  if (faces.length === 2 && ['transform', 'modal_dfc', 'double_faced_token', 'flip'].includes(c.layout)) {
    out = faces.map((f) => face(f, f.image_uris?.normal ?? whole));
  } else if (faces.length && c.layout !== 'reversible_card') {
    // Split, adventure, room...: one physical side showing several names at once.
    const main = face({ ...faces[0], type_line: c.type_line }, whole || faces[0].image_uris?.normal || '');
    out = [{
      ...main, name: c.name, manaCost: faces.map((f) => f.mana_cost).filter(Boolean).join(' // '),
      text: faces.map((f) => `${f.name}${f.mana_cost ? ` ${f.mana_cost}` : ''}\n${f.oracle_text ?? ''}`).join('\n\n'),
    }];
  } else if (faces.length) {
    out = [face(faces[0], faces[0].image_uris?.normal ?? whole)];
  } else {
    out = [face(c, whole)];
  }
  return { key: c.id, name: c.layout === 'reversible_card' ? out[0].name : c.name, faces: out, ...(c.layout === 'flip' ? { flipLayout: true } : {}) };
}

const namesOf = (c: ScryCard) =>
  [c.name, c.flavor_name, ...(c.card_faces ?? []).flatMap((f) => [f.name, f.flavor_name])].filter((n): n is string => !!n).map(normalize);
const matchesName = (c: ScryCard, name: string) => namesOf(c).includes(normalize(name)) || namesOf(c).includes(normalize(frontName(name)));

let nextSlot = 0;
async function request(path: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const wait = nextSlot - Date.now();
    nextSlot = Math.max(Date.now(), nextSlot) + SPACING_MS;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      const res = await fetch(API + path, { ...init, signal: ctl.signal, headers: { Accept: 'application/json', ...init?.headers } });
      if (res.status === 429 && attempt === 0) { nextSlot = Date.now() + 31_000; continue; }
      if (!res.ok && res.status !== 404) throw new Error(`Scryfall ${res.status}`);
      return res;
    } finally { clearTimeout(timer); }
  }
}

async function collection(ids: Identifier[]): Promise<ScryCard[]> {
  const unique = [...new Map(ids.map((i) => [JSON.stringify(i), i])).values()];
  const out: ScryCard[] = [];
  for (let i = 0; i < unique.length; i += BATCH) {
    const res = await request('/cards/collection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifiers: unique.slice(i, i + BATCH) }),
    });
    out.push(...((await res.json()).data ?? []));
  }
  return out;
}

const cacheKey = (l: Line) => JSON.stringify([normalize(l.name), l.set, l.number.toLowerCase()]);

export async function lookup(lines: Line[], cache?: Cache): Promise<LookupResult> {
  const r: LookupResult = { defs: new Map(), notes: new Map(), missing: new Set(), offline: false };
  const todo: Line[] = [];
  for (const l of lines) {
    const hit = await cache?.get(cacheKey(l)).catch(() => undefined);
    if (hit) r.defs.set(l.id, hit);
    else todo.push(l);
  }
  const accept = (l: Line, c: ScryCard) => {
    const def = toDef(c);
    r.defs.set(l.id, def);
    if (!r.notes.has(l.id)) void cache?.set(cacheKey(l), def).catch(() => {});
  };
  try {
    // 1. Exact printings.
    const exact = todo.filter((l) => l.set && l.number);
    const printed = exact.length ? await collection(exact.map((l) => ({ set: l.set, collector_number: l.number }))) : [];
    for (const l of exact) {
      const c = printed.find((p) => p.set === l.set && p.collector_number.toLowerCase() === l.number.toLowerCase());
      if (c && matchesName(c, l.name)) accept(l, c);
      else r.notes.set(l.id, c
        ? `${l.set.toUpperCase()} ${l.number} is ${c.name}, so the default printing of ${l.name} was used`
        : `Printing ${l.set.toUpperCase()} ${l.number} not found, so the default printing was used`);
    }
    // 2. Name within a set, for lines without a collector number.
    const inSet = todo.filter((l) => l.set && !l.number);
    const setCards = inSet.length ? await collection(inSet.map((l) => ({ name: frontName(l.name), set: l.set }))) : [];
    for (const l of inSet) {
      const c = setCards.find((p) => p.set === l.set && matchesName(p, l.name));
      if (c) accept(l, c);
      else r.notes.set(l.id, `No ${l.set.toUpperCase()} printing found, so the default printing was used`);
    }
    // 3. Everything else by name.
    const byName = todo.filter((l) => !r.defs.has(l.id));
    const named = byName.length ? await collection(byName.map((l) => ({ name: frontName(l.name) }))) : [];
    for (const l of byName) {
      const c = named.find((p) => matchesName(p, l.name));
      if (c) accept(l, c);
      else { r.missing.add(l.id); r.notes.delete(l.id); }
    }
  } catch {
    r.offline = true;
    for (const l of todo) if (!r.defs.has(l.id)) { r.missing.add(l.id); r.notes.delete(l.id); }
  }
  return r;
}

/** Closest name to a misspelling, or an empty string. */
export async function suggest(name: string): Promise<string> {
  try {
    const res = await request(`/cards/named?fuzzy=${encodeURIComponent(frontName(name))}`);
    if (res.ok) return ((await res.json()) as ScryCard).name;
    // Fuzzy matching misses short typos, so complete a shortened start of the name instead.
    for (let cut = 2; cut <= 4 && name.length - cut >= 3; cut++) {
      const more = await request(`/cards/autocomplete?q=${encodeURIComponent(name.slice(0, -cut))}`);
      const names: string[] = more.ok ? (await more.json()).data ?? [] : [];
      if (names.length) return names.sort((a, b) => Math.abs(a.length - name.length) - Math.abs(b.length - name.length))[0];
    }
    return '';
  } catch { return ''; }
}
