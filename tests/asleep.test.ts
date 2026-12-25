import { expect, it } from 'vitest';
import { sendAction } from '../src/board/table.ts';
import { g, ipad, pair, phone, pub, ring, setPhoneNet, until } from './table-harness.ts';

it('drops touches made while the phone was asleep instead of applying them later', async () => {
  setPhoneNet(async () => { throw new TypeError('asleep'); });
  phone.inbox.kick();
  await new Promise((r) => setTimeout(r, 200)); // let the server see the old connection close
  expect(await sendAction(pair().id, pair().table, { type: 'tap', cards: [pub(ring)], tapped: true }, ipad)).toEqual({ status: 'expired' });
  setPhoneNet((_u, go) => go());
  phone.connect();
  await new Promise((r) => setTimeout(r, 500));
  expect(g().cards[ring].tapped).toBe(false);
}, 12_000);

it('refuses a touch that was delivered just before iOS froze the page', async () => {
  // The reply reaches the phone, but its code only runs six seconds later.
  setPhoneNet(async (url, go) => {
    const res = await go();
    if (url.endsWith('/actions/next')) await new Promise((r) => setTimeout(r, 6000));
    return res;
  });
  phone.inbox.kick();
  const outcome = await sendAction(pair().id, pair().table, { type: 'tap', cards: [pub(ring)], tapped: true }, ipad);
  expect(['unconfirmed', 'rejected']).toContain(outcome.status);
  await new Promise((r) => setTimeout(r, 1000));
  expect(g().cards[ring].tapped).toBe(false);
}, 12_000);


it('refuses a touch while the phone cannot publish the result', async () => {
  setPhoneNet(async (url, go) => { if (url.endsWith('/actions/next')) return go(); throw new TypeError('no uplink'); });
  phone.sync.kick();
  await until(() => phone.view.status === 'offline');
  expect(await sendAction(pair().id, pair().table, { type: 'tap', cards: [pub(ring)], tapped: true }, ipad)).toEqual({ status: 'rejected', reason: 'late' });
  expect(g().cards[ring].tapped).toBe(false);
});
