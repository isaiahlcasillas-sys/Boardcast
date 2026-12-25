import { expect, it } from 'vitest';
import { camera, emptyLayout, fitView, keyOf, moveItem, place, sizeOf, type Item, type Placed } from '../src/board/layout.ts';

const area = { w: 900, h: 680 };
const card = (id: string, more: Partial<Item> = {}): Item => ({ members: [id], land: false, attachedTo: '', ...more });
const boxes = (p: Placed, items: Item[]) => items.map((i) => ({ ...p.at.get(keyOf(i))!, ...sizeOf(i) }));
const check = (p: Placed, items: Item[]) => {
  const { visible: v } = camera(p.view, area);
  const all = boxes(p, items);
  for (const b of all) {
    expect(b.x >= v.x - 1 && b.y >= v.y - 1 && b.x + b.w <= v.x + v.w + 1 && b.y + b.h <= v.y + v.h + 1).toBe(true);
  }
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)));
};
const many = (n: number) => Array.from({ length: n }, (_, i) => card(`c${i}`, { land: i % 3 === 0 }));

it.each([1, 7, 30, 70])('tidies %i cards without overlap', (n) => {
  const items = many(n);
  check(place(emptyLayout(), items, area), items);
});

it('keeps an arranged card in place and finds room for new ones', () => {
  let items = many(9);
  let now = place(emptyLayout(), items, area);
  now = place(moveItem(now, items, 'c4', { x: 0, y: 30 }, area), items, area);
  const before = new Map(now.at);
  items = [...items, ...Array.from({ length: 25 }, (_, i) => card(`new${i}`))];
  now = place(now.saved, items, area);
  for (const [k, p] of before) expect(now.at.get(k)).toEqual(p);
  expect(camera(now.view, area).scale).toBeGreaterThan(0.3);
  // A second pass with the saved result changes nothing, so reloads are stable.
  const again = place(JSON.parse(JSON.stringify(now.saved)), items, area);
  expect([...again.at]).toEqual([...now.at]);
});

it('splits a pile next to where it was, and puts it back together', () => {
  const pile = (...members: string[]) => ({ members, land: true, attachedTo: '' });
  const whole = [pile('a', 'b', 'c'), card('x')];
  let now = place(emptyLayout(), whole, area);
  now = place(moveItem(now, whole, 'a', { x: 20, y: -40 }, area), whole, area);
  const home = now.at.get('a')!;
  const split = [pile('a', 'b'), pile('c'), card('x')];
  now = place(now.saved, split, area);
  expect(now.at.get('a')).toEqual(home);
  expect(Math.hypot(now.at.get('c')!.x - home.x, now.at.get('c')!.y - home.y)).toBeLessThan(200);
  expect(place(now.saved, whole, area).at.get('a')).toEqual(home);
});

it('moves an Aura along with its target, and puts a new one beside it', () => {
  const items = [card('target'), card('other')];
  let now = place(emptyLayout(), items, area);
  now = place(moveItem(now, items, 'target', { x: -20, y: 10 }, area), items, area);
  const withAura = [...items, card('aura', { attachedTo: 'target' })];
  now = place(now.saved, withAura, area);
  const gap = now.at.get('aura')!.x - now.at.get('target')!.x;
  const y = now.at.get('target')!.y;
  now = place(moveItem(now, withAura, 'target', { x: 0, y: -15 }, area), withAura, area);
  expect(now.at.get('aura')!.x - now.at.get('target')!.x).toBe(gap);
  expect(now.at.get('target')!.y).toBeCloseTo(y - 15);
});

it('shows every card on a differently shaped screen', () => {
  const items = many(8);
  let now = place(emptyLayout(), items, area);
  now = place(moveItem(now, items, 'c1', { x: 500, y: 500 }, area), items, area);
  for (const other of [{ w: 700, h: 900 }, { w: 1200, h: 600 }]) {
    const p = place(now.saved, items, other);
    const { visible: v } = camera(p.view, other);
    for (const b of boxes(p, items)) expect(b.x >= v.x - 1 && b.y >= v.y - 1 && b.x + b.w <= v.x + v.w + 1 && b.y + b.h <= v.y + v.h + 1).toBe(true);
  }
  expect(fitView(items, now.at, area).w).toBeGreaterThan(0);
});
