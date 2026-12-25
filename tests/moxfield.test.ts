import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import { readDeck } from '../server/moxfield.ts';
import { moxfieldId } from '../shared/moxfield.ts';
import { deckLines, loadMoxfield } from '../src/game/moxfield.ts';

const ID = 'oEWXWHM5eEGMmopExLWRCA';
const SECRET = 'Boardcast-approved-test-agent';
const entry = (quantity: number, name: string, set: string, cn: string, more = {}) => ({ quantity, finish: 'nonFoil', card: { name, set, cn, type_line: 'x' }, ...more });
const board = (...cards: ReturnType<typeof entry>[]) => ({ count: cards.length, cards: Object.fromEntries(cards.map((c, i) => [`k${i}`, c])) });
const sample = () => ({
  name: 'Secret Plan', createdByUser: { userName: 'someone' },
  boards: {
    commanders: board(entry(1, 'Thrasios, Triton Hero', 'c16', '46'), entry(1, 'Tymna the Weaver', 'c16', '48')),
    mainboard: board(entry(1, 'Sol Ring', 'CMM', '410'), entry(1, 'Fire // Ice', 'mh2', '290'),
      entry(10, 'Forest', 'one', '276', { printingData: [{ quantity: 4, card: { set: 'one', cn: '276' } }, { quantity: 3, set: 'mh3', cn: '308' }] })),
    sideboard: board(entry(1, 'Negate', 'm20', '69')), maybeboard: board(entry(2, 'Opt', 'xln', '65')),
    tokens: board(entry(1, 'Treasure', 'txln', '7')), somethingNew: board(entry(1, 'Shock', 'm21', '159')),
  },
});

describe('links', () => {
  it.each([`https://moxfield.com/decks/${ID}`, `https://www.moxfield.com/decks/${ID}`, ` http://moxfield.com/decks/${ID}/\n`, `moxfield.com/decks/${ID}?utm_source=share#top`, `https://www.moxfield.com/decks/${ID}/primer`])('accepts %s', (link) => expect(moxfieldId(link)).toBe(ID));
  it.each(['', ID, 'https://moxfield.com/users/me', 'https://moxfield.com/decks/public', `https://evil.example/moxfield.com/decks/${ID}`, `https://moxfield.com.evil.example/decks/${ID}`, `https://api2.moxfield.com/decks/${ID}`, `see https://moxfield.com/decks/${ID}`, `https://moxfield.com/decks/../${ID}`])('refuses %j', (link) => expect(moxfieldId(link)).toBe(''));
});

describe('reading a deck', () => {
  it('keeps quantities and exact printings, including copies with different art', () => {
    const lines = deckLines(readDeck(sample())!);
    expect(lines.filter((l) => l.section === 'commander').map((l) => l.name)).toEqual(['Thrasios, Triton Hero', 'Tymna the Weaver']);
    expect(lines.filter((l) => l.section === 'main').map((l) => [l.qty, l.name, l.set, l.number, l.error])).toEqual([
      [1, 'Sol Ring', 'cmm', '410', ''], [1, 'Fire // Ice', 'mh2', '290', ''],
      [4, 'Forest', 'one', '276', ''], [3, 'Forest', 'mh3', '308', ''], [3, 'Forest', 'one', '276', ''],
    ]);
  });
  it('keeps every other board out of the deck', () => {
    expect(deckLines(readDeck(sample())!).filter((l) => l.section === 'excluded').map((l) => [l.name, l.heading])).toEqual([['Negate', 'Sideboard'], ['Opt', 'Maybeboard'], ['Treasure', 'Tokens'], ['Shock', 'SomethingNew']]);
  });
  it('never changes the count when the printing details do not add up', () => {
    const d = sample();
    d.boards.mainboard = board(entry(2, 'Forest', 'one', '276', { printingData: [{ quantity: 5, set: 'mh3', cn: '308' }] }));
    expect(readDeck(d)!.cards.filter((c) => c.board === 'main')).toMatchObject([{ qty: 2, set: 'one', number: '276' }]);
  });
  it('refuses a deck it cannot read completely', () => {
    const bad = sample();
    (bad.boards.mainboard.cards.k0 as { quantity: unknown }).quantity = 'one';
    for (const v of [bad, null, [], {}, { boards: {} }, { boards: { mainboard: {} } }, { boards: { sideboard: board(entry(1, 'Opt', 'xln', '65')) } }]) expect(readDeck(v)).toBeNull();
  });
});

describe('server', () => {
  let server: Server | undefined;
  afterEach(() => { server?.close(); vi.restoreAllMocks(); });
  const start = async (userAgent: string, reply: () => Promise<Response> | Response) => {
    const upstream = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply());
    const { app, rooms } = createApp({ moxfield: { userAgent, fetcher: upstream as typeof fetch, spacingMs: 0 } });
    await new Promise<void>((done) => { server = app.listen(0, () => done()); });
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    return { upstream, rooms, load: (id = ID) => loadMoxfield(id, (url, init) => fetch(base + url, init)) };
  };

  it('sends the credential to Moxfield only, and returns just the deck', async () => {
    const log = vi.spyOn(console, 'log');
    const { upstream, rooms, load } = await start(SECRET, () => Response.json(sample()));
    const deck = await load();
    expect(deck).toMatchObject({ name: 'Secret Plan' });
    expect(Object.keys(deck).sort()).toEqual(['cards', 'name']);
    expect(JSON.stringify(deck)).not.toContain(SECRET);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(`https://api2.moxfield.com/v3/decks/all/${ID}`);
    expect(init).toMatchObject({ redirect: 'error', headers: { 'User-Agent': SECRET } });
    expect(rooms.size).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });
  it('does not contact Moxfield without approved access', async () => {
    const { upstream, load } = await start('', () => Response.json(sample()));
    expect(await load()).toBe('no_access');
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each([[404, 'not_found'], [403, 'refused'], [401, 'refused'], [429, 'busy'], [500, 'unreachable']])('reports status %i as %s', async (status, problem) => {
    expect(await (await start(SECRET, () => new Response('<html>', { status }))).load()).toBe(problem);
  });
  it('reports an outage or an unfamiliar reply', async () => {
    expect(await (await start(SECRET, () => { throw new TypeError('down'); })).load()).toBe('unreachable');
    server!.close();
    expect(await (await start(SECRET, () => new Response('<html>hello'))).load()).toBe('unreadable');
  });
  it('rejects anything but a deck ID, and limits how often one phone can ask', async () => {
    const { upstream, load } = await start(SECRET, () => Response.json(sample()));
    expect(await load('../../users/me')).toBe('not_found');
    expect(upstream).not.toHaveBeenCalled();
    const all = [];
    for (let i = 0; i < 8; i++) all.push(await load());
    expect(all).toContain('busy');
    expect(upstream.mock.calls.length).toBeLessThanOrEqual(7);
  });
});

it('reports a lost connection to this server', async () => {
  expect(await loadMoxfield(ID, async () => { throw new TypeError('offline'); })).toBe('offline');
});
