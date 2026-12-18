require('./isolatedDb');
// specs/payments/cancellation-insurance.md §3.3 — what the public API ships to the WordPress widget.
//
// The catalogue half runs on stubbed models (like public-options-grouped.unit.test.js). The quote
// half deliberately does NOT stub the pricing engine or the options model: it wires the REAL engine
// and the REAL model onto an in-memory database, because the one property worth proving is that the
// preview amount shown beside the Oui/Non choice equals the amount actually billed.

const test = require('node:test');
const assert = require('node:assert/strict');

// The public boundary refuses a stay starting before today (specs/site/public-api.md rule 8) and these
// fixtures' dates are fixed: today is pinned before all of them.
require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2026-01-01';
const Module = require('module');

const { buildModel } = require('../../../domains/catalogue/models/optionsModel');
const { offerInsurance, withdrawInsurance } = require('../../../tests/insuranceOfferFixture');
const { testDb, settings, property, option, insertRow } = require('../../../tests/testDb');

// The insurance is offered while a plugin prices it (specs/plugins/plugins-phase-3b-neat.md rule 5).
test.before(() => offerInsurance());
test.after(() => withdrawInsurance());

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

const { fakeRes } = require('../../../tests/fakeRes');

// ---------------------------------------------------------------- catalogue

function listOptions(options, offeredDefaultIds = []) {
  const controller = withMocks({
    '../../database': { prepare: () => ({ get: () => ({ 1: 1 }), all: () => offeredDefaultIds.map((id) => ({ optionId: id })) }) },
    '../../domains/catalogue/models/optionsModel': { listForProperty: () => options },
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
  }, () => {
    const m = '../controllers/publicCatalogController';
    delete require.cache[require.resolve(m)];
    return require(m);
  });
  const res = fakeRes();
  controller.listOptions({ params: { id: '1' } }, res);
  assert.equal(res.statusCode, 200);
  return res.body.data;
}

const INSURANCE = {
  id: 42, title: 'Assurance annulation', description: 'Garantie annulation.',
  priceType: 'percent_of_stay', price: 4, isCancellationInsurance: 1,
};

test('the insurance leaves the supplements lists and gets its own block', async () => {
  const data = listOptions([
    { id: 1, title: 'Ménage', priceType: 'per_stay', price: 80 },
    { id: 2, title: 'Planche S', priceType: 'per_stay', price: 17, category: 'Restauration' },
    INSURANCE,
  ]);
  assert.deepEqual(data.ungrouped.map((o) => o.title), ['Ménage'], 'never one row among the extras');
  assert.deepEqual(data.groups.flatMap((g) => g.options.map((o) => o.title)), ['Planche S']);
  assert.equal(data.cancellationInsurance.optionId, 42);
  assert.equal(data.cancellationInsurance.percent, 4);
  assert.equal(data.cancellationInsurance.priceLabel, '4 % du montant du séjour');
  assert.equal(data.cancellationInsurance.amount, null, 'no stay yet → no amount, the label stands in');
});

test('an unpriced insurance is not an offer — no block, so nothing to answer', async () => {
  const data = listOptions([{ ...INSURANCE, price: 0 }]);
  assert.equal(data.cancellationInsurance, null);
  assert.deepEqual(data.ungrouped, []);
});

test('no insurance configured at all → null', async () => {
  const data = listOptions([{ id: 1, title: 'Ménage', priceType: 'per_stay', price: 80 }]);
  assert.equal(data.cancellationInsurance, null);
});

test('an insurance hidden from clients or offered by default is not sold', async () => {
  assert.equal(listOptions([{ ...INSURANCE, displayToClient: 0 }]).cancellationInsurance, null);
  assert.equal(listOptions([INSURANCE], [42]).cancellationInsurance, null);
});

test('a flat-price insurance gets a euro label instead of a percentage', async () => {
  const data = listOptions([{ ...INSURANCE, priceType: 'per_stay', price: 25 }]);
  assert.equal(data.cancellationInsurance.priceLabel, '25 € au séjour');
  assert.equal(data.cancellationInsurance.percent, null);
});

// -------------------------------------------------------------------- quote

