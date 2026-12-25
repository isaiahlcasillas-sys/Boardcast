// Importing from a Moxfield link: with (simulated) approved access, a private deck, and the export fallback.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const SHOTS = 'test-artifacts';
mkdirSync(SHOTS, { recursive: true });
const step = (name) => console.log(`✓ ${name}`);
const servers = [];
const serve = async (port, env) => {
  servers.push(spawn('node', ['--import', './tests/e2e/moxfield-stub.mjs', 'dist/server.js'], { env: { ...process.env, MOXFIELD_USER_AGENT: '', ...env, PORT: port }, stdio: 'ignore' }));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && !(await fetch(`${base}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
  return base;
};
const [approved, plain] = await Promise.all([serve(3114, { MOXFIELD_USER_AGENT: 'approved-for-test' }), serve(3115, {})]);
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch();
const session = (phone) => phone.evaluate(() => new Promise((ok) => {
  const o = indexedDB.open('boardcast', 1);
  o.onsuccess = () => { const q = o.result.transaction('session').objectStore('session').get('current'); q.onsuccess = () => { o.result.close(); ok(q.result); }; };
}));
const open = async (base) => {
  const ctx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  await ctx.addInitScript(() => { try { localStorage.setItem('boardcast-role', 'hand'); } catch { /* blank page */ } });
  ctx.setDefaultTimeout(12000);
  const phone = await ctx.newPage();
  await phone.goto(base);
  return { ctx, phone, tap: (name) => phone.getByRole('button', { name, exact: true }).first().tap() };
};
const visible = (l) => l.first().waitFor({ state: 'visible' });
const inspect = async (phone, base, board, secrets) => {
  await phone.getByRole('button', { name: 'Open or copy the iPad board link' }).tap();
  await visible(phone.getByRole('dialog').getByText('The iPad board has your latest changes.'));
  const link = await phone.getByLabel('Board link', { exact: true }).inputValue();
  let received = '';
  board.on('response', async (r) => { if (r.url().startsWith(base)) received += await r.text().catch(() => ''); });
  let payload = '';
  board.on('response', async (r) => { if (r.url().includes('/board') && r.url().includes('/api/')) payload += await r.text().catch(() => ''); });
  await board.goto(link);
  await visible(board.getByText('View only. Touch a card to read it.'));
  await board.waitForTimeout(500);
  assert.ok(payload.includes('libraryCount'), 'the iPad got a board');
  const seen = payload + (await board.content()) + (await board.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })));
  for (const s of secrets) assert.ok(!seen.includes(s), `the iPad never received ${s}`);
};
try {
  const withAccess = async () => {
    const { ctx, phone, tap } = await open(approved);
    let toPhone = '';
    phone.on('response', async (r) => { if (r.url().startsWith(approved)) toPhone += await r.text().catch(() => ''); });
    await phone.getByLabel('Moxfield link').fill('https://www.moxfield.com/decks/goodDeck1234567890ab?ref=x');
    await tap('Import from Moxfield');
    const summary = phone.getByLabel('Deck summary');
    await visible(summary.getByRole('heading', { name: 'Partners in Secret' }));
    await visible(summary.getByText('Thrasios, Triton Hero and Tymna the Weaver, 100 cards'));
    await visible(phone.getByRole('button', { name: 'Create game', exact: true, disabled: false }));
    await phone.screenshot({ path: `${SHOTS}/moxfield-review.png` });
    await tap('Create game');
    await visible(phone.getByRole('button', { name: 'Keep hand' }));
    const s = await session(phone);
    const all = Object.values(s.game.cards).map((c) => s.game.defs[c.def].name);
    assert.equal(all.length, 100);
    for (const out of ['Negate', 'Opt', 'Treasure']) assert.ok(!all.includes(out), `${out} stayed out`);
    const forests = s.deck.filter((e) => e.def.name === 'Forest');
    assert.deepEqual(forests.map((e) => e.qty), [50, 46]);
    assert.notEqual(forests[0].def.key, forests[1].def.key, 'both printings kept');
    assert.deepEqual(s.source, { name: 'Partners in Secret', moxfield: 'goodDeck1234567890ab' });
    assert.ok(!toPhone.includes('approved-for-test'), 'the credential stays on the server');
    const boardCtx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    await inspect(phone, approved, await boardCtx.newPage(), ['goodDeck', 'Partners in Secret', 'moxfield', 'Sol Ring', 'Delver', 'Forest', 'Negate']);
    await phone.reload();
    await tap('Keep hand');
    await phone.getByLabel(/menu/i).first().tap();
    assert.equal(await phone.getByRole('link', { name: 'Open deck in Moxfield' }).getAttribute('href'), 'https://moxfield.com/decks/goodDeck1234567890ab');
    await tap('Change deck…'); await tap('End game and change deck');
    await visible(phone.getByRole('link', { name: 'Open deck in Moxfield' }));
    step('approved access: name, partners, 100 cards, printings; link saved and hidden from the iPad');

    // Private or missing deck
    const bad = 'https://moxfield.com/decks/privateDeck123456789';
    await phone.getByLabel('Moxfield link').fill(bad);
    await tap('Import from Moxfield');
    await visible(phone.getByRole('alert').getByText('It may be private or deleted'));
    assert.equal(await phone.getByLabel('Moxfield link').inputValue(), bad);
    await phone.screenshot({ path: `${SHOTS}/moxfield-private.png`, fullPage: true });
    step('private or missing deck: link kept, reason and fallback shown');
    await ctx.close();
  };
  const fallback = async () => {
    const { phone, tap } = await open(plain);
    const link = 'https://moxfield.com/decks/myOwnDeck1234567890a';
    await phone.getByLabel('Moxfield link').fill(link);
    await tap('Import from Moxfield');
    await visible(phone.getByRole('alert').getByText('needs access approved by Moxfield'));
    await visible(phone.getByRole('alert').getByText('Export → Copy for Moxfield'));
    assert.equal(await phone.getByRole('alert').getByRole('link', { name: 'Open deck in Moxfield' }).getAttribute('href'), link);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // iOS often reloads a tab after a visit to another app.
    await phone.waitForTimeout(200);
    await phone.reload();
    await visible(phone.getByRole('alert').getByText('Export → Copy for Moxfield'));
    assert.equal(await phone.getByLabel('Moxfield link').inputValue(), link);
    await tap('Paste deck export');
    assert.equal(await phone.evaluate(() => document.activeElement.id), 'deck');
    await phone.keyboard.insertText('1 Sram, Senior Edificer (AER) 23\n1 Sol Ring (CMM) 410 *F*\n98 Plains (MDD) 292 #basics\n\nSIDEBOARD:\n1 Negate (M20) 69');
    await tap('Import deck');
    await visible(phone.getByLabel('Deck summary').getByText('No commander picked yet, 100 cards'));
    await tap('Sram, Senior Edificer');
    await visible(phone.getByLabel('Deck summary').getByText('Sram, Senior Edificer, 100 cards'));
    await tap('Create game');
    await visible(phone.getByRole('button', { name: 'Keep hand' }));
    const s = await session(phone);
    assert.equal(s.source.moxfield, 'myOwnDeck1234567890a');
    assert.equal(s.linkText, '');
    assert.ok(!Object.values(s.game.cards).some((c) => s.game.defs[c.def].name === 'Negate'));
    const boardCtx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    await inspect(phone, plain, await boardCtx.newPage(), ['myOwnDeck', 'moxfield', 'Sol Ring', 'Plains', 'Negate']);
    step('no access: link survives a reload, and the pasted export is saved with it');
  };
  await Promise.all([withAccess(), fallback()]);
  console.log('\nMoxfield test passed.');
} finally {
  await browser.close();
  servers.forEach((s) => s.kill());
}
