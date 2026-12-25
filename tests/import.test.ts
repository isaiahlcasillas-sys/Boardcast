import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_DECK } from '../src/game/demo.ts';
import { parseDeck } from '../src/game/parse.ts';
import { lookup, toDef, type ScryCard } from '../src/game/scryfall.ts';

const one = (text: string) => parseDeck(text)[0];
afterEach(() => { vi.unstubAllGlobals(); });

describe('deck parsing', () => {
  it('reads quantities and printings', () => {
    expect(one('1 Sol Ring')).toMatchObject({ qty: 1, name: 'Sol Ring', set: '', number: '', error: '' });
    expect(one('36 Forest')).toMatchObject({ qty: 36, name: 'Forest' });
    expect(one('1 Sol Ring (CMM) 396')).toMatchObject({ name: 'Sol Ring', set: 'cmm', number: '396' });
    expect(one('1x Fire // Ice (MH2) 290 *F* #removal')).toMatchObject({ name: 'Fire // Ice', set: 'mh2', number: '290' });
    expect(one('1 Counterspell (PLST) MMQ-69 *E*')).toMatchObject({ name: 'Counterspell', set: 'plst', number: 'MMQ-69' });
    expect(one("1 +2 Mace")).toMatchObject({ name: '+2 Mace' });
    expect(one('1 Xantid Swarm')).toMatchObject({ name: 'Xantid Swarm' });
  });
  it('sorts sections and never drops a line', () => {
    const lines = parseDeck('Commander (1)\n1 Eriette\n\nDeck:\r\n1 Sol Ring\nLands (2)\n2 Forest\n\nSIDEBOARD:\n1 Negate\n// Maybeboard\n1 Opt\nTokens\n1 Treasure\nMainboard\nSB: 1 Duress\n1 Shock');
    expect(lines.map((l) => [l.name, l.section])).toEqual([
      ['Eriette', 'commander'], ['Sol Ring', 'main'], ['Forest', 'main'], ['Negate', 'excluded'], ['Opt', 'excluded'],
      ['Treasure', 'excluded'], ['Duress', 'excluded'], ['Shock', 'main'],
    ]);
  });
  it('flags lines it cannot read', () => {
    for (const bad of ['Sol Ring', '0 Sol Ring', '999 Forest', '4']) expect(one(bad).error).not.toBe('');
    expect(parseDeck(DEMO_DECK).filter((l) => l.error)).toEqual([]);
  });
});

const card = (name: string, set: string, collector_number: string, more: Partial<ScryCard> = {}): ScryCard =>
  ({ id: `${set}-${collector_number}`, name, set, collector_number, layout: 'normal', type_line: 'Artifact', ...more });

describe('Scryfall lookup', () => {
  const db = [
    card('Sol Ring', 'cmm', '410'), card('Sol Ring', 'soc', '1'), card('Jeweled Lotus', 'cmm', '396'), card("Lim-Dûl's Vault", 'c13', '197'),
    card('Fire // Ice', 'mh2', '290', { layout: 'split', image_uris: { normal: 'x' }, card_faces: [{ name: 'Fire', mana_cost: '{1}{R}' }, { name: 'Ice', mana_cost: '{1}{U}' }] }),
  ];
  const calls: { name?: string; set?: string; collector_number?: string }[][] = [];
  const serve = () => vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { identifiers } = JSON.parse(init.body as string);
    calls.push(identifiers);
    // Like the real endpoint: matches a front face, rejects "A // B".
    const data = identifiers.map((i: (typeof calls)[0][0]) => db.findLast((c) => (i.collector_number
      ? c.set === i.set && c.collector_number === i.collector_number
      : c.name.split(' // ')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === i.name!.toLowerCase()))).filter(Boolean);
    return new Response(JSON.stringify({ data }));
  }));
  const run = (text: string) => lookup(parseDeck(text));

  it('uses the exact printing, and falls back by name when the printing is a different card', async () => {
    serve();
    const r = await run("1 Sol Ring (CMM) 410\n1 Sol Ring (CMM) 396\n1 Lim-Dul's Vault\n1 Fire // Ice\n1 Sol Rign");
    expect(r.defs.get(0)!.key).toBe('cmm-410');
    expect(r.defs.get(1)!.name).toBe('Sol Ring');
    expect(r.notes.get(1)).toContain('Jeweled Lotus');
    expect(r.defs.get(2)!.name).toBe("Lim-Dûl's Vault");
    expect(r.defs.get(3)!.name).toBe('Fire // Ice');
    expect([...r.missing]).toEqual([4]);
  });
  it('batches 75 at a time', async () => {
    serve();
    calls.length = 0;
    await run(Array.from({ length: 80 }, (_, i) => `1 Card ${String.fromCharCode(65 + i % 26)}${i}`).join('\n'));
    expect(calls.map((c) => c.length)).toEqual([75, 5]);
  });
  it('reports being offline instead of losing cards', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const r = await run('1 Sol Ring\n36 Forest');
    expect(r.offline).toBe(true);
    expect(r.missing.size).toBe(2);
  });
  it('gives two faces only to cards that turn over', () => {
    const faces = [{ name: 'A', type_line: 'Instant', image_uris: { normal: 'a' } }, { name: 'B', type_line: 'Land', image_uris: { normal: 'b' } }];
    expect(toDef(card('A // B', 'x', '1', { layout: 'modal_dfc', card_faces: faces })).faces.map((f) => f.image)).toEqual(['a', 'b']);
    expect(toDef(card('A // B', 'x', '1', { layout: 'adventure', card_faces: faces })).faces).toHaveLength(1);
  });
});