function quoteDb({ percent = 4 } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Aventura Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, label: 'Tarif', pricePerNight: 100, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' });
  if (percent > 0) {
    option(db, { id: 42, title: 'Assurance annulation', description: 'Garantie annulation.', priceType: 'percent_of_stay', price: percent, isCancellationInsurance: 1 });
    insertRow(db, 'property_options', { propertyId: 1, optionId: 42 });
  }
  return db;
}

// `quote` is async since the Neat-derived pricing resolution (neat-cancellation-insurance rule 13).
async function publicQuote(db, body) {
  const controller = withMocks({
    '../../database': db,
    '../../domains/catalogue/models/optionsModel': buildModel(db),
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
    '../../domains/catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
  }, () => {
    const m = '../controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    return require(m);
  });
  const res = fakeRes();
  await controller.quote({ body }, res);
  return res;
}

const STAY = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04', // 3 nights × 100 €
  adults: 2, children: 0, teens: 0, babies: 0,
};

test('the quote prices the insurance even when the visitor has not taken it', async () => {
  const db = quoteDb();
  const res = await publicQuote(db, { ...STAY, options: [] });
  assert.equal(res.statusCode, 200);
  const ins = res.body.data.cancellationInsurance;
  assert.equal(ins.amount, 12, '4 % of the 300 € stay, shown beside the Oui/Non choice');
  assert.equal(ins.selected, false);
  assert.equal(res.body.data.optionsTotal, 0, 'a preview is not a sale');
  db.close();
});

test('the previewed amount is the billed amount — they cannot diverge', async () => {
  const db = quoteDb();
  const preview = (await publicQuote(db, { ...STAY, options: [] })).body.data.cancellationInsurance;
  const taken = (await publicQuote(db, { ...STAY, options: [{ optionId: 42, quantity: 1 }] })).body.data;
  assert.equal(taken.cancellationInsurance.selected, true);
  assert.equal(taken.cancellationInsurance.amount, preview.amount);
  assert.equal(taken.options.find((o) => o.optionId === 42).total, preview.amount);
  assert.equal(taken.optionsTotal, 12);
  assert.equal(taken.totalStayPrice, 312);
  db.close();
});

test('the premium follows the stay — a longer stay costs more to insure', async () => {
  const db = quoteDb();
  const week = (await publicQuote(db, { ...STAY, endDate: '2026-05-08', options: [] })).body.data;
  assert.equal(week.cancellationInsurance.amount, 28, '4 % of 7 nights × 100 €');
  db.close();
});

test('no insurance configured → no block in the quote either', async () => {
  const db = quoteDb({ percent: 0 });
  const res = await publicQuote(db, { ...STAY, options: [] });
  assert.equal(res.body.data.cancellationInsurance, null);
  db.close();
});

// The default tariff is per-night (specs/payments/cancellation-insurance.md §3.2 rule 13): the site must
// announce « 3 € par nuit » and preview the same amount the engine will bill.

test('a per-night insurance is announced by the night', async () => {
  const data = listOptions([{ ...INSURANCE, priceType: 'per_night', price: 3 }]);
  assert.equal(data.cancellationInsurance.priceLabel, '3 € par nuit');
  assert.equal(data.cancellationInsurance.percent, null);
  assert.equal(data.cancellationInsurance.amount, null, 'no stay yet → the label stands in');
});

test('a per-night insurance previews and bills the same nights', async () => {
  const db = quoteDb();
  db.prepare("UPDATE options SET priceType = 'per_night', price = 3 WHERE id = 42").run();
  const preview = (await publicQuote(db, { ...STAY, options: [] })).body.data.cancellationInsurance;
  assert.equal(preview.amount, 9, '3 € × the 3 nights');
  const taken = (await publicQuote(db, { ...STAY, options: [{ optionId: 42, quantity: 1 }] })).body.data;
  assert.equal(taken.cancellationInsurance.amount, 9);
  assert.equal(taken.optionsTotal, 9);
  assert.equal(taken.totalStayPrice, 309);
  db.close();
});

test('a visitor cannot inflate a per-night insurance with a quantity', async () => {
  const db = quoteDb();
  db.prepare("UPDATE options SET priceType = 'per_night', price = 3 WHERE id = 42").run();
  const taken = (await publicQuote(db, { ...STAY, options: [{ optionId: 42, quantity: 9 }] })).body.data;
  assert.equal(taken.optionsTotal, 9, 'the engine clamps the yes/no line to the stay');
  db.close();
});
