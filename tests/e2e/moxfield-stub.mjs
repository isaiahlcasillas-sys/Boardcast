// Loaded into the real production server by moxfield.mjs. Stands in for Moxfield only.
const real = globalThis.fetch;
const c = (quantity, name, set, cn, more) => ({ quantity, card: { name, set, cn }, ...more });
const board = (...cards) => ({ count: cards.length, cards: Object.fromEntries(cards.map((x, i) => [i, x])) });
const deck = {
  name: 'Partners in Secret',
  boards: {
    commanders: board(c(1, 'Thrasios, Triton Hero', 'c16', '46'), c(1, 'Tymna the Weaver', 'c16', '48')),
    mainboard: board(c(1, 'Sol Ring', 'cmm', '410'), c(1, 'Delver of Secrets // Insectile Aberration', 'isd', '51'),
      c(96, 'Forest', 'mdd', '301', { printingData: [{ quantity: 50, card: { set: 'mdd', cn: '301' } }, { quantity: 46, card: { set: 'cmm', cn: '449' } }] })),
    sideboard: board(c(1, 'Negate', 'm20', '69')), maybeboard: board(c(1, 'Opt', 'xln', '65')), tokens: board(c(1, 'Treasure', 'txln', '7')),
  },
};
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api2.moxfield.com/')) return real(url, init);
  if (init.headers['User-Agent'] !== 'approved-for-test') return new Response('', { status: 403 });
  return String(url).endsWith('/goodDeck1234567890ab') ? Response.json(deck) : new Response('{}', { status: 404 });
};
