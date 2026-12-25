import { describe, expect, it } from 'vitest';
import { isPublicSnapshot } from '../shared/snapshot.ts';
import * as e from '../src/game/engine.ts';
import { project } from '../src/game/project.ts';
import { cascade, discover, untilType } from '../src/phone/Library.tsx';
import { def, find, game } from './helpers.ts';

const stacked = (...names: string[]) => {
  const g = game();
  const all = names.map((n, i) => find(g, n, names.slice(0, i).filter((x) => x === n).length));
  e.move(g, all, { zone: 'library', at: 'top' });
  return { g, all };
};

describe('scry, surveil and the bottom', () => {
  it('keeps some on top in order and sends the rest away in order', () => {
    const { g, all: [a, b, c, d] } = stacked('Sol Ring', 'Pacifism', 'Elspeth', 'Counterspell');
    const rest = g.zones.library.slice(4);
    e.sift(g, [d, a], [c, b], 'bottom');
    expect(g.zones.library).toEqual([d, a, ...rest, c, b]);
    e.sift(g, [a], [d], 'graveyard');
    expect([g.zones.library[0], g.zones.graveyard]).toEqual([a, [d]]);
  });
  it('reorders only the bottom cards', () => {
    const { g } = stacked('Sol Ring');
    const before = [...g.zones.library];
    const [x, y] = before.slice(-2);
    e.reorderBottom(g, [y, x]);
    expect(g.zones.library).toEqual([...before.slice(0, -2), y, x]);
  });
});

describe('mana value', () => {
  const mv = (manaCost: string, type = 'Instant') => e.manaValue(def('X', type, { manaCost }));
  it('reads costs as printed', () => {
    expect([mv(''), mv('{0}'), mv('{12}{G}'), mv('{X}{X}{R}'), mv('{W/U}{B/P}'), mv('{2/W}{2/W}'), mv('{C}{S}')]).toEqual([0, 0, 13, 1, 2, 4, 2]);
  });
  it('adds both halves of a split card, but not an adventure', () => {
    expect(mv('{1}{R} // {1}{U}', 'Instant // Instant')).toBe(4);
    expect(mv('{1}{U}{U} // {1}{U}', 'Creature — Faerie // Instant — Adventure')).toBe(3);
    expect(e.libraryType(def('B', 'Creature — Faerie // Instant — Adventure'))).toBe('Creature — Faerie');
  });
});

describe('revealing until a card', () => {
  it('finds the first fit without moving anything', () => {
    const { g, all } = stacked('Forest', 'Sol Ring', 'Pacifism', 'Elspeth');
    const before = structuredClone(g);
    expect(e.digUntil(g, cascade(2).match)).toEqual({ passed: [all[0]], hit: all[1] });
    expect(e.digUntil(g, untilType('Planeswalker').match)).toEqual({ passed: all.slice(0, 3), hit: all[3] });
    expect(e.digUntil(g, untilType('aura').match).hit).toBe(all[2]);
    expect(e.digUntil(g, untilType('Goblin').match)).toEqual({ passed: g.zones.library, hit: '' });
    expect(g).toEqual(before);
  });
  it('cascades strictly under, discovers up to, and skips lands and text cards', () => {
    const one = def('One', 'Artifact');
    expect([cascade(1).match(one), cascade(2).match(one), discover(1).match(one), discover(0).match(one)]).toEqual([false, true, true, false]);
    expect(cascade(9).match(def('Forest', 'Land', { manaCost: '' }))).toBe(false);
    expect(cascade(9).match({ ...one, textOnly: true })).toBe(false);
  });
  it('puts the found card and the rest where asked', () => {
    const { g, all: [a, b, c] } = stacked('Forest', 'Forest', 'Sol Ring');
    const size = g.zones.library.length;
    e.finishDig(g, { hit: c, hitTo: 'cast', passed: [a, b], restTo: { zone: 'library', at: 'bottom-random' } });
    expect(g.zones.pending).toEqual([c]);
    expect(new Set(g.zones.library.slice(-2))).toEqual(new Set([a, b]));
    expect(g.zones.library).toHaveLength(size - 1);
  });
  it('can send the found card with the rest, or leave the rest on top', () => {
    const one = stacked('Forest', 'Sol Ring');
    e.finishDig(one.g, { hit: one.all[1], hitTo: 'rest', passed: [one.all[0]], restTo: { zone: 'graveyard' } });
    expect(one.g.zones.graveyard).toEqual(one.all);
    const two = stacked('Forest', 'Sol Ring');
    e.finishDig(two.g, { hit: two.all[1], hitTo: { zone: 'hand' }, passed: [two.all[0]], restTo: 'stay' });
    expect(two.g.zones.library[0]).toBe(two.all[0]);
  });
});

describe('top card kept visible', () => {
  it('is sent only when shown to everyone, and only that card', () => {
    const { g } = stacked('Sol Ring', 'Pacifism');
    const quiet = project(g, [], 1);
    expect(quiet.libraryTop).toBeNull();
    expect(JSON.stringify(quiet)).not.toContain('Sol Ring');
    const shown = project(g, [], 1, true, [], true);
    expect(shown.libraryTop?.name).toBe('Sol Ring');
    expect(JSON.stringify(shown)).not.toContain('Pacifism');
    expect(JSON.stringify(shown)).not.toContain(g.zones.library[0]);
    expect([isPublicSnapshot(quiet), isPublicSnapshot(shown)]).toEqual([true, true]);
  });
});
