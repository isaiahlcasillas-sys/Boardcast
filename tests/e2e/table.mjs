// Acceptance test for table controls, iPad layout and the sideways phone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const PORT = Number(process.env.E2E_PORT ?? 3113);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = 'test-artifacts';
mkdirSync(SHOTS, { recursive: true });
const server = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT }, stdio: 'ignore' });
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch();
const step = (name) => console.log(`✓ ${name}`);
const visible = (l) => l.first().waitFor({ state: 'visible' });
try {
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  await phoneCtx.addInitScript(() => { try { localStorage.setItem('boardcast-role', 'hand'); } catch { /* blank page */ } });
  const ipadCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  const friendCtx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  for (const c of [phoneCtx, ipadCtx, friendCtx]) c.setDefaultTimeout(8000);
  // Chromium has no iOS keyboard, so stand in for the way it shrinks the visible viewport.
  await phoneCtx.addInitScript(() => {
    const real = window.visualViewport;
    const fake = new EventTarget();
    let keyboard = 0;
    Object.defineProperties(fake, { height: { get: () => real.height - keyboard }, offsetTop: { get: () => 0 } });
    Object.defineProperty(window, 'visualViewport', { value: fake });
    window.setKeyboard = (px) => { keyboard = px; fake.dispatchEvent(new Event('resize')); };
    real.addEventListener('resize', () => fake.dispatchEvent(new Event('resize')));
  });
  const phone = await phoneCtx.newPage();
  const ipad = await ipadCtx.newPage();
  const errors = [];
  for (const p of [phone, ipad]) p.on('pageerror', (e) => errors.push(e.message));
  let received = '';
  ipad.on('response', async (r) => { if (r.url().includes('/api/')) received += await r.text().catch(() => ''); });

  const tap = (name) => phone.getByRole('button', { name, exact: true }).first().tap();
  const dock = (name) => phone.getByLabel('Main actions').getByRole('button', { name }).tap();
  const zones = (name) => phone.getByLabel('Zones').getByRole('button', { name }).tap();
  const sheet = phone.getByRole('dialog').last();
  const bar = (name) => ipad.locator('.bar').getByRole('button', { name, exact: true }).tap();
  const on = (name, extra = '') => ipad.locator(`.mat [data-card="${name}"]${extra}`);
  const touch = (name, extra) => on(name, extra).first().locator('.bmain').tap();
  const session = () => phone.evaluate(() => new Promise((ok) => {
    const o = indexedDB.open('boardcast', 1);
    o.onsuccess = () => { const q = o.result.transaction('session').objectStore('session').get('current'); q.onsuccess = () => { o.result.close(); ok(q.result); }; };
  }));
  const names = (s, z) => s.game.zones[z].map((i) => s.game.defs[s.game.cards[i].def].name);
  const box = async (l) => { const b = await l.first().boundingBox(); return { x: Math.round(b.x), y: Math.round(b.y) }; };
  const drag = async (l, dx, dy) => {
    const b = await l.first().boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await ipad.mouse.move(x, y); await ipad.mouse.down(); await ipad.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await ipad.mouse.move(x + dx, y + dy, { steps: 4 }); await ipad.mouse.up();
  };

  // --- Pair with table controls
  await phone.goto(BASE);
  await tap('Try the demo deck'); await tap('Create game');
  await tap('Open or copy the iPad board link');
  const viewLink = await phone.getByLabel('Board link', { exact: true }).inputValue();
  await ipad.goto(viewLink);
  await visible(ipad.getByText('View only. Touch a card to read it.'));
  await tap('Table controls'); await tap('Enable table controls');
  const tableLink = await phone.getByLabel('Table link', { exact: true }).inputValue();
  await phone.waitForTimeout(300);
  await phone.screenshot({ path: `${SHOTS}/phone-table-link.png` });
  await sheet.getByLabel('Close').tap();
  await tap('Keep hand');
  await ipad.goto(tableLink);
  await visible(ipad.getByRole('button', { name: 'Lock board' }));
  step('the view link stays read-only; the table link turns on controls in the same tab');

  // --- Draw and cast from the phone
  await dock(/Draw/);
  const move = async (query, name, to, count = 1) => {
    await dock(/Search/);
    await phone.getByLabel('Name or type').fill(query);
    await phone.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
    for (let i = 1; i < count; i++) await tap(`One more ${name}`);
    await phone.getByRole('button', { name: /^Move or reveal/ }).tap();
    await sheet.getByRole('button', { name: to, exact: true }).tap();
    if (count > 1) await phone.getByRole('button', { name: /^Confirm/ }).tap();
    await tap('Close, no shuffle');
  };
  const land = (await session()).game;
  const inLibrary = (n) => land.zones.library.filter((i) => land.defs[land.cards[i].def].name === n).length;
  const basic = ['Forest', 'Plains', 'Island', 'Swamp'].sort((a, b) => inLibrary(b) - inLibrary(a))[0];
  await move(basic, basic, 'Battlefield', 4);
  const creature = 'Eriette, the Beguiler';
  await zones(/Command/);
  const cast = phone.getByRole('button', { name: `Cast ${creature}` });
  await cast.tap();
  const from = Date.now();
  await visible(ipad.locator(`.pending [data-card="${creature}"]`));
  const lag = Date.now() - from;
  assert.ok(lag < 700, `the cast reached the iPad in ${lag} ms`);
  await zones(/Pending/); await tap(`Resolve ${creature}`);
  await visible(on(creature));
  await dock(/Battlefield/);
  await tap('+ Token'); await tap('Treasure');
  await visible(on('Treasure'));
  step(`a spell cast on the phone was on the iPad within ${lag} ms`);

  // --- Arrange
  await bar('Layout');
  const treasureBefore = await box(on('Treasure'));
  const landBefore = await box(on(basic));
  await drag(on('Treasure'), 60, 200);
  await drag(on(creature), -120, -60);
  const treasureAt = await box(on('Treasure'));
  assert.ok(Math.abs(treasureAt.x - treasureBefore.x - 60) < 4 && treasureAt.y > treasureBefore.y + 100, 'the token moved with the finger');
  assert.deepEqual(await box(on(basic)), landBefore, 'nothing else moved');
  await ipad.screenshot({ path: `${SHOTS}/table-layout.png` });
  await bar('Done');
  assert.equal(await ipad.locator('.mat [data-tapped=true]').count(), 0, 'dragging tapped nothing');
  assert.ok(!(await session()).game.zones.battlefield.some((i) => land.cards[i]?.tapped));
  step('dragging rearranges cards without tapping them');

  // --- Tap three lands together, then a counter on a creature
  await bar('Select cards');
  for (let i = 0; i < 3; i++) await touch(basic);
  await visible(ipad.getByText('3 selected'));
  await visible(on(basic).getByText('3 of 4'));
  await ipad.screenshot({ path: `${SHOTS}/table-select.png` });
  const sent = Date.now();
  await bar('Tap');
  await visible(on(basic, '[data-tapped=true]').getByText('×3'));
  step(`three lands tapped together, confirmed in ${Date.now() - sent} ms`);
  await touch(creature);
  await bar('Add one +1/+1 counter');
  await visible(on(creature).getByText('+1/+1 ×1'));
  await bar('Done');
  const s1 = await session();
  const cards = s1.game.zones.battlefield.map((i) => s1.game.cards[i]);
  assert.equal(cards.filter((c) => c.tapped).length, 3);
  assert.deepEqual(cards.find((c) => c.commander).counters, { '+1/+1': 1 });
  await phone.screenshot({ path: `${SHOTS}/phone-after-ipad.png` });
  await dock(/Undo/);
  await visible(on(creature));
  await ipad.waitForFunction(() => !document.body.textContent.includes('+1/+1 ×1'));
  await dock(/Undo/);
  await on(basic, '[data-tapped=true]').first().waitFor({ state: 'detached' });
  step('the phone shows both actions and undoes each in one step');

  // --- One touch taps, Read opens, Untap all
  await touch(creature);
  await visible(on(creature, '[data-tapped=true]'));
  await touch(basic);
  await visible(on(basic, '[data-tapped=true]'));
  await ipad.getByRole('button', { name: `Read ${creature}` }).tap();
  await visible(ipad.getByRole('dialog').getByText(/Lifelink/));
  await ipad.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
  assert.ok(await on(creature, '[data-tapped=true]').isVisible(), 'reading did not untap it');
  await bar('Untap all');
  await ipad.waitForFunction(() => !document.querySelector('.mat [data-tapped=true]'));
  const small = await ipad.evaluate(() => [...document.querySelectorAll('.board button')].map((b) => [b.textContent, b.getBoundingClientRect()]).filter(([, r]) => r.width < 44 || r.height < 44).map(([t]) => t));
  assert.deepEqual(small, []);
  await ipad.screenshot({ path: `${SHOTS}/table-play.png` });
  step('one touch taps, Read only reads, Untap all works');

  // --- Lock
  await bar('Lock board');
  await touch(creature);
  await visible(ipad.getByRole('dialog').getByText(/Lifelink/));
  await ipad.screenshot({ path: `${SHOTS}/table-locked.png` });
  await ipad.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
  assert.equal(await on(creature, '[data-tapped=true]').count(), 0);
  assert.equal(await ipad.getByRole('button', { name: /Untap all|Select cards|Layout|^Tap / }).count(), 0);
  await bar('Hold to unlock');
  assert.ok(await ipad.getByText('Board locked.').isVisible(), 'a quick touch does not unlock');
  await ipad.reload();
  await visible(ipad.getByText('Board locked.'));
  const treasureAfter = await box(on('Treasure'));
  assert.ok(Math.abs(treasureAfter.x - treasureAt.x) < 3 && Math.abs(treasureAfter.y - treasureAt.y) < 3, 'positions survive a reload');
  const stored = await ipad.evaluate(() => JSON.stringify(localStorage));
  assert.ok(!/Forest|Plains|Island|Swamp|Eriette|Treasure/.test(stored), 'saved layout has no card names');
  const hold = await ipad.getByRole('button', { name: 'Hold to unlock' }).boundingBox();
  await ipad.mouse.move(hold.x + 30, hold.y + 20); await ipad.mouse.down(); await ipad.waitForTimeout(1100); await ipad.mouse.up();
  await visible(ipad.getByRole('button', { name: 'Lock board' }));
  step('locked board can be read but not changed; lock and layout survive a reload');

  // --- An ordinary viewer
  const friend = await friendCtx.newPage();
  await friend.goto(viewLink);
  await friend.locator(`.mat [data-card="${creature}"] .bmain`).tap();
  await visible(friend.getByRole('dialog').getByText(/Lifelink/));
  await friendCtx.close();

  // --- Private search while turning the phone
  received = '';
  await dock(/Search/);
  const input = phone.getByLabel('Name or type');
  await input.fill('aura');
  const pick = names(await session(), 'library').find((n) => ['Pacifism', 'Rancor', 'Ethereal Armor', 'All That Glitters', 'Darksteel Mutation', "Kenrith's Transformation"].includes(n));
  await phone.getByRole('dialog').getByRole('button', { name: pick, exact: true }).tap();
  await phone.setViewportSize({ width: 750, height: 342 });
  assert.equal(await input.inputValue(), 'aura');
  assert.equal(await phone.getByRole('dialog').getByRole('button', { name: pick, exact: true }).getAttribute('aria-pressed'), 'true');
  await phone.screenshot({ path: `${SHOTS}/landscape-search.png` });
  const clear = await phone.evaluate(() => {
    const foot = document.querySelector('.overlay footer').getBoundingClientRect();
    return document.querySelector('.search-tools').getBoundingClientRect().bottom <= foot.top + 1 && foot.bottom <= innerHeight;
  });
  assert.ok(clear, 'filters and buttons do not overlap in landscape');
  await input.tap();
  await phone.evaluate(() => window.setKeyboard(190));
  const usable = await phone.evaluate(() => {
    const row = document.querySelector('.results .result').getBoundingClientRect();
    const field = document.querySelector('.search input').getBoundingClientRect();
    return row.top >= field.bottom - 1 && row.bottom <= window.visualViewport.height && field.top >= 0;
  });
  assert.ok(usable, 'the search box and a full result fit above the landscape keyboard');
  await phone.screenshot({ path: `${SHOTS}/landscape-keyboard.png` });
  await phone.evaluate(() => window.setKeyboard(0));
  await phone.getByRole('button', { name: 'Close, no shuffle' }).tap();
  await dock(/Hand/);
  const row = await phone.evaluate(() => {
    const r = document.querySelector('.hand-row');
    const rect = (e) => e.getBoundingClientRect();
    const tops = new Set([...r.children].map((t) => Math.round(rect(t).top)));
    const buttons = [...document.querySelectorAll('.dock button')].map(rect);
    return { rows: tops.size, scrolls: r.scrollWidth > r.clientWidth, page: document.documentElement.scrollWidth <= innerWidth,
      fixed: buttons.every((b) => b.right <= innerWidth && b.bottom <= innerHeight && b.height >= 44), whole: rect(r.children[0]).bottom <= innerHeight };
  });
  assert.deepEqual(row, { rows: 1, scrolls: true, page: true, fixed: true, whole: true });
  await phone.screenshot({ path: `${SHOTS}/landscape-hand.png` });
  await tap('Select');
  await phone.locator('.tile-card').first().tap();
  await phone.screenshot({ path: `${SHOTS}/landscape-select.png` });
  await phone.setViewportSize({ width: 390, height: 664 });
  await visible(phone.getByText('1 selected'));
  await tap('Cancel');
  await phone.setViewportSize({ width: 750, height: 342 });
  await dock(/Battlefield/);
  await phone.screenshot({ path: `${SHOTS}/landscape-battlefield.png` });
  const s2 = await session();
  const publicNames = new Set([...names(s2, 'battlefield'), ...names(s2, 'graveyard'), ...names(s2, 'command')]);
  const markup = await ipad.content();
  for (const n of [...names(s2, 'hand'), ...names(s2, 'library')]) if (!publicNames.has(n)) assert.ok(!received.includes(n) && !markup.includes(n), `${n} stayed private`);
  step('search, selection and hand survive turning the phone, and stay private');

  // --- Phone asleep
  await phoneCtx.setOffline(true);
  await touch(creature);
  await visible(ipad.getByRole('alert').getByText(/nothing changed|didn’t confirm/));
  await visible(ipad.getByText('Phone asleep. Wake it to use the controls.'));
  await ipad.screenshot({ path: `${SHOTS}/table-asleep.png` });
  await phoneCtx.setOffline(false);
  await visible(ipad.getByText('Touch a card to tap or untap it.'));
  await ipad.waitForTimeout(600);
  assert.equal(await on(creature, '[data-tapped=true]').count(), 0, 'the old touch was not applied');
  await touch(creature);
  await visible(on(creature, '[data-tapped=true]'));
  // The next touch must work as soon as the last one shows, not after a "Sending…" that lingers.
  await ipad.locator('.sending').waitFor({ state: 'detached', timeout: 250 });
  await touch(creature);
  await on(creature, '[data-tapped=true]').waitFor({ state: 'detached', timeout: 1000 });
  step('a sleeping phone is reported, the old touch is dropped, and new ones work');

  // --- Reset, and turning controls off
  await bar('Layout'); await bar('Fit board'); await bar('Reset layout'); await bar('Done');
  await phone.getByRole('button', { name: /Board: Synced/ }).tap();
  await tap('Turn off table controls');
  await phone.waitForTimeout(300);
  await touch(creature);
  await visible(ipad.getByText('Table controls are off. Scan a new code from the phone to turn them on.'));
  step('turning off controls on the phone makes the iPad read-only');
  assert.deepEqual(errors, []);
  console.log('\nTable test passed.');
} finally {
  await browser.close();
  server.kill();
}
