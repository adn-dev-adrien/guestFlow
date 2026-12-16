// specs/options/option-day-evening-prices.md rule 8 — a voucher follows exactly the bath's logic: its options are valued at the voucher's band and period, and at use at the slot's; the
// slot's total (session + options) against the voucher's reference gives the one supplement (one line, one cause), the same free drink and the same tags.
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
s.settingsStore.set('leftoverDrinkArticleRef', `option:${s.ids.drink}`);

const GRID = { weekDay: 10, weekEvening: 16, weekendDay: 12, weekendEvening: 25 };
const setBoard = (over) => {
  const row = { momentPricing: 1, momentPrices: JSON.stringify(GRID), price: GRID.weekDay, ...over };
  s.db.prepare('UPDATE options SET momentPricing = @momentPricing, momentPrices = @momentPrices, price = @price, momentClockResourceId = @clock WHERE id = @id').run({ ...row, id: s.ids.board, clock: s.ids.bath });
};
const withBoard = (slug, band) => s.create({
  ...s.hour, name: slug, slug, composition: { resourceId: s.ids.bath, band, minutes: 60, options: [{ articleRef: `option:${s.ids.board}`, qty: 1 }] }, periods: ['week', 'weekend'],
});
const setRates = (over) => s.db.prepare(`UPDATE resources SET ${Object.keys(over).map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`).run({ ...over, id: s.ids.bath });

withBoard('plateau-jour', 'day');
withBoard('plateau-soir', 'evening');
const slotOf = (voucher, date, start) => s.slotsOf(voucher, date)[start];

test('a slot of the voucher\'s own moment is « Inclus »: the options at the slot cost what they cost at the voucher', () => {
  setBoard();
  const v = s.sell('plateau-jour', 'week');
  const slot = slotOf(v, f.TUESDAY, '11:00');
  assert.deepEqual([slot.tag, slot.supplementCents], ['in', 0]);
});

test('rule 8 — a day voucher on a week evening slot owes one supplement: the session (70 − 50) and the options (16 − 10) together', () => {
  setBoard();
  const v = s.sell('plateau-jour', 'week');
  const slot = slotOf(v, f.TUESDAY, '19:00');
  assert.deepEqual([slot.tag, slot.supplementCents, slot.supplementLabel], ['supplement', 2600, 'Supplément soirée']);
  const recap = s.quoteOf(v, f.TUESDAY, '19:00');
  assert.equal(recap.ok, true);
  assert.deepEqual(recap.data.supplement, { label: 'Supplément soirée', cents: 2600 });
  assert.equal(recap.data.dueCents, 2600, 'one amount to pay, never a second supplement for the options');
});

test('rule 8 — the supplement is judged on the session and the options together: a weekend that costs more only through the options is named « week-end »', () => {
  setRates({ hourlyExternalWeekendDayRate: 50, hourlyExternalWeekendEveningRate: 70 });
  setBoard();
  const v = s.sell('plateau-jour', 'week');
  const slot = slotOf(v, f.SATURDAY, '11:00');
  assert.deepEqual([slot.supplementCents, slot.supplementLabel], [200, 'Supplément week-end']);
  setRates({ hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90 });
});

test('rule 8 — an evening voucher on a cheaper slot: what is left (session + options) gives the drink, no supplement', () => {
  setBoard();
  const v = s.sell('plateau-soir', 'week');
  const slot = slotOf(v, f.TUESDAY, '11:00');
  assert.deepEqual([slot.supplementCents, slot.tag], [0, 'drink']);
});

test('rule 5 — at use the options are priced at the slot\'s moment: the recap shows the held option at its evening price', () => {
  setBoard();
  const v = s.sell('plateau-jour', 'week');
  const recap = s.quoteOf(v, f.TUESDAY, '19:00');
  const board = recap.data.included.find((line) => line.articleRef === `option:${s.ids.board}`);
  assert.equal(board.valueCents, 1600);
});

test('a voucher whose options are not priced by moment is compared on the session alone, as before', () => {
  setBoard({ momentPricing: 0, price: 10 });
  const v = s.sell('plateau-jour', 'week');
  const slot = slotOf(v, f.TUESDAY, '19:00');
  assert.deepEqual([slot.supplementCents, slot.supplementLabel], [2000, 'Supplément soirée']);
});

// specs/options/option-day-evening-prices.md rule 10 bis — a gift voucher campaign has its band and its period(s): the add-ons it offers are shown at that band, at the period the buyer picks
// (one table per period when it offers both), and the price request answers the same figure. Never a « dès », never a figure the voucher will not cost.
const addOnRef = `option:${s.ids.board}`;
let addOnCampaigns = false;
const withAddOn = (slug, band, periods) => s.create({
  ...s.hour, name: slug, slug, addOns: [addOnRef], composition: { resourceId: s.ids.bath, band, minutes: 60, options: [] }, periods,
});
const prepareAddOns = () => {
  setBoard();
  if (addOnCampaigns) return;
  addOnCampaigns = true;
  withAddOn('jour-deux', 'day', ['week', 'weekend']);
  withAddOn('soir-deux', 'evening', ['week', 'weekend']);
  withAddOn('jour-semaine', 'day', ['week']);
};
const offered = async (slug) => { prepareAddOns(); return (await s.api.offerService.offer()).campaigns.find((c) => c.slug === slug); };
const centsOf = (list) => list.find((a) => a.articleRef === addOnRef).prices[0].cents;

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
  prepareAddOns();
  for (const [slug, period, expected] of [['jour-deux', 'weekend', 1200], ['jour-deux', 'week', 1000], ['soir-deux', 'weekend', 2500]]) {
    const answer = s.api.offerService.price({ slug, period, addOns: [{ articleRef: addOnRef, qty: 1 }] });
    assert.equal(answer.lines.find((l) => l.kind === 'addOn').totalCents, expected, `${slug} ${period}`);
  }
});
