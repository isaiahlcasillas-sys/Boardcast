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

  // Everything onto the battlefield at once
  await phone.getByLabel('Zones').getByRole('button', { name: /Library/ }).tap();
  await tap('10 cards');
  for (let i = 0; i < 9; i++) await tap('Number of cards: more');
  await tap('Draw 19 cards');
  await phone.getByLabel('Main actions').getByRole('button', { name: /Hand/ }).tap();
  await tap('Select'); await tap('All'); await tap('Actions');
  await phone.getByRole('dialog').getByRole('button', { name: 'Battlefield', exact: true }).tap();
  await tap('Confirm: Battlefield, 26 cards');
  await visible(board.getByText('0 hand'));
  await phone.getByLabel('Zones').getByRole('button', { name: /Command/ }).tap();
  await tap('Cast Eriette, the Beguiler');
  await visible(board.locator('.pending .btile'));
  for (const [width, height] of [[1180, 820], [1024, 768], [1366, 1024]]) {
    await board.setViewportSize({ width, height });
    await board.waitForTimeout(1200);
    const bad = await board.evaluate(() => [...document.querySelectorAll('.btile, .land')].filter((t) => {
      const r = t.getBoundingClientRect(); const p = t.parentElement.getBoundingClientRect();
      return r.right > innerWidth || r.bottom > innerHeight || r.bottom > p.bottom + 1 || r.top < p.top - 1;
    }).map((t) => t.dataset.card));
    assert.deepEqual(bad, [], `${width}x${height}: every card is fully visible`);
    await board.screenshot({ path: `test-artifacts/board-crowded-${width}.png` });
  }
  console.log('✓ 27 cards fit on iPad mini, Air and Pro sizes without scrolling');
  assert.deepEqual(errors, []);
  console.log('\nLAN test passed.');
} finally {
  await browser.close();
  server.kill();
}
