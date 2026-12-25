import { expect, it, vi } from 'vitest';
import { isTableAction } from '../shared/actions.ts';
import { sendAction } from '../src/board/table.ts';
import * as e from '../src/game/engine.ts';
import { newId } from '../src/game/random.ts';
import { board, close, forests, g, ipad, listen, pair, phone, post, pub, ring } from './table-harness.ts';

it('taps several lands together, confirms quickly, and undoes them as one action', async () => {
  const started = Date.now();
  expect(await sendAction(pair().id, pair().table, { type: 'tap', cards: forests.map(pub), tapped: true }, ipad)).toEqual({ status: 'applied' });
  expect(Date.now() - started).toBeLessThan(1000);
  expect(forests.every((i) => g().cards[i].tapped)).toBe(true);
  expect((await board()).snapshot.battlefield.find((c: { name: string }) => c.name === 'Forest')).toMatchObject({ tapped: true, count: 3 });
  phone.undo();
  expect(forests.some((i) => g().cards[i].tapped)).toBe(false);
});

it('applies a repeated counter request once, even after the server forgets it', async () => {
  const action = { id: newId(), type: 'counter', cards: [pub(ring)], name: 'charge', delta: 1 };
  const twice = await Promise.all([1, 2].map(() => post('/actions', pair().table, { action, ageMs: 0 })));
  expect(twice.map((r) => r.body.status)).toEqual(['applied', 'applied']);
  await close();
  await listen();
  phone.connect();
  await vi.waitFor(async () => expect((await post('/actions', pair().table, { action, ageMs: 0 })).body.status).toBe('applied'), { timeout: 4000 });
  expect(g().cards[ring].counters).toEqual({ charge: 1 });
});

it('changes nothing when any of the cards has moved', async () => {
  const cards = [pub(forests[0]), pub(ring)];
  phone.act('bounce', (d) => e.move(d, [ring], { zone: 'hand' }));
  expect(await sendAction(pair().id, pair().table, { type: 'tap', cards, tapped: true }, ipad)).toEqual({ status: 'rejected', reason: 'moved' });
  expect(g().cards[forests[0]].tapped).toBe(false);
});

it('limits the table credential to battlefield actions, and turning it off revokes it', async () => {
  const { table, viewer, controller } = pair();
  const action = { id: newId(), type: 'untapAll' };
  for (const token of [viewer, controller, '']) expect((await post('/actions', token, { action, ageMs: 0 })).status).toBe(403);
  for (const [path, method] of [['/board', 'PUT'], ['/heartbeat', 'POST'], ['/restore', 'POST'], ['/table', 'PUT'], ['/actions/next', 'POST'], ['', 'DELETE']]) {
    expect((await post(path, table, { table: '', refused: [] }, method)).status).toBe(403);
  }
  expect((await ipad(`/api/rooms/${pair().id}/board`, { headers: { Authorization: `Bearer ${table}` } })).status).toBe(403);
  phone.setTableControls(false);
  await vi.waitFor(async () => expect((await post('/actions', table, { action, ageMs: 0 })).status).toBe(403));
});

it('accepts only the three battlefield actions', () => {
  const id = newId();
  expect(isTableAction({ id, type: 'tap', cards: [newId()], tapped: true })).toBe(true);
  for (const bad of [{ id, type: 'draw' }, { id, type: 'tap', cards: [], tapped: true }, { id, type: 'untapAll', extra: 1 }, { id, type: 'counter', cards: [newId()], name: 'x', delta: 0 }]) expect(isTableAction(bad)).toBe(false);
});
