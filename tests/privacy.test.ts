import { describe, expect, it } from 'vitest';
import { isPublicSnapshot, type PublicCard } from '../shared/snapshot.ts';
import * as e from '../src/game/engine.ts';
import { newReveal, project } from '../src/game/project.ts';
import { newId } from '../src/game/random.ts';
import { find, game } from './helpers.ts';

describe('public projection', () => {
  it('sends nothing but counts for the hand and library', () => {
    const g = game();
    const s = project(g, [], 1);
    const wire = JSON.stringify(s);
    expect(isPublicSnapshot(s)).toBe(true);
    expect([s.handCount, s.libraryCount]).toEqual([7, 27]);
    for (const name of ['Sol Ring', 'Forest', 'Counterspell', 'Pacifism', 'Elspeth']) expect(wire).not.toContain(name);
    for (const iid of [...g.zones.hand, ...g.zones.library]) {
      expect(wire).not.toContain(iid);
      expect(wire).not.toContain(g.cards[iid].pub);
    }
  });

  it.each(['exile', 'battlefield', 'pending'] as const)('describes a face-down card in %s generically', (zone) => {
    const g = game();
    const ring = find(g, 'Sol Ring');
    e.move(g, [ring], { zone, faceDown: true });
    const s = project(g, [], 1);
    const c = s[zone][0];
    expect(Object.keys(c).sort()).toEqual(['attachedTo', 'counters', 'entered', 'hidden', 'id', 'label', 'note', 'tapped']);
    expect(JSON.stringify(s)).not.toMatch(/Sol Ring|SolRing|Artifact/);
    expect(JSON.stringify(s)).not.toContain(ring);
    expect(isPublicSnapshot(s)).toBe(true);
  });

  it('does not mark a face-down commander, copy, or attachment target', () => {
    const g = game();
    const [cmd, aura] = [find(g, 'Partner'), find(g, 'Pacifism')];
    e.move(g, [cmd], { zone: 'battlefield', faceDown: true });
    e.move(g, [aura], { zone: 'battlefield' });
    e.attach(g, [aura], cmd);
    const s = project(g, [], 1);
    expect(JSON.stringify(s.battlefield)).not.toMatch(/Partner|commander/);
    expect(s.battlefield[1].attachedTo).toBe(s.battlefield[0].id);
  });

  it('gives a card a new display ID whenever it is hidden or moved', () => {
    const g = game();
    const ring = find(g, 'Sol Ring');
    const ids = new Set<string>();
    e.move(g, [ring], { zone: 'battlefield' }); ids.add(g.cards[ring].pub);
    e.move(g, [ring], { zone: 'hand' }); ids.add(g.cards[ring].pub);
    e.move(g, [ring], { zone: 'exile', faceDown: true }); ids.add(g.cards[ring].pub);
    e.setFaceDown(g, [ring], false); ids.add(g.cards[ring].pub);
    expect(ids.size).toBe(4);
  });

  it('shows a reveal without linking it to the card, and drops it when ended', () => {
    const g = game();
    const ring = find(g, 'Sol Ring');
    const r = newReveal(g, ring, 'library', newId());
    const s = project(g, [r], 1);
    expect(s.reveals[0]).toMatchObject({ from: 'library', card: { name: 'Sol Ring' } });
    expect(JSON.stringify(s)).not.toContain(ring);
    expect(JSON.stringify(s)).not.toContain(g.cards[ring].pub);
    expect(isPublicSnapshot(s)).toBe(true);
    expect(JSON.stringify(project(g, [], 2))).not.toContain('Sol Ring');
  });

  it('sends grouped token quantities', () => {
    const g = game();
    e.createTokens(g, e.TOKEN_PRESETS[0], 4);
    expect(project(g, [], 1).battlefield[0]).toMatchObject({ name: 'Treasure', count: 4, tag: 'token' });
  });
});

describe('snapshot validation', () => {
  const base = () => { const g = game(); e.move(g, [find(g, 'Sol Ring')], { zone: 'exile', faceDown: true }); return project(g, [], 1); };
  const broken: [string, (s: ReturnType<typeof base>) => unknown][] = [
    ['an extra top-level field', (s) => ({ ...s, hand: ['Sol Ring'] })],
    ['a name on a hidden card', (s) => ({ ...s, exile: [{ ...s.exile[0], name: 'Sol Ring' }] as unknown as PublicCard[] })],
    ['a custom label on a hidden card', (s) => ({ ...s, exile: [{ ...s.exile[0], label: 'Sol Ring' }] as unknown as PublicCard[] })],
    ['a missing field', ({ life: _life, ...s }) => s],
    ['a foreign image', (s) => ({ ...s, command: [{ ...s.command[0], image: 'https://evil.example/x.png' }] as PublicCard[] })],
    ['a fractional revision', (s) => ({ ...s, revision: 1.5 })],
    ['null', () => null],
  ];
  it.each(broken)('rejects %s', (_name, change) => {
    expect(isPublicSnapshot(base())).toBe(true);
    expect(isPublicSnapshot(change(base()))).toBe(false);
  });
});
