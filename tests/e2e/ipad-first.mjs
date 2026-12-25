// The iPad is opened first, at the plain address, before the phone has done anything.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const PORT = 3116;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT }, stdio: 'ignore' });
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch();
const visible = (l) => l.first().waitFor({ state: 'visible' });
const step = (name) => console.log(`✓ ${name}`);
try {
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
  // What a real iPad reports: Safari there claims to be a Mac with a touch screen.
  const ipadCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15' });
  await ipadCtx.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }));
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  for (const c of [ipadCtx, phoneCtx]) c.setDefaultTimeout(8000);
  const ipad = await ipadCtx.newPage();
  await ipad.goto(BASE);
  await visible(ipad.getByRole('heading', { name: 'This is the board' }));
  assert.equal(await ipad.getByText('Paste deck export').count(), 0);
  await ipad.screenshot({ path: 'test-artifacts/ipad-first.png' });
  step('an iPad opened first is the board, not the hand');

  const phone = await phoneCtx.newPage();
  const tap = (name) => phone.getByRole('button', { name, exact: true }).first().tap();
  await phone.goto(BASE);
  await tap('Try the demo deck'); await tap('Create game'); await tap('Open or copy the iPad board link');
  const link = await phone.getByLabel('Board link', { exact: true }).inputValue();
  await ipad.getByLabel('Or paste the link from the phone').fill(link);
  await ipad.getByRole('button', { name: 'Open board' }).tap();
  await visible(ipad.locator('[data-card="Eriette, the Beguiler"]'));
  await ipad.goto('about:blank');
  await ipad.goto(BASE);
  await visible(ipad.locator('[data-card="Eriette, the Beguiler"]'));
  step('it connects to the phone, and the plain address leads back to the board');

  await phone.waitForTimeout(200);
  await tap('Make a new board link…'); await tap('Replace board links');
  await visible(ipad.getByRole('heading', { name: 'This board link no longer works' }).or(ipad.getByText('waiting for the phone')));

  await ipad.goto(`${BASE}/?controller`);
  await visible(ipad.getByText('Paste deck export'));
  await ipad.reload();
  await visible(ipad.getByText('Paste deck export'));
  await ipad.getByRole('button', { name: 'Use this device as the board' }).tap();
  await ipad.waitForURL(/\/board/);
  await ipad.goto('about:blank');
  await ipad.goto(BASE);
  assert.match(ipad.url(), /\/board/);
  step('an iPad can be the controller only when asked, and can switch back');

  await phone.goto(BASE);
  await visible(phone.getByRole('button', { name: 'Keep hand' }));
  step('the phone still opens as the hand');
  console.log('\niPad-first test passed.');
} finally {
  await browser.close();
  server.kill();
}
