// The home Wi-Fi path: plain HTTP on the LAN address, where Safari turns off the clipboard API,
// wake lock, service workers and crypto.subtle. Also Scryfall being down, and a crowded board.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';

const pw = createRequire(import.meta.url)('playwright');
const PORT = 3112;
const ip = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal)?.address;
assert.ok(ip, 'needs a network interface');
const BASE = `http://${ip}:${PORT}`;
mkdirSync('test-artifacts', { recursive: true });
const server = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT }, stdio: 'ignore' });
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch({ args: process.env.BROWSER ? [] : [`--proxy-bypass-list=${ip}`] });
const visible = (l) => l.first().waitFor({ state: 'visible' });
try {
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  await phoneCtx.addInitScript(() => { try { localStorage.setItem('boardcast-role', 'hand'); } catch { /* blank page */ } });
  const boardCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  for (const c of [phoneCtx, boardCtx]) c.setDefaultTimeout(8000);
  const phone = await phoneCtx.newPage();
  const board = await boardCtx.newPage();
  const errors = [];
  for (const p of [phone, board]) p.on('pageerror', (e) => errors.push(e.message));
  const tap = (name) => phone.getByRole('button', { name, exact: true }).first().tap();

  await phone.route('https://api.scryfall.com/**', (r) => r.abort());
  await phone.goto(BASE);
  assert.equal(await phone.evaluate(() => isSecureContext), false);
  await tap('Try the demo deck');
  await visible(phone.getByText(/Scryfall couldn’t be reached/));
  await tap('Use text cards');
  await tap('Create game');
  await tap('Keep hand');
  console.log('✓ with Scryfall down, the game starts with text cards');

  await phone.unroute('https://api.scryfall.com/**');
  await tap('Game menu');
  await phone.getByRole('button', { name: /Fetch data for/ }).tap();
  await visible(phone.getByText(/Updated 23 of 23 text cards/));
  await phone.getByRole('dialog').getByLabel('Close').tap();
  console.log('✓ card data can be fetched later, midgame');

  await phone.getByRole('button', { name: /Board: Synced/ }).tap();
  const link = await phone.getByLabel('Board link', { exact: true }).inputValue();
  await tap('Copy board link');
  await visible(phone.getByText(/Board link copied|Press and hold/));
  await phone.getByRole('dialog').getByLabel('Close').tap();
  await board.goto(link);
  await visible(board.getByText('7 hand'));

  // Normal play: spells leave the pending panel and land in the right zone
  const sheet = phone.getByRole('dialog').last();
  const dock = (name) => phone.getByLabel('Main actions').getByRole('button', { name }).tap();
  const zones = (name) => phone.getByLabel('Zones').getByRole('button', { name }).tap();
  const take = async (name, to) => {
    await phone.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
    await tap('Move or reveal 1 card…');
    await sheet.getByRole('button', { name: to, exact: true }).tap();
  };
  const castFromHand = async (name) => {
    await dock(/Hand/);
    if (!await phone.getByRole('button', { name: `Cast ${name}`, exact: true }).count()) {
      await dock(/Search/);
      await take(name, 'Hand');
      await tap('Close, no shuffle');
    }
    await tap(`Cast ${name}`);
    await visible(board.locator(`.pending [data-card="${name}"]`));
  };
  const spells = ['Cultivate', 'Swords to Plowshares', 'Counterspell'];
  for (const [i, name] of spells.entries()) {
    await castFromHand(name);
    if (name === 'Cultivate') { // search while it is still resolving
      await dock(/Search/);
      await take('Forest', 'Battlefield, tapped');
      await take('Forest', 'Hand');
      await tap('Shuffle and close');
      await visible(board.locator('.mat [data-card="Forest"][data-tapped=true]'));
      await board.screenshot({ path: 'test-artifacts/board-cultivate.png' });
    }
    await zones(/Pending/);
    await tap(`Resolve ${name}`);
    await visible(board.getByRole('button', { name: `Graveyard, ${i + 1} card${i ? 's' : ''}` }));
    assert.equal(await board.locator('.pending').count(), 0, `${name} leaves the pending panel`);
    assert.equal(await board.locator(`main [data-card="${name}"]`).count(), 0, `${name} is not on the battlefield`);
    assert.equal(await board.locator('.mat [data-card="Forest"][data-tapped=true]').count(), 1);
  }
  await board.getByRole('button', { name: 'Graveyard, 3 cards' }).tap();
  assert.deepEqual(await board.locator('.modal .btile').evaluateAll((x) => x.map((t) => t.dataset.card)), [...spells].reverse());
  await board.getByRole('button', { name: 'Close', exact: true }).tap();
  console.log('✓ Cultivate, Swords and Counterspell resolve to the graveyard; the fetched Forest enters tapped');

  // A crowded but legal battlefield: every permanent in the deck
  await zones(/Library/);
  await tap('10 cards');
  while (await phone.getByRole('button', { name: 'Number of cards: more' }).isEnabled()) await tap('Number of cards: more');
  await phone.getByRole('button', { name: /^Draw \d+ cards$/ }).tap();
  await dock(/Hand/);
  await tap('Select'); await tap('All');
  for (const name of ['Behold the Multiverse', 'Malakir Rebirth']) await phone.locator('.tile-card').and(phone.getByLabel(name, { exact: true })).tap();
  await tap('Actions');
  await phone.getByRole('dialog').getByRole('button', { name: 'Battlefield', exact: true }).tap();
  await phone.getByRole('button', { name: /^Confirm: Battlefield/ }).tap();
  await visible(board.getByText('2 hand'));
  await tap('Not now'); // one answer covers every Aura that entered together
  await phone.getByLabel('Zones').getByRole('button', { name: /Command/ }).tap();
  await tap('Cast Eriette, the Beguiler');
  await visible(board.locator('.pending .btile'));
  await visible(board.getByText('On the stack · Next cast +2'));
  await board.waitForTimeout(3200);
  assert.equal(await board.locator('.fresh').count(), 0, 'highlights have faded');
  for (const [width, height] of [[1180, 820], [1024, 768], [1366, 1024]]) {
    await board.setViewportSize({ width, height });
    await board.waitForTimeout(1200);
    const bad = await board.evaluate(() => [...document.querySelectorAll('.btile')].filter((t) => {
      const r = t.getBoundingClientRect(); const p = t.closest('.fit, .mat').getBoundingClientRect();
      return r.right > innerWidth || r.bottom > innerHeight || r.bottom > p.bottom + 1 || r.top < p.top - 1;
    }).map((t) => t.dataset.card));
    assert.deepEqual(bad, [], `${width}x${height}: every card is fully visible`);
    await board.screenshot({ path: `test-artifacts/board-crowded-${width}.png` });
  }
  console.log('✓ every permanent in the deck fits, on iPad mini, Air and Pro sizes without scrolling');
  assert.deepEqual(errors, []);
  console.log('\nLAN test passed.');
} finally {
  await browser.close();
  server.kill();
}
