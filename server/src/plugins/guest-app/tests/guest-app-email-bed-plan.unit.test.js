// specs/emails/pre-arrival-app-entries.md rules 1, 3, 6 — what the stay app tells the pre-arrival e-mails: the state of the bed plan, the last open day, the cot on offer,
// and whether a lodging has a plan at all. Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PLAN, SEND, db, openBeds, putBeds,
} = require('./bedPlanFixtures');
const baby = require('./babyBedFixtures');
const { stayAppEmailContext } = require('../emailContext');

async function withBeds(args, fn) {
  const ctx = await openBeds(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}
const stateOf = (ctx) => ctx.api.emailEntries(ctx.stayId).bedPlan;
const dayBefore = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
const DEADLINE = dayBefore(new Date().toISOString().slice(0, 10), -30);

test('rule 1: a plan, linen, the beds open, nothing entered: toFill, with the last open day (3 days before the arrival)', () => withBeds({}, async (ctx) => {
  assert.deepEqual(stateOf(ctx), { state: 'toFill', deadline: dayBefore(ctx.startDate, 3) });
}));

test('rule 1: everyone placed: done; travellers added after: toFill again', () => withBeds({ adults: 8 }, async (ctx) => {
  assert.equal((await putBeds(ctx, SEND)).status, 200);
  assert.equal(stateOf(ctx).state, 'done');
  db.prepare('UPDATE reservations SET adults = 9 WHERE id = ?').run(ctx.stayId);
  assert.equal(stateOf(ctx).state, 'toFill');
}));

test('rule 1: a cot booked after the validation is still to place: toFill again', () => withBeds({ adults: 8, babies: 1 }, async (ctx) => {
  assert.equal((await putBeds(ctx, SEND)).status, 200);
  assert.equal(stateOf(ctx).state, 'done');
  db.prepare('UPDATE reservations SET babyBeds = 1 WHERE id = ?').run(ctx.stayId);
  assert.equal(stateOf(ctx).state, 'toFill');
}));

test('rule 1: no plan, no bed linen, or the beds frozen: nothing', async () => {
  await withBeds({ plan: null }, async (ctx) => assert.equal(stateOf(ctx), null));
  await withBeds({ linen: false }, async (ctx) => assert.equal(stateOf(ctx), null));
  await withBeds({ daysAhead: 3 }, async (ctx) => assert.equal(stateOf(ctx).state, 'toFill', 'D-3 is still open'));
  await withBeds({ daysAhead: 2 }, async (ctx) => assert.equal(stateOf(ctx), null, 'D-2: closed'));
});

test('rule 1: the plugin declares its state through the e-mail context, only with the app\'s own link', () => {
  const entries = { bedPlan: { state: 'toFill', deadline: DEADLINE }, cotInApp: true };
  const own = stayAppEmailContext({ stayUrl: 'https://app.example.test/s/abc', gateUrl: null, ...entries });
  assert.equal(own.tokens.bedPlanDeadline, DEADLINE);
  assert.deepEqual([own.flags.hasBedPlanToFill, own.flags.hasBedPlanDone, own.flags.hasBabyBedInApp], [true, false, true]);
  const done = stayAppEmailContext({ stayUrl: 'https://app.example.test/s/abc', gateUrl: null, bedPlan: { state: 'done', deadline: DEADLINE } });
  assert.deepEqual([done.flags.hasBedPlanToFill, done.flags.hasBedPlanDone, done.flags.hasBabyBedInApp], [false, true, false]);
  const gateOnly = stayAppEmailContext({ stayUrl: '', gateUrl: 'https://gate.example.test/k', ...entries });
  assert.equal(gateOnly.tokens.bedPlanDeadline, '');
  assert.deepEqual([gateOnly.flags.hasBedPlanToFill, gateOnly.flags.hasBedPlanDone, gateOnly.flags.hasBabyBedInApp], [false, false, false]);
});

test('rule 3: the cot is offered in the app while a baby has none, and no longer once booked', async () => {
  const open = await baby.openBaby({ babies: 1, babyBeds: 0, daysAhead: 10 });
  try {
    assert.equal(open.api.emailEntries(open.stayId).cotInApp, true);
    db.prepare('UPDATE reservations SET babyBeds = 1 WHERE id = ?').run(open.stayId);
    assert.equal(open.api.emailEntries(open.stayId).cotInApp, false);
  } finally {
    await open.close();
  }
  const noBaby = await baby.openBaby({ babies: 0, daysAhead: 10 });
  try {
    assert.equal(noBaby.api.emailEntries(noBaby.stayId).cotInApp, false);
  } finally {
    await noBaby.close();
  }
});

test('rule 6: a lodging has a bed plan or not, whatever the stay', async () => {
  await withBeds({}, async (ctx) => assert.equal(ctx.api.hasBedPlan(ctx.propertyId), true));
  await withBeds({ plan: null }, async (ctx) => assert.equal(ctx.api.hasBedPlan(ctx.propertyId), false));
});
