import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import * as e from '../src/game/engine.ts';
import { loadSession } from '../src/phone/db.ts';
import { Store, type Session } from '../src/phone/store.ts';
import { deck, find } from './helpers.ts';

let s: Store;
const g = () => s.view.session.game!;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  s = new Store();
  s.newGame(deck);
  s.act('keep', e.keep);
});
const undoes = (label: string, recipe: Parameters<Store['act']>[1]) => {
  const before = structuredClone(g());
  s.act(label, recipe);
  expect(g()).not.toEqual(before);
  s.undo();
  expect(g()).toEqual(before);
};

it('undoes every kind of action exactly', () => {
  const ring = find(g(), 'Sol Ring');
  undoes('shuffle', (d) => e.shuffleLibrary(d));
  undoes('draw', (d) => e.draw(d, 3));
  undoes('batch move', (d) => e.move(d, [...d.zones.hand.slice(1, 4), d.zones.library[5]], { zone: 'graveyard' }));
  undoes('tokens', (d) => e.createTokens(d, e.TOKEN_PRESETS[0], 3));
  s.act('play', (d) => e.move(d, [ring], { zone: 'battlefield' }));
  undoes('tap', (d) => e.setTapped(d, [ring], true));
  undoes('counter', (d) => e.addCounters(d, [ring], 'charge', 1));
});

it('undo restores a commander’s zone and cast count', () => {
  const c = find(g(), 'Eriette');
  s.act('cast', (d) => e.cast(d, [c]));
  s.act('countered', (d) => e.move(d, [c], { zone: 'command' }));
  s.act('cast', (d) => e.cast(d, [c]));
  expect(e.taxFor(g(), c)).toBe(4);
  s.undo();
  expect([e.taxFor(g(), c), e.zoneOf(g(), c)]).toEqual([2, 'command']);
  s.undo(); s.undo();
  expect([e.taxFor(g(), c), e.zoneOf(g(), c)]).toEqual([0, 'command']);
});

it('raises the revision on undo', () => {
  const r = s.view.session.revision;
  s.act('draw', (d) => e.draw(d, 1));
  s.undo();
  expect(s.view.session.revision).toBe(r + 2);
});

it('never puts a dismissed reveal back on the board through undo', () => {
  s.reveal([g().zones.hand[0]]);
  s.act('draw', (d) => e.draw(d, 1));
  expect(s.snapshot()!.reveals).toHaveLength(1);
  s.endReveal();
  s.undo();
  expect(s.snapshot()!.reveals).toHaveLength(0);
});

it('merges a burst of life taps into one undo', () => {
  for (let i = 0; i < 7; i++) s.act('life', (d) => { d.life -= 1; }, 'life');
  expect(g().life).toBe(33);
  s.undo();
  expect(g().life).toBe(40);
});

it('restores the exact game and undo history after a reload', async () => {
  s.act('draw', (d) => e.draw(d, 2));
  s.undo();
  await vi.waitFor(async () => expect((await loadSession('current') as Session).revision).toBe(s.view.session.revision));
  const again = new Store();
  await again.load();
  expect(again.view.session.game).toEqual(g());
  expect(again.view.session.history).toEqual(s.view.session.history);
  again.sync.stop();
});
