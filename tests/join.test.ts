import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';

const [secret, other, viewer, table] = ['s', 'o', 'v', 't'].map((c) => c.repeat(43));
const link = `#${'r'.repeat(22)}.${viewer}.${table}`;
let server: Server;
let base: string;
beforeEach(() => new Promise<void>((done) => { server = createApp().app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/join`; done(); }); }));
afterEach(() => { vi.useRealTimers(); server.close(); });
const put = (s: string, body: unknown) => fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${s}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
const get = async (s: string) => { const r = await fetch(base, { headers: { Authorization: `Bearer ${s}` } }); return r.ok ? (await r.json()).link : r.status; };

it('hands the link only to the board that showed the code', async () => {
  expect(await get(secret)).toBeNull();
  expect(await put(secret, { link })).toBe(200);
  expect(await get(other)).toBeNull();
  expect(await get('short')).toBe(403);
  expect(await get(secret)).toBe(link);
});
it('forgets the link soon after it is collected, or if nobody collects it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await put(secret, { link }); await put(other, { link });
  await get(secret);
  vi.setSystemTime(Date.now() + 11_000);
  expect(await get(secret)).toBeNull();
  vi.setSystemTime(Date.now() + 121_000);
  expect(await get(other)).toBeNull();
});
it('accepts nothing but a board link', async () => {
  for (const bad of ['', 'https://evil.example', `${link}.${table}`, null, { a: 1 }]) expect(await put(secret, { link: bad })).toBe(400);
});
