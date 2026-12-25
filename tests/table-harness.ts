import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import * as e from '../src/game/engine.ts';
import type { Pairing } from '../src/game/types.ts';
import { Store } from '../src/phone/store.ts';
import { deck, find } from './helpers.ts';

/** A real server, a real phone store, and the iPad's connection to them. */
const realFetch = globalThis.fetch;
let server: Server;
let base: string;
export let phone: Store;
let phoneNet: (url: string, go: () => Promise<Response>) => Promise<Response>;
export const ipad: typeof fetch = (url, init) => realFetch(base + url, init);
export const listen = () => new Promise<void>((done) => {
  server = createApp().app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; done(); });
});
export const close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
export const until = (ok: () => boolean) => vi.waitFor(() => { if (!ok()) throw new Error('not yet'); }, { timeout: 9000, interval: 10 });
export const g = () => phone.view.session.game!;
export const pair = () => phone.view.session.pairing as Required<Pairing>;
export const pub = (iid: string) => g().cards[iid].pub;
export const post = async (path: string, token: string, body: unknown, method = 'POST') => {
  const res = await ipad(`/api/rooms/${pair().id}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
export const board = async () => (await ipad(`/api/rooms/${pair().id}/board`, { headers: { Authorization: `Bearer ${pair().viewer}` } })).json();

export let ring: string;
export let forests: string[];
beforeEach(async () => {
  await listen();
  phoneNet = (_url, go) => go();
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => phoneNet(url, () => realFetch(base + url, init)));
  phone = new Store();
  phone.newGame(deck);
  phone.act('keep', e.keep);
  ring = find(g(), 'Sol Ring');
  forests = [0, 1, 2].map((n) => find(g(), 'Forest', n));
  phone.act('setup', (d) => e.move(d, [ring, ...forests], { zone: 'battlefield' }));
  await until(() => phone.view.status === 'synced');
  phone.setTableControls(true);
  await vi.waitFor(async () => expect((await post('/actions', pair().table, {})).status).toBe(400), { timeout: 5000 });
});
afterEach(async () => { phone.sync.stop(); phone.view.superseded = true; phone.inbox.kick(); await close(); vi.unstubAllGlobals(); });

/** Lets a test cut or slow down the phone's connection. */
export const setPhoneNet = (f: typeof phoneNet) => { phoneNet = f; };
