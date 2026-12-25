import { describe, expect, it } from 'vitest';
import * as e from '../src/game/engine.ts';
import { shuffled } from '../src/game/random.ts';
import { asksForTarget } from '../src/phone/Attach.tsx';
import { deck, find, game } from './helpers.ts';

describe('setup and mulligans', () => {
  it('starts with commanders in the command zone, seven cards, and unique instances', () => {
    const g = game();
    expect(g.zones.command).toHaveLength(2);
    expect(g.zones.hand).toHaveLength(7);
    expect(g.zones.library).toHaveLength(34 - 7);
    expect(Object.keys(g.cards)).toHaveLength(36);
    expect(new Set(Object.values(g.cards).map((c) => c.pub)).size).toBe(36);
  });
  it('shuffles without losing cards and reaches every position', () => {
    expect(shuffled([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
    const seen = new Set(Array.from({ length: 400 }, () => shuffled([1, 2, 3]).join('')));
    expect(seen.size).toBe(6);
  });
  it('gives a free first mulligan, then bottoms in the chosen order', () => {
    const g = game();
    e.mulligan(g);
    expect([g.toBottom, g.zones.hand.length]).toEqual([0, 7]);
    e.mulligan(g); e.mulligan(g);
    expect([g.toBottom, g.zones.hand.length]).toEqual([2, 7]);
    e.keep(g);
    expect(g.phase).toBe('bottom');
    const [a, b] = g.zones.hand;
    e.bottomOpening(g, [b, a]);
    expect(g.zones.library.slice(-2)).toEqual([b, a]);
    expect([g.zones.hand.length, g.phase]).toEqual([5, 'playing']);
  });
  it('goes straight to playing after no mulligans or the free one', () => {
    const g = game();
    e.mulligan(g); e.keep(g);
    expect(g.phase).toBe('playing');
  });
});

describe('commander tax', () => {
  it('counts casts from the command zone only, separately per commander', () => {
    const g = game();
    const [a, b] = [find(g, 'Eriette'), find(g, 'Partner')];
    e.cast(g, [a]);
    expect([e.zoneOf(g, a), e.taxFor(g, a)]).toEqual(['pending', 2]);
    e.move(g, [a], { zone: 'command' }); // countered
    expect(e.taxFor(g, a)).toBe(2);
    e.cast(g, [a]);
    expect([e.taxFor(g, a), e.taxFor(g, b)]).toEqual([4, 0]);
    e.move(g, [a], { zone: 'hand' });
    e.cast(g, [a]);
    expect(e.taxFor(g, a)).toBe(4);
  });
  it('does not reroute a commander from the graveyard', () => {
    const g = game();
    const a = find(g, 'Eriette');
    e.move(g, [a], { zone: 'battlefield' });
    e.move(g, [a], { zone: 'graveyard' });
    expect(g.zones.graveyard).toEqual([a]);
  });
});

describe('moving cards', () => {
  it('keeps selection order on the top and bottom of the library', () => {
    const g = game();
    const [a, b, c, d] = g.zones.hand;
    e.move(g, [b, a], { zone: 'library', at: 'top' });
    e.move(g, [d, c], { zone: 'library', at: 'bottom' });
    expect(g.zones.library.slice(0, 2)).toEqual([b, a]);
    expect(g.zones.library.slice(-2)).toEqual([d, c]);
  });
  it('reorders only the looked-at cards', () => {
    const g = game();
    const before = [...g.zones.library];
    e.reorderTop(g, [before[2], before[0], before[1]]);
    expect(g.zones.library).toEqual([before[2], before[0], before[1], ...before.slice(3)]);
  });
  it('clears tapped, counters, notes and attachments on a zone change', () => {
    const g = game();
    const [ring, aura] = [find(g, 'Sol Ring'), find(g, 'Pacifism')];
    e.move(g, [ring, aura], { zone: 'battlefield', tapped: true });
    expect(g.cards[ring].tapped).toBe(true);
    e.addCounters(g, [ring], 'charge', 2);
    e.attach(g, [aura], ring);
    e.move(g, [ring], { zone: 'hand' });
    expect(g.cards[ring]).toMatchObject({ tapped: false, counters: {}, note: '' });
    expect(g.cards[aura].attachedTo).toBe('');
  });
  it('resolves permanents to the battlefield, other spells to the graveyard, and gives planeswalkers loyalty', () => {
    const g = game();
    const [ring, spell, pw] = ['Sol Ring', 'Counterspell', 'Elspeth'].map((n) => find(g, n));
    e.cast(g, [ring, spell, pw]);
    expect([ring, spell, pw].map((i) => e.usualZone(g, i))).toEqual(['battlefield', 'graveyard', 'battlefield']);
    e.move(g, [spell], { zone: e.usualZone(g, spell) });
    expect([g.zones.graveyard, g.zones.battlefield]).toEqual([[spell], []]);
    e.move(g, [pw], { zone: 'battlefield' });
    expect(g.cards[pw].counters).toEqual({ loyalty: 4 });
  });
  it('draws no more than the library holds', () => {
    const g = game();
    e.draw(g, 500);
    expect([g.zones.library.length, g.zones.hand.length]).toEqual([0, 34]);
  });
});

describe('attaching', () => {
  it('knows which face-up cards attach, and lets the target leave', () => {
    const g = game();
    const [aura, ring] = [find(g, 'Pacifism'), find(g, 'Sol Ring')];
    e.move(g, [aura, ring], { zone: 'battlefield' });
    expect([e.isAttachable(g, aura), e.isAttachable(g, ring)]).toEqual([true, false]);
    g.defs[g.cards[ring].def].faces[0].typeLine = 'Artifact — Equipment';
    expect(e.isAttachable(g, ring)).toBe(true);
    // An Aura may go on the artifact, but Equipment waits for a creature.
    expect([asksForTarget(g, aura), asksForTarget(g, ring)]).toEqual([true, false]);
    const creature = find(g, 'Eriette');
    e.move(g, [creature], { zone: 'battlefield' });
    expect(asksForTarget(g, ring)).toBe(true);
    e.attach(g, [ring], creature);
    expect(asksForTarget(g, ring)).toBe(false);
    e.move(g, [creature], { zone: 'graveyard' });
    expect([g.cards[ring].attachedTo, g.zones.battlefield.includes(ring)]).toEqual(['', true]);
    e.setFaceDown(g, [aura], true);
    expect(e.isAttachable(g, aura)).toBe(false);
  });
});

describe('tokens', () => {
  it('groups identical tokens and splits off the affected ones', () => {
    const g = game();
    e.createTokens(g, { name: 'Soldier', typeLine: 'Token Creature — Soldier', pt: '1/1' }, 5);
    expect(e.groupCards(g, g.zones.battlefield).map((x) => x.length)).toEqual([5]);
    e.setTapped(g, g.zones.battlefield.slice(-2), true);
    expect(e.groupCards(g, g.zones.battlefield).map((x) => x.length)).toEqual([3, 2]);
    e.addCounters(g, [g.zones.battlefield[0]], '+1/+1', 1);
    expect(e.groupCards(g, g.zones.battlefield).map((x) => x.length)).toEqual([1, 2, 2]);
  });
  it('removes tokens and copies that leave play', () => {
    const g = game();
    const ring = find(g, 'Sol Ring');
    e.move(g, [ring], { zone: 'battlefield' });
    e.createCopies(g, ring, 1);
    const copy = g.zones.battlefield[1];
    e.move(g, [copy, ring], { zone: 'graveyard' });
    expect(g.zones.graveyard).toEqual([ring]);
    expect(g.cards[copy]).toBeUndefined();
  });
  it('never groups nonland cards or face-down cards', () => {
    const g = game();
    const forests = [0, 1].map((n) => find(g, 'Forest', n));
    e.move(g, forests, { zone: 'battlefield', faceDown: true });
    expect(e.groupCards(g, g.zones.battlefield)).toHaveLength(2);
  });
  it('uses the test deck as given', () => { expect(deck.reduce((n, d) => n + d.qty, 0)).toBe(36); });
});
