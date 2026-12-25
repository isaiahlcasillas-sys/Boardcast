// Two isolated browser contexts (phone and iPad) against the production build.
// Needs Playwright with a browser; see the README. BROWSER=webkit is closest to Safari.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const PORT = 3111;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = 'test-artifacts';
mkdirSync(SHOTS, { recursive: true });

let server;
const startServer = async () => {
  server = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not start');
};
const stopServer = () => new Promise((r) => { server.once('exit', r); server.kill(); });
const step = (name) => console.log(`✓ ${name}`);

const DECK = `Commander
1 Eriette, the Beguiler
Deck
1 Sol Ring (CMM) 410
1 Delver of Secrets
1 Malakir Rebirth // Malakir Mire
1 Fire // Ice
1 Pacifism
1 Behold the Multiverse
1 Counterspell
1 Arcane Sigent
30 Forest
SIDEBOARD:
1 Pithing Needle`;

await startServer();
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch();
try {
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  await phoneCtx.addInitScript(() => { try { localStorage.setItem('boardcast-role', 'hand'); } catch { /* blank page */ } });
  const boardCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  const phone = await phoneCtx.newPage();
  const board = await boardCtx.newPage();
  for (const c of [phoneCtx, boardCtx]) c.setDefaultTimeout(8000);
  const errors = [];
  for (const [who, p] of [['phone', phone], ['board', board]]) p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  // Everything the iPad receives from the server, and every request either page makes to it.
  let received = '';
  const urls = [];
  board.on('response', async (r) => { if (r.url().includes('/api/')) received += await r.text().catch(() => ''); });
  board.on('request', (r) => { if (r.url().includes('/api/')) assert.equal(r.method(), 'GET', 'the board only reads'); });
  for (const p of [phone, board]) p.on('request', (r) => urls.push(r.url(), r.headers().referer ?? ''));

  const tap = (name, exact = true) => phone.getByRole('button', { name, exact }).first().tap();
  const undo = () => phone.getByLabel('Main actions').getByRole('button', { name: /Undo/ }).tap();
  const dock = (name) => phone.getByLabel('Main actions').getByRole('button', { name }).tap();
  const zones = (name) => phone.getByLabel('Zones').getByRole('button', { name }).tap();
  const sheet = phone.getByRole('dialog').last();
  const on = (name) => board.locator(`.table [data-card="${name}"]`);
  const visible = (l) => l.first().waitFor({ state: 'visible', timeout: 12000 });
  const gone = (l) => l.first().waitFor({ state: 'detached', timeout: 12000 });
  const session = () => phone.evaluate(() => new Promise((ok) => {
    const o = indexedDB.open('boardcast', 1);
    o.onsuccess = () => { const q = o.result.transaction('session').objectStore('session').get('current'); q.onsuccess = () => { o.result.close(); ok(q.result); }; };
  }));
  const names = (s, z) => s.game.zones[z].map((i) => s.game.defs[s.game.cards[i].def].name);
  const fits = async (page, label) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} does not scroll sideways`);
  const search = async (text) => { await dock(/Search/); await phone.getByLabel('Name or type').fill(text); };
  const bigEnough = async (label) => {
    const small = await phone.evaluate(() => [...document.querySelectorAll('button, .button')].map((b) => [b.getAttribute('aria-label') || b.textContent, b.getBoundingClientRect()])
      .filter(([, r]) => r.width && (r.width < 40 || r.height < 44)).map(([t, r]) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`));
    assert.deepEqual(small, [], `${label}: tap targets`);
  };

  // --- Import and review
  await phone.goto(BASE);
  await phone.getByLabel('Paste deck export', { exact: true }).fill(DECK);
  await tap('Import deck');
  await visible(phone.getByText('No card called “Arcane Sigent” was found'));
  await visible(phone.getByText('Commander decks have exactly 100 cards. You can still start with 39.'));
  assert.ok(await phone.getByRole('button', { name: 'Fix lines to start' }).isDisabled());
  await phone.screenshot({ path: `${SHOTS}/phone-review.png` });
  await tap('Suggest');
  await tap('Use “1 Arcane Signet”');
  await fits(phone, 'review');
  await tap('Create game');
  await visible(phone.getByText('Opening hand'));
  step('import flags the bad line, suggests a fix, and starts a 39-card test deck');

  // --- Mulligans
  await tap('Mulligan'); await tap('Mulligan'); await tap('Keep hand');
  await visible(phone.getByText('Bottom 1 card'));
  await phone.locator('.tile-card').first().tap();
  await phone.screenshot({ path: `${SHOTS}/phone-mulligan.png` });
  const bottomed = names(await session(), 'hand')[0];
  await tap('Put 1 of 1 on the bottom');
  await visible(phone.getByLabel('Main actions'));
  assert.equal(names(await session(), 'library').at(-1), bottomed);
  step('free mulligan, then one card to the bottom');

  // --- Pair through the copied link, in a separate context
  await visible(phone.getByRole('button', { name: /Board: Synced/ }));
  await tap(/Board: Synced/, false);
  await visible(phone.getByRole('link', { name: 'Open the board on this device' }));
  const link = await phone.getByLabel('Board link', { exact: true }).inputValue();
  assert.match(link, /\/board#[\w-]{22}\.[\w-]{43}$/);
  await phone.screenshot({ path: `${SHOTS}/phone-pair.png` });
  await tap('Copy board link');
  await visible(phone.getByText('Board link copied'));
  await sheet.getByLabel('Close').tap();
  await board.goto(link);
  await visible(on('Eriette, the Beguiler'));
  const kept = await boardCtx.storageState();
  assert.equal(kept.cookies.length, 0);
  assert.deepEqual(Object.fromEntries(kept.origins.flatMap((o) => o.localStorage).map((x) => [x.name, x.value])), { 'boardcast-role': 'board', 'boardcast-board-link': new URL(link).hash }, 'the iPad stores only its role and link');
  step('board opens from the link in a separate browser');

  // --- Draw and search privately
  received = '';
  await dock(/Draw/);
  await visible(board.getByText('7 hand'));
  await search('sol ring');
  await phone.waitForTimeout(1500);
  assert.ok(!/Sol Ring|Forest|Counterspell|Delver/.test(received), 'private draw and search leave no trace');
  await bigEnough('search');
  await fits(phone, 'search');
  step('drawing and searching send only counts');

  // --- Sol Ring: library to hand, cast, resolve, tap, untap, undo
  if (names(await session(), 'library').includes('Sol Ring')) { // otherwise it is already in the opening hand
    await phone.getByRole('dialog').getByRole('button', { name: 'Sol Ring', exact: true }).tap();
    await tap('Move or reveal 1 card…');
    await sheet.getByRole('switch', { name: 'Then shuffle library' }).tap();
    await sheet.getByRole('button', { name: 'Hand', exact: true }).tap();
  }
  await tap('Close, no shuffle');
  await dock(/Hand/);
  await tap('Cast Sol Ring');
  await visible(board.locator('.pending [data-card="Sol Ring"]'));
  await visible(board.locator('.pending .fresh'));
  await board.locator('.fresh').first().waitFor({ state: 'detached', timeout: 4500 });
  await zones(/Pending/);
  await tap('Resolve Sol Ring');
  await visible(board.locator('main [data-card="Sol Ring"]'));
  await dock(/Battlefield/);
  await tap('Tap Sol Ring');
  await visible(board.locator('main [data-card="Sol Ring"][data-tapped=true]'));
  await tap('Untap Sol Ring');
  await visible(board.locator('main [data-card="Sol Ring"][data-tapped=false]'));
  await tap('Tap Sol Ring');
  await visible(board.locator('main [data-card="Sol Ring"][data-tapped=true]'));
  await undo();
  await visible(board.locator('main [data-card="Sol Ring"][data-tapped=false]'));
  step('Sol Ring: cast, resolve, tap, untap, and undo all show on the iPad');

  // --- Forest from the library, tapped
  await search('forest');
  await phone.getByRole('dialog').getByRole('button', { name: 'Forest', exact: true }).tap();
  await phone.screenshot({ path: `${SHOTS}/phone-search.png` });
  await tap('Move or reveal 1 card…');
  await bigEnough('card actions');
  await phone.screenshot({ path: `${SHOTS}/phone-actions.png` });
  await sheet.getByRole('button', { name: 'Battlefield, tapped' }).tap();
  await tap('Shuffle and close');
  await visible(board.locator('.mat [data-card="Forest"][data-tapped=true]'));
  step('searched Forest enters tapped');

  // --- Face-down exile
  const toExile = async (name) => {
    await search(name);
    await phone.getByRole('dialog').locator('.result').first().tap();
    await tap('Move or reveal 1 card…');
    await sheet.getByRole('button', { name: 'Exile, face-down' }).tap();
    await tap('Close, no shuffle');
  };
  received = '';
  const before = await session();
  const inLibrary = (n) => names(before, 'library').includes(n);
  const secret = ['Behold the Multiverse', 'Counterspell', 'Pacifism', 'Delver of Secrets'].find(inLibrary);
  await toExile(secret);
  await visible(board.getByRole('button', { name: 'Exile, 1 card' }));
  await board.getByRole('button', { name: 'Exile, 1 card' }).tap();
  await visible(board.locator('.modal [data-card="Face-down card"]'));
  const markup = await board.content();
  const def = Object.values(before.game.defs).find((d) => d.name === secret);
  for (const leak of [secret, def.key, def.faces[0].image]) for (const [where, text] of [['payload', received], ['markup', markup]]) assert.ok(!text.includes(leak), `${where} hides ${leak}`);
  await board.screenshot({ path: `${SHOTS}/board-exile.png` });
  await board.getByRole('button', { name: 'Close' }).first().tap();
  await zones(/Exile/);
  assert.ok(await phone.locator('.tile-name', { hasText: secret }).isVisible(), 'the phone still shows the card');
  step(`face-down exile is generic on the iPad (${secret})`);

  // --- Deliberate reveal
  const revealed = names(await session(), 'library').includes('Fire // Ice') ? 'Fire // Ice' : 'Forest';
  await search(revealed.split(' ')[0]);
  await phone.getByRole('dialog').locator('.result').first().tap();
  await tap('Move or reveal 1 card…');
  await sheet.getByRole('button', { name: 'Reveal on iPad' }).tap();
  await visible(board.locator(`.reveal-panel [data-card="${revealed}"]`));
  await board.screenshot({ path: `${SHOTS}/board-reveal.png` });
  await tap('Close, no shuffle');
  await tap('End reveal');
  await gone(board.locator('.reveal-panel'));
  step('reveal shows, then disappears');

  // --- Commander tax
  await zones(/Command/);
  await tap('Cast Eriette, the Beguiler');
  await visible(board.locator('.pending [data-card="Eriette, the Beguiler"]'));
  await zones(/Pending/);
  await phone.locator('.tile-card').first().tap();
  await sheet.getByRole('button', { name: 'Command zone' }).tap();
  await zones(/Command/);
  await visible(board.getByText('In the command zone · Next cast +2'));
  await tap('Cast +2 Eriette, the Beguiler');
  await visible(board.getByText('On the stack · Next cast +4'));
  await undo();
  await visible(board.getByText('In the command zone · Next cast +2'));
  await visible(board.locator('.command [data-card="Eriette, the Beguiler"]'));
  await tap('Cast +2 Eriette, the Beguiler');
  await zones(/Pending/);
  await tap('Resolve Eriette, the Beguiler');
  step('countered commander costs 2 more, and undo restores zone and count');

  // --- Bulk move with confirmation, and undo
  await dock(/Hand/);
  const pre = await session();
  await tap('Select');
  for (const i of [2, 0, 4]) await phone.locator('.tile-card').nth(i).tap();
  await visible(phone.getByText('3 selected'));
  await phone.screenshot({ path: `${SHOTS}/phone-select.png` });
  await tap('Actions');
  await sheet.getByRole('button', { name: 'Discard' }).tap();
  await visible(phone.getByRole('button', { name: 'Confirm: Discard, 3 cards' }));
  await phone.screenshot({ path: `${SHOTS}/phone-confirm.png` });
  await tap('Confirm: Discard, 3 cards');
  await visible(board.getByRole('button', { name: 'Graveyard, 3 cards' }));
  await undo();
  await visible(board.getByRole('button', { name: 'Graveyard, 0 cards' }));
  assert.deepEqual((await session()).game, pre.game);
  step('bulk discard asks first, and undo restores exact zones and order');

  // --- Look at the top three, reorder, bottom one
  const libBefore = (await session()).game.zones.library;
  await zones(/Library/);
  await tap('3 cards');
  await tap('Look at top 3');
  const rows = phone.getByRole('dialog').locator('li');
  assert.equal(await rows.count(), 3);
  await rows.nth(2).getByRole('button', { name: /up$/ }).tap();
  await phone.screenshot({ path: `${SHOTS}/phone-look.png` });
  await rows.nth(0).locator('.result').tap();
  await tap('Move or reveal 1 card…');
  await sheet.getByRole('button', { name: 'Bottom of library' }).tap();
  await tap('Done');
  const libAfter = (await session()).game.zones.library;
  assert.deepEqual(libAfter, [libBefore[2], libBefore[1], ...libBefore.slice(3), libBefore[0]]);
  await undo();
  await phone.waitForTimeout(100);
  assert.deepEqual((await session()).game.zones.library, libBefore);
  step('look at top 3, reorder, and bottom one, undone in one step');

  // --- The other library tools
  const keepLib = (await session()).game;
  const lib = () => session().then((s) => s.game.zones.library);
  await zones(/Library/);
  await phone.screenshot({ path: `${SHOTS}/phone-library.png` });
  await bigEnough('library sheet');
  await tap('3 cards');
  await tap('Scry 3');
  await sheet.locator('li').nth(0).getByRole('button', { name: /on the bottom$/ }).tap();
  await sheet.locator('li').nth(2).getByRole('button', { name: /up$/ }).tap();
  await phone.screenshot({ path: `${SHOTS}/phone-scry.png` });
  await tap('Finish: 2 top, 1 bottom');
  const L = keepLib.zones.library;
  assert.deepEqual(await lib(), [L[2], L[1], ...L.slice(3), L[0]]);
  await undo();
  await zones(/Library/);
  await tap('2 cards');
  await tap('Surveil 2');
  await sheet.locator('li').nth(1).getByRole('button', { name: /in the graveyard$/ }).tap();
  await tap('Finish: 1 top, 1 graveyard');
  assert.equal((await session()).game.zones.graveyard.at(-1), L[1]);
  await undo();
  step('scry and surveil, each undone in one step');

  await zones(/Library/);
  await tap('From the bottom');
  await tap('2 cards');
  await tap('Move bottom 2 to…');
  await tap('Exile, face-down');
  assert.deepEqual((await session()).game.zones.exile.slice(-2), [L.at(-1), L.at(-2)]);
  await undo();

  await zones(/Library/);
  await tap('Card of a type…');
  await tap('Land');
  await visible(board.locator('.reveal-panel'));
  await phone.screenshot({ path: `${SHOTS}/phone-until.png` });
  await sheet.getByRole('button', { name: 'Finish', exact: true }).tap();
  await gone(board.locator('.reveal-panel'));
  const dug = await session();
  assert.equal(dug.game.defs[dug.game.cards[dug.game.zones.hand.at(-1)].def].name, 'Forest');
  await undo();
  await zones(/Library/);
  await tap('Cascade / Discover…');
  await tap('Cascade: nonland under 3');
  await visible(board.locator('.reveal-panel'));
  await tap('Cancel, put all back');
  await gone(board.locator('.reveal-panel'));
  assert.deepEqual(await lib(), L);
  step('reveal until a type and cascade show on the iPad, and cancelling moves nothing');

  await zones(/Library/);
  await tap('Only me');
  await tap('Close');
  await visible(phone.locator('.top-card'));
  await phone.waitForTimeout(800);
  assert.equal(await board.locator('.library-top').count(), 0);
  await zones(/Library/);
  await tap('Everyone');
  await visible(board.locator('.library-top .btile'));
  await board.screenshot({ path: `${SHOTS}/ipad-library-top.png` });
  await tap('Off');
  await gone(board.locator('.library-top'));
  await tap('Close');
  step('the top card stays private or public as chosen');

  // --- Full screen, and Read clear of the printed name
  await board.getByRole('button', { name: 'Full screen', exact: true }).tap();
  await visible(board.getByRole('button', { name: 'Exit full screen' }));
  await board.screenshot({ path: `${SHOTS}/ipad-fullscreen.png` });
  await board.getByRole('button', { name: 'Exit full screen' }).tap();
  await visible(board.getByRole('button', { name: 'Full screen', exact: true }));
  step('full screen on and off');

  // --- Tokens, attachments, notes
  await dock(/Battlefield/);
  await tap('+ Token');
  for (let i = 0; i < 4; i++) await tap('How many: more');
  await phone.getByLabel('Token name').fill('Soldier');
  await phone.screenshot({ path: `${SHOTS}/phone-token.png` });
  await tap('Create 5 Soldier');
  await visible(on('Soldier'));
  await tap('Tap 1 Soldier');
  await visible(board.locator('main [data-card="Soldier"][data-tapped=true]'));
  assert.equal(await on('Soldier').count(), 2, 'the tapped token splits off its pile');
  await tap('+ Token');
  await phone.getByLabel('Card name').fill('Mana Crypt');
  await phone.getByLabel('Owner').fill('Alex');
  await tap('Add marker');
  await visible(on('Mana Crypt').getByText('Alex’s card'));
  await phone.getByRole('button', { name: 'Sol Ring', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Counters' }).tap();
  await tap('charge: more');
  await tap('Done');
  await visible(on('Sol Ring').getByText('charge ×1'));
  await tap('+ Token');
  await tap('Treasure');
  await visible(on('Treasure'));
  await phone.getByRole('button', { name: 'Treasure', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Attach to…' }).tap();
  await sheet.getByRole('button', { name: 'Sol Ring', exact: true }).tap();
  await visible(on('Treasure').getByText('on Sol Ring'));
  await visible(on('Sol Ring').getByText('1 attached'));
  await undo();

  // Equipment and Auras ask for a target as they enter, and move with one button
  const entering = await session();
  const aura = entering.game.zones.library.concat(entering.game.zones.hand).some((i) => entering.game.defs[entering.game.cards[i].def].name === 'Pacifism');
  assert.ok(aura, 'Pacifism is still available');
  if (names(entering, 'hand').includes('Pacifism')) { await dock(/Hand/); await phone.getByRole('button', { name: 'Pacifism', exact: true }).tap(); }
  else { await search('Pacifism'); await phone.getByRole('button', { name: 'Pacifism', exact: true }).tap(); await tap('Move or reveal 1 card…'); }
  await sheet.getByRole('button', { name: 'Battlefield', exact: true }).tap();
  const ask = phone.getByRole('dialog', { name: 'Attach Pacifism to…' });
  await visible(ask);
  await phone.screenshot({ path: `${SHOTS}/phone-attach.png` });
  await bigEnough('attach');
  await ask.getByRole('button', { name: /^Soldier.*one of 4/ }).tap();
  await gone(ask);
  await visible(on('Pacifism').getByText('on Soldier'));
  if (await phone.getByRole('button', { name: 'Close, no shuffle' }).count()) await tap('Close, no shuffle');
  await dock(/Battlefield/);
  await phone.getByRole('button', { name: 'Pacifism', exact: true }).tap();
  await tap('On Soldier. Move or detach…');
  await tap('Nothing (detach)');
  await gone(on('Pacifism').getByText('on Soldier'));
  await undo(); await undo(); await undo();
  await phone.waitForTimeout(300);
  assert.equal(await ask.count(), 0, 'undo does not ask again');
  assert.deepEqual((await session()).game, entering.game);
  await dock(/Battlefield/);
  step('an Aura asks for its target, attaches to one token, moves, and undoes');

  await fits(phone, 'battlefield'); await bigEnough('battlefield');
  await phone.waitForTimeout(3600);
  await phone.screenshot({ path: `${SHOTS}/phone-battlefield.png` });
  await dock(/Hand/);
  await phone.screenshot({ path: `${SHOTS}/phone-hand.png` });
  await board.screenshot({ path: `${SHOTS}/board.png` });
  step('tokens group and split; counters, borrowed card and attachment show');

  // --- iPad inspection does not block updates
  await on('Eriette, the Beguiler').first().tap();
  await visible(board.getByRole('dialog').getByText(/Lifelink/));
  await board.screenshot({ path: `${SHOTS}/board-enlarged.png` });
  await tap('Lose 1 life');
  await visible(board.getByText('39 life'));
  assert.ok(await board.getByRole('dialog').isVisible());
  await board.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
  await fits(board, 'board');
  step('enlarged card reads rules text while the board keeps updating');

  // --- Reload both
  const saved = await session();
  await phone.reload();
  await visible(phone.getByLabel('Main actions'));
  const after = await session();
  assert.deepEqual([after.game, after.history.length], [saved.game, saved.history.length]);
  await board.reload();
  await visible(on('Soldier'));
  await visible(board.getByText('39 life'));
  assert.equal(await board.locator('.fresh').count(), 0, 'joining is quiet');
  step('reloading both views restores everything');

  // --- Phone offline
  await phoneCtx.setOffline(true);
  await tap('Lose 1 life'); await dock(/Draw/); await tap('Lose 1 life');
  await visible(phone.getByRole('button', { name: /Board: Offline/ }));
  await visible(board.getByText('39 life'));
  await phoneCtx.setOffline(false);
  await visible(board.getByText('37 life'));
  step('phone plays on while offline, then publishes the latest board');

  // --- iPad offline
  await boardCtx.setOffline(true);
  await visible(board.getByText('Reconnecting', { exact: true }));
  assert.ok(await on('Soldier').first().isVisible(), 'the last board stays up');
  await tap('Lose 1 life');
  await dock(/Battlefield/); await tap('+ Token'); await tap('Clue');
  await boardCtx.setOffline(false);
  await visible(on('Clue'));
  await visible(board.getByText('36 life'));
  assert.equal(await board.locator('.fresh').count(), 0, 'reconnecting is quiet');
  step('iPad keeps the last board, says Reconnecting, and catches up');

  // --- Server restart
  await stopServer();
  await visible(phone.getByRole('button', { name: /Board: Offline/ }));
  await visible(board.getByText('Reconnecting', { exact: true }));
  await phone.reload(); // the saved app shell must open without any server
  await visible(phone.getByLabel('Main actions'));
  await tap('Gain 1 life');
  await board.screenshot({ path: `${SHOTS}/board-reconnecting.png` });
  await startServer();
  await visible(board.getByText('37 life'));
  await visible(phone.getByRole('button', { name: /Board: Synced/ }));
  assert.equal(board.url(), link);
  await board.reload();
  await visible(board.getByText('37 life'));
  step('server restart: the phone republishes and the same link recovers');

  // --- Smallest supported phone
  for (const [w, h] of [[375, 667], [320, 568]]) {
    await phone.setViewportSize({ width: w, height: h });
    await fits(phone, `${w}px phone`);
  }
  await phone.screenshot({ path: `${SHOTS}/phone-320.png` });
  await board.setViewportSize({ width: 1024, height: 768 });
  await fits(board, '1024px board');

  // --- A second tab takes over
  const second = await phoneCtx.newPage();
  await second.goto(BASE);
  await visible(second.getByLabel('Main actions'));
  await visible(phone.getByText('Open in another tab'));
  step('a second phone tab takes over safely');

  const [, id, viewer] = /#([\w-]+)\.([\w-]+)$/.exec(link);
  const { controller } = saved.pairing;
  assert.ok(!urls.some((u) => u.includes(viewer) || u.includes(controller)), 'credentials stay out of URLs and referrers');
  assert.equal((await fetch(`${BASE}/api/rooms/${id}/board`, { method: 'PUT', headers: { Authorization: `Bearer ${viewer}`, 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.deepEqual(errors, []);
  step('no credentials in URLs, viewer writes rejected, no page errors');
  console.log('\nSmoke test passed.');
} finally {
  await browser.close();
  server.kill();
}
