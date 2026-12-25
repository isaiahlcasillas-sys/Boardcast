/**
 * Where cards sit on the iPad. Positions are in "world" units (a card is 100 wide) and the
 * view is the part of that world on screen. Saved data holds display IDs and numbers only.
 */
export interface Point { x: number; y: number }
export interface Rect extends Point { w: number; h: number }
export interface Item { members: string[]; land: boolean; attachedTo: string }
export interface Saved { v: 1; manual: boolean; pos: Record<string, Point>; view: Rect | null }
export interface Placed { at: Map<string, Point>; view: Rect; saved: Saved }
type Size = { w: number; h: number };

export const CARD: Size = { w: 100, h: 167 };
export const LAND: Size = { w: 72, h: 120 };
/** Largest width on screen, in pixels. */
const MAX_PX = 240;
const GAP = 10;
const PAD = 8;
const KEEP = 800;

export const emptyLayout = (): Saved => ({ v: 1, manual: false, pos: {}, view: null });
export const keyOf = (i: Item) => i.members[0];
export const sizeOf = (i: Item) => (i.land ? LAND : CARD);
const boxOf = (i: Item, p: Point): Rect => ({ ...p, ...sizeOf(i) });
const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const contains = (r: Rect, b: Rect) => b.x >= r.x - 0.5 && b.y >= r.y - 0.5 && b.x + b.w <= r.x + r.w + 0.5 && b.y + b.h <= r.y + r.h + 0.5;

/** The whole world area shown when `view` is fitted into `area`, including the spare margins. */
export function camera(view: Rect, area: Size): { scale: number; visible: Rect } {
  const scale = Math.min(area.w / view.w, area.h / view.h, MAX_PX / CARD.w);
  const w = area.w / scale;
  const h = area.h / scale;
  return { scale, visible: { x: view.x + view.w / 2 - w / 2, y: view.y + view.h / 2 - h / 2, w, h } };
}

/** Rows of permanents with a row of lands along the bottom, as large as will fit. */
function automatic(items: Item[], area: Size): Pick<Placed, 'at' | 'view'> {
  const others = items.filter((i) => !i.land);
  const lands = items.filter((i) => i.land);
  let view: Rect = { x: 0, y: 0, w: area.w, h: area.h };
  let perRow = [1, 1];
  let total = 0;
  const cols = (w: number, s: Size) => Math.max(1, Math.floor((w - 2 * PAD + GAP) / (s.w + GAP)));
  const height = (n: number, c: number, s: Size) => Math.ceil(n / c) * (s.h + GAP);
  for (let px = MAX_PX; px >= 20; px -= 2) {
    const scale = px / CARD.w;
    view = { x: 0, y: 0, w: area.w / scale, h: area.h / scale };
    perRow = [cols(view.w, CARD), cols(view.w, LAND)];
    total = height(others.length, perRow[0], CARD) + height(lands.length, perRow[1], LAND) + 2 * PAD;
    if (total <= view.h && view.w >= CARD.w + 2 * PAD) break;
  }
  const at = new Map<string, Point>();
  const rows = (list: Item[], c: number, s: Size, top: number) => list.forEach((item, i) => {
    const row = Math.floor(i / c);
    const inRow = Math.min(c, list.length - row * c);
    const left = (view.w - (inRow * (s.w + GAP) - GAP)) / 2;
    at.set(keyOf(item), { x: left + (i % c) * (s.w + GAP), y: top + row * (s.h + GAP) });
  });
  rows(others, perRow[0], CARD, PAD + (view.h - total) / 2);
  rows(lands, perRow[1], LAND, view.h - PAD - height(lands.length, perRow[1], LAND) + GAP);
  return { at, view };
}

/** The tightest view that shows every card. */
export function fitView(items: Item[], at: Map<string, Point>, area: Size): Rect {
  const boxes = items.map((i) => boxOf(i, at.get(keyOf(i))!));
  if (!boxes.length) return { x: 0, y: 0, w: area.w, h: area.h };
  const x = Math.min(...boxes.map((b) => b.x)) - PAD;
  const y = Math.min(...boxes.map((b) => b.y)) - PAD;
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) + PAD - x, h: Math.max(...boxes.map((b) => b.y + b.h)) + PAD - y };
}

/** The free place nearest to `anchor`, or null when the area is full. */
function openSpot(area: Rect, s: Size, anchor: Point, taken: Rect[]): Point | null {
  const free = (p: Point) => contains(area, { ...p, ...s }) && !taken.some((t) => overlaps({ ...p, ...s }, t, 4));
  if (free(anchor)) return anchor;
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (let y = area.y + PAD; y + s.h <= area.y + area.h; y += 8) {
    for (let x = area.x + PAD; x + s.w <= area.x + area.w; x += 8) {
      const d = (x - anchor.x) ** 2 + (y - anchor.y) ** 2;
      if (d < bestDistance && free({ x, y })) { best = { x, y }; bestDistance = d; }
    }
  }
  return best;
}

