// Choosing Hand or Board on either device first, then scanning the other one's code.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright');
const PORT = 3116;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = 'test-artifacts';
const server = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT }, stdio: 'ignore' });
const browser = await pw[process.env.BROWSER ?? 'chromium'].launch();
const visible = (l) => l.first().waitFor({ state: 'visible' });
const step = (name) => console.log(`✓ ${name}`);
const CARD = '[data-card="Eriette, the Beguiler"]';
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const devices = async () => {
  // What a real iPad reports: Safari there claims to be a Mac with a touch screen.
  const ipadCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15' });
  await ipadCtx.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }));
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 13'], defaultBrowserType: undefined });
  for (const c of [ipadCtx, phoneCtx]) c.setDefaultTimeout(8000);
  return { ipad: await ipadCtx.newPage(), phone: await phoneCtx.newPage() };
};
const demo = async (phone) => { await button(phone, 'Try the demo deck').tap(); await button(phone, 'Create game').tap(); await visible(button(phone, 'Keep hand')); };
try {
  for (let i = 0; i < 100 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));

  { // --- Board first
    const { ipad, phone } = await devices();
    let received = '';
    ipad.on('response', async (r) => { if (r.url().includes('/api/')) received += await r.text().catch(() => ''); });
    await ipad.goto(BASE);
    await visible(ipad.getByRole('heading', { name: 'What is this device?' }));
    await ipad.screenshot({ path: `${SHOTS}/choose-ipad.png` });
    await ipad.getByRole('button', { name: /^Board/ }).tap();
    await visible(ipad.getByAltText('QR code that connects a phone to this board'));
    await ipad.screenshot({ path: `${SHOTS}/board-first.png` });
    const secret = await ipad.evaluate(() => sessionStorage.getItem('boardcast-join'));
    await ipad.reload();
    await visible(ipad.getByAltText('QR code that connects a phone to this board'));
    assert.equal(await ipad.evaluate(() => sessionStorage.getItem('boardcast-join')), secret, 'a reload keeps the same code');

    await phone.goto(`${BASE}/#join.${secret}`);
    await visible(phone.getByRole('dialog').getByText('This phone is your hand.'));
    await phone.screenshot({ path: `${SHOTS}/join-phone.png` });
    await button(phone, 'Connect with table controls').tap();
    await visible(ipad.getByRole('heading', { name: 'Connected to your phone' }));
    await visible(phone.getByRole('status').getByText('Board connected.'));
    await ipad.screenshot({ path: `${SHOTS}/connected-ipad.png` });
    await phone.screenshot({ path: `${SHOTS}/connected-phone.png` });
    await demo(phone);
    await visible(ipad.locator(CARD));
    await visible(button(ipad, 'Lock board'));
    const hand = await phone.locator('.tile-name').allInnerTexts();
    for (const n of hand) assert.ok(n === 'Eriette, the Beguiler' || !received.includes(n), `${n} stayed private`);
    assert.ok(!received.includes('controller'));
    step('board first: the phone scans it, becomes the hand, and the iPad gets table controls');

    await phone.goto(BASE); await visible(button(phone, 'Keep hand'));
    await ipad.goto('about:blank'); await ipad.goto(BASE); await visible(ipad.locator(CARD));
    step('both devices remember their role at the plain address');

    await button(phone, 'Open or copy the iPad board link').tap();
    await button(phone, 'Make a new board link…').tap(); await button(phone, 'Replace board links').tap();
    await phone.getByRole('dialog').getByLabel('Close').tap();
    await ipad.waitForTimeout(1500);
    await ipad.goto(`${BASE}/?choose`);
    await ipad.getByRole('button', { name: /^Hand/ }).tap();
    await visible(ipad.getByRole('dialog').getByRole('heading', { name: 'Connect the board' }));
    await button(ipad, 'Continue to my deck').tap();
    await button(ipad, 'Use this device as the board instead').tap();
    await ipad.waitForURL(/\/board/);
    step('a device can change its role');
  }
  { // --- Hand first
    const { ipad, phone } = await devices();
    await phone.goto(BASE);
    await phone.getByRole('button', { name: /^Hand/ }).tap();
    await visible(phone.getByAltText('QR code for the board link'));
    await phone.screenshot({ path: `${SHOTS}/hand-first.png` });
    await button(phone, 'Table controls').tap(); await button(phone, 'Enable table controls').tap();
    const link = await phone.getByLabel('Table link', { exact: true }).inputValue();
    await ipad.goto(link);
    await visible(ipad.getByRole('heading', { name: 'Connected to your phone' }));
    await visible(phone.getByRole('dialog').getByText('Board connected.'));
    await button(phone, 'Continue to my deck').tap();
    await demo(phone);
    await visible(ipad.locator(CARD));
    await visible(button(ipad, 'Lock board'));
    step('hand first: the iPad scans the phone and shows the board once a game starts');
  }
  { // --- Ways to end up on the wrong screen
    const { ipad, phone } = await devices();
    await ipad.goto(BASE); await ipad.getByRole('button', { name: /^Board/ }).tap();
    const secret = await ipad.evaluate(() => sessionStorage.getItem('boardcast-join'));
    await phone.goto(BASE);
    await visible(phone.getByRole('heading', { name: 'What is this device?' }));
    await phone.evaluate((h) => { location.hash = h; }, `#join.${secret}`);
    await button(phone, 'Connect view only').tap();
    await visible(ipad.getByRole('heading', { name: 'Connected to your phone' }));
    step('a code opened in a tab that is still asking connects too');
    await button(phone, 'Use this device as the board instead').tap(); // by mistake
    await visible(phone.getByAltText('QR code that connects a phone to this board'));
    await button(phone, 'Use this device for my hand instead').tap();
    await visible(phone.getByRole('status').getByText('Board connected.'));
    await phone.goto(ipad.url());
    await phone.reload();
    await visible(phone.getByRole('heading', { name: 'This device is your hand' }));
    await button(phone, 'Back to my hand').tap();
    await demo(phone);
    await visible(ipad.locator(CARD));
    step('a phone showing the board by mistake says so and leads back to the hand');
  }
  console.log('\nPairing test passed.');
} finally {
  await browser.close();
  server.kill();
}
