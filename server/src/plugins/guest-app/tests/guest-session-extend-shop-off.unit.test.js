// specs/guest-app/guest-app-bath-session-access.md rule 19 (loop December R1, guest-app-bath-demo-1 and -3) — « Prolonger d'une heure » is offered and payable whatever the shop module: its quote carries the
// payment words and the end hour in the guest's language, so the sheet never asks `/shop`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins } = require('./guestAppFixtures');
const { defaultModules } = require('../bathModules');
const { DAY, move, startBath } = require('./bathSessionFixtures');
const { askExtend } = require('./sessionExtendAsk');

const GUEST = '/public/v1/guest';

async function withBath(fn, options) {
  const ctx = await startBath(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const shopOff = (modules) => modules.map((m) => (m.key === 'shop' ? { ...m, on: false } : m));

test('rule 19: with the shop module off the extension is still quoted with its payment words, and can be taken', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  ctx.spaces.save(5, { enabled: true, modules: shopOff(defaultModules()) }, new Date('2099-01-01T00:00:00Z'));
  move(ctx, DAY, '19:30');
  await ctx.open();
  assert.equal((await ctx.call('GET', `${GUEST}/shop`)).status, 404, 'premise: the shop is off');
  const quote = await ctx.call('POST', `${GUEST}/session/extend/quote`);
  assert.equal(quote.status, 200);
  assert.deepEqual([quote.body.data.canPayCard, quote.body.data.noteLabel, quote.body.data.untilLabel], [true, 'Régler sur place', '22 h']);
  assert.equal((await askExtend(ctx.call, GUEST, 'note')).status, 200);
  restore();
}));

test('rule 19: the quote says the end the way the card does, in English too, and no card when no provider is active', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  const quote = await ctx.call('POST', `${GUEST}/session/extend/quote?lang=en`);
  assert.deepEqual([quote.body.data.untilLabel, quote.body.data.noteLabel], ['22:00', 'Pay on site']);
  assert.equal(quote.body.data.canPayCard, false);
}));
