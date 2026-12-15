// specs/options/option-day-evening-prices.md rule 10 bis — a gift voucher campaign has its band and its period(s): the add-ons it offers are shown at that band, at the period the buyer picks
// (one table per period when it offers both), and the price request answers the same figure. Never a « dès », never a figure the voucher will not cost.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const f = require('./periodFixtures');
const { setMomentClock } = require('../../../domains/catalogue/ports/momentClockProvider');
const { createMomentClock } = require('../../hourly-resources/momentClock');

const s = f.setup();
setMomentClock(createMomentClock(() => s.db));
test.after(() => setMomentClock(null));

const GRID = { weekDay: 10, weekEvening: 16, weekendDay: 12, weekendEvening: 25 };
s.db.prepare('UPDATE options SET momentPricing = 1, momentPrices = ?, price = ?, momentClockResourceId = ? WHERE id = ?').run(JSON.stringify(GRID), GRID.weekDay, s.ids.bath, s.ids.board);
const ref = `option:${s.ids.board}`;
const withAddOn = (slug, band, periods) => s.create({
  ...s.hour, name: slug, slug, addOns: [ref], composition: { resourceId: s.ids.bath, band, minutes: 60, options: [] }, periods,
});
withAddOn('jour-deux', 'day', ['week', 'weekend']);
withAddOn('soir-deux', 'evening', ['week', 'weekend']);
withAddOn('jour-semaine', 'day', ['week']);
const offered = async (slug) => (await s.api.offerService.offer()).campaigns.find((c) => c.slug === slug);
const centsOf = (list) => list.find((a) => a.articleRef === ref).prices[0].cents;

test('rule 10 bis — a day campaign that offers both periods shows the Journée price of each: week 10 €, weekend 12 €; the top-level table is the cheapest period\'s', async () => {
  const view = await offered('jour-deux');
  assert.deepEqual([centsOf(view.addOnsByPeriod.week), centsOf(view.addOnsByPeriod.weekend), centsOf(view.addOns)], [1000, 1200, 1000]);
});

test('rule 10 bis — an evening campaign shows the Soirée prices: week 16 €, weekend 25 €', async () => {
  const view = await offered('soir-deux');
  assert.deepEqual([centsOf(view.addOnsByPeriod.week), centsOf(view.addOnsByPeriod.weekend)], [1600, 2500]);
});

test('rule 10 bis — no table is a « dès »: the campaign knows its moment', async () => {
  for (const slug of ['jour-deux', 'soir-deux', 'jour-semaine']) {
    const view = await offered(slug);
    for (const list of [view.addOns, ...Object.values(view.addOnsByPeriod)]) assert.ok(list.every((a) => a.fromPrice === undefined), slug);
  }
});

test('rule 10 bis — a campaign that sells one period shows that period\'s price alone', async () => {
  const view = await offered('jour-semaine');
  assert.deepEqual([Object.keys(view.addOnsByPeriod), centsOf(view.addOns)], [['week'], 1000]);
});

test('rule 10 bis — the price request carries the period picked and answers the figure the page showed', async () => {
  for (const [slug, period, expected] of [['jour-deux', 'weekend', 1200], ['jour-deux', 'week', 1000], ['soir-deux', 'weekend', 2500]]) {
    const answer = s.api.offerService.price({ slug, period, addOns: [{ articleRef: ref, qty: 1 }] });
    assert.equal(answer.lines.find((l) => l.kind === 'addOn').totalCents, expected, `${slug} ${period}`);
  }
});