/** Places every item. Until something is arranged by hand, the board simply tidies itself. */
export function place(saved: Saved, items: Item[], area: Size): Placed {
  if (!saved.manual) return { ...automatic(items, area), saved };
  const pos = { ...saved.pos };
  const at = new Map<string, Point>();
  const waiting: { item: Item; anchor: Point | null }[] = [];
  const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 12 && Math.abs(a.y - b.y) < 12;
  for (const item of items) {
    const remembered = item.members.map((m) => pos[m]).filter((p): p is Point => !!p);
    // A pile that just split remembers the spot its other half still occupies.
    const spot = remembered.find((p) => ![...at.values()].some((q) => same(p, q)));
    if (spot) at.set(keyOf(item), spot);
    else waiting.push({ item, anchor: remembered[0] ?? null });
  }
  const placedItems = items.filter((i) => at.has(keyOf(i)));
  let view = saved.view ?? fitView(placedItems, at, area);
  for (const { item, anchor } of waiting) {
    const s = sizeOf(item);
    const shown = camera(view, area).visible;
    const target = item.attachedTo ? placedItems.find((i) => i.members.includes(item.attachedTo)) : undefined;
    const land = item.land ? placedItems.findLast((i) => i.land) : undefined;
    const near = target ?? land;
    const wish = anchor ?? (near
      ? { x: at.get(keyOf(near))!.x + sizeOf(near).w + GAP, y: at.get(keyOf(near))!.y }
      : { x: shown.x + shown.w / 2 - s.w / 2, y: item.land ? shown.y + shown.h - s.h - PAD : shown.y + PAD });
    const taken = placedItems.map((i) => boxOf(i, at.get(keyOf(i))!));
    let room = shown;
    let spot = openSpot(room, s, wish, taken);
    while (!spot) {
      room = { x: room.x - room.w * 0.06, y: room.y, w: room.w * 1.12, h: room.h * 1.12 };
      spot = openSpot(room, s, wish, taken);
    }
    if (room !== shown) view = room;
    at.set(keyOf(item), spot);
    placedItems.push(item);
  }
  // Never leave a card off screen, for example after moving to a differently shaped iPad.
  const shown = camera(view, area).visible;
  if (items.some((i) => !contains(shown, boxOf(i, at.get(keyOf(i))!)))) view = fitView(items, at, area);
  let changed = view !== saved.view;
  for (const item of items) for (const m of item.members) if (!pos[m]) { pos[m] = at.get(keyOf(item))!; changed = true; }
  // The first member speaks for the pile next time.
  for (const item of items) {
    const p = at.get(keyOf(item))!;
    if (pos[keyOf(item)] !== p) { pos[keyOf(item)] = p; changed = true; }
  }
  return { at, view, saved: changed ? { v: 1, manual: true, pos: prune(pos, items), view } : saved };
}

function prune(pos: Record<string, Point>, items: Item[]) {
  const entries = Object.entries(pos);
  if (entries.length <= KEEP) return pos;
  const live = new Set(items.flatMap((i) => i.members));
  // Older cards stay for a while, so that undo puts them back where they were.
  return Object.fromEntries(entries.filter(([id], n) => live.has(id) || n >= entries.length - KEEP / 2));
}

/** Drops a card at a new place, bringing along whatever is attached to it. */
export function moveItem(now: Placed, items: Item[], key: string, by: Point, area: Size): Saved {
  const pos = { ...now.saved.pos };
  const { visible } = camera(now.view, area);
  for (const item of items) {
    const p = now.at.get(keyOf(item))!;
    const moved = movesWith(items, key).has(keyOf(item));
    const s = sizeOf(item);
    const q = moved
      ? { x: Math.max(visible.x, Math.min(visible.x + visible.w - s.w, p.x + by.x)), y: Math.max(visible.y, Math.min(visible.y + visible.h - s.h, p.y + by.y)) }
      : p;
    // Everything keeps its place from now on, not only the card that moved.
    if (moved || !now.saved.manual) for (const m of item.members) pos[m] = q;
  }
  return { v: 1, manual: true, pos, view: now.saved.manual ? now.saved.view ?? now.view : now.view };
}
export function movesWith(items: Item[], key: string): Set<string> {
  const out = new Set([key]);
  const members = new Set(items.find((i) => keyOf(i) === key)?.members);
  for (const i of items) if (members.has(i.attachedTo)) out.add(keyOf(i));
  return out;
}

const PREFIX = 'boardcast-layout:';
export function loadLayout(room: string): Saved {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX) && k !== PREFIX + room) localStorage.removeItem(k);
    const s = JSON.parse(localStorage.getItem(PREFIX + room) ?? 'null') as Saved | null;
    if (s?.v === 1) return s;
  } catch { /* storage is off or damaged: start tidy */ }
  return emptyLayout();
}
export function saveLayout(room: string, s: Saved) {
  try { localStorage.setItem(PREFIX + room, JSON.stringify(s)); } catch { /* the layout just won't survive a reload */ }
}
