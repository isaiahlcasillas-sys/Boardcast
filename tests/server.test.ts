import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import type { PublicSnapshot } from '../shared/snapshot.ts';
import { Poller, type BoardView } from '../src/board/poll.ts';
import { project } from '../src/game/project.ts';
import type { Pairing } from '../src/game/types.ts';
import { Syncer, type SyncStatus } from '../src/phone/sync.ts';
import { game } from './helpers.ts';

let server: Server;
let base: string;
const listen = () => new Promise<void>((done) => {
  server = createApp().app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; done(); });
});
const close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
beforeEach(listen);
afterEach(close);

const call = async (method: string, path: string, token = '', body?: unknown) => {
  const res = await fetch(base + path, {
    method, headers: { ...(token && { Authorization: `Bearer ${token}` }), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const create = async () => (await call('POST', '/api/rooms')).body as Pairing;
const snap = (revision: number) => project(game(), [], revision);

it('lets the controller write and the viewer read', async () => {
  const p = await create();
  expect(p.viewer).not.toBe(p.controller);
  expect((await call('PUT', `/api/rooms/${p.id}/board`, p.controller, snap(1))).status).toBe(200);
  expect((await call('GET', `/api/rooms/${p.id}/board`, p.viewer)).body.snapshot.revision).toBe(1);
});

it('rejects every write with the viewer credential, and reads with the controller credential', async () => {
  const p = await create();
  const other = await create();
  await call('PUT', `/api/rooms/${p.id}/board`, p.controller, snap(1));
  for (const token of ['', p.viewer, other.controller]) {
    expect((await call('PUT', `/api/rooms/${p.id}/board`, token, snap(9))).status).toBe(403);
    expect((await call('POST', `/api/rooms/${p.id}/restore`, token, { viewer: p.viewer })).status).toBe(403);
    expect((await call('POST', `/api/rooms/${p.id}/heartbeat`, token)).status).toBe(403);
    expect((await call('DELETE', `/api/rooms/${p.id}`, token)).status).toBe(403);
  }
  for (const token of ['', p.controller, other.viewer]) expect((await call('GET', `/api/rooms/${p.id}/board`, token)).status).toBe(403);
  expect((await call('GET', `/api/rooms/${p.id}/board`, p.viewer)).body.revision).toBe(1);
});

it('does not let someone holding the board link claim the room after a restart', async () => {
  const p = await create();
  await close();
  await listen();
  const attacker = await create();
  for (const token of [p.viewer, attacker.controller]) expect((await call('POST', `/api/rooms/${p.id}/restore`, token, { viewer: p.viewer })).status).toBe(403);
  expect((await call('POST', `/api/rooms/${p.id}/restore`, p.controller, { viewer: p.viewer })).status).toBe(200);
});

it('ignores a delayed older snapshot and accepts a retry', async () => {
  const p = await create();
  const path = `/api/rooms/${p.id}/board`;
  await call('PUT', path, p.controller, snap(5));
  expect(await call('PUT', path, p.controller, snap(4))).toEqual({ status: 409, body: { error: 'stale', revision: 5 } });
  expect((await call('PUT', path, p.controller, snap(5))).status).toBe(200);
  expect((await call('GET', path, p.viewer)).body.snapshot.revision).toBe(5);
});

it('refuses private data without echoing or logging it', async () => {
  const log = vi.spyOn(console, 'error');
  const p = await create();
  const bad = await call('PUT', `/api/rooms/${p.id}/board`, p.controller, { ...snap(1), library: ['Secret Card'] });
  expect(bad).toEqual({ status: 400, body: { error: 'invalid_snapshot' } });
  const res = await fetch(`${base}/api/rooms/${p.id}/board`, { method: 'PUT', headers: { Authorization: `Bearer ${p.controller}`, 'Content-Type': 'application/json' }, body: '{"Secret Card' });
  expect(res.status).toBe(400);
  expect(await res.text()).not.toContain('Secret');
  expect(log).not.toHaveBeenCalled();
});

it('sends security headers and answers the health check', async () => {
  const res = await fetch(`${base}/api/health`);
  expect([res.status, res.headers.get('referrer-policy'), res.headers.get('cache-control')]).toEqual([200, 'no-referrer', 'no-store']);
});

function phone(fetcher: typeof fetch) {
  const state = { pairing: null as Pairing | null, snapshot: snap(1) as PublicSnapshot, seen: [] as SyncStatus[] };
  const sync = new Syncer({
    pairing: () => state.pairing, setPairing: (p) => { state.pairing = p; }, snapshot: () => state.snapshot,
    raiseRevision: (r) => { state.snapshot = { ...state.snapshot, revision: r + 1 }; }, onStatus: (s) => { state.seen.push(s); },
  }, fetcher);
  return { state, sync };
}
const relative: typeof fetch = (url, init) => fetch(base + url, init);
const until = (ok: () => boolean, timeout = 9000) => vi.waitFor(() => { if (!ok()) throw new Error('not yet'); }, { timeout, interval: 20 });

it('restores the same pairing after the server restarts, and the open board recovers', async () => {
  const { state, sync } = phone(relative);
  sync.kick();
  await until(() => state.seen.at(-1) === 'synced');
  const pairing = { ...state.pairing! };
  const views: BoardView[] = [];
  const board = new Poller(pairing, (v) => views.push(v), relative);
  void board.now();
  await until(() => views.at(-1)?.status === 'live');

  await close();
  await listen();
  await board.now();
  expect(views.at(-1)).toMatchObject({ status: 'waiting', snapshot: { revision: 1 } });
  state.snapshot = { ...state.snapshot, revision: 2, life: 33 };
  sync.kick();
  await until(() => views.at(-1)?.snapshot?.life === 33);
  expect(views.at(-1)!.quiet).toBe(true);
  state.snapshot = { ...state.snapshot, revision: 3, life: 32 };
  sync.kick();
  await until(() => views.at(-1)?.snapshot?.life === 32);
  expect(views.at(-1)!.quiet).toBe(false);
  expect(state.seen).toContain('restoring');
  expect(state.pairing).toEqual(pairing);
  board.stop(); sync.stop();
});

it('keeps only the newest state while offline and publishes it on reconnect', async () => {
  let online = false;
  const bodies: number[] = [];
  const { state, sync } = phone(async (url, init) => {
    if (!online) throw new TypeError('offline');
    if (init?.method === 'PUT') bodies.push(JSON.parse(init.body as string).revision);
    return relative(url, init);
  });
  sync.kick();
  await until(() => state.seen.at(-1) === 'offline');
  for (const revision of [2, 3, 4]) { state.snapshot = { ...state.snapshot, revision }; sync.kick(); }
  online = true;
  sync.kick();
  await until(() => state.seen.at(-1) === 'synced');
  expect(bodies).toEqual([4]);
  sync.stop();
});

it('catches up when the server is ahead of a phone that lost its last save', async () => {
  const { state, sync } = phone(relative);
  state.pairing = await create();
  await call('PUT', `/api/rooms/${state.pairing.id}/board`, state.pairing.controller, snap(10));
  state.snapshot = { ...state.snapshot, revision: 8, life: 12 };
  sync.kick();
  await until(() => state.seen.at(-1) === 'synced');
  expect((await call('GET', `/api/rooms/${state.pairing.id}/board`, state.pairing.viewer)).body.snapshot).toMatchObject({ revision: 11, life: 12 });
  sync.stop();
});
