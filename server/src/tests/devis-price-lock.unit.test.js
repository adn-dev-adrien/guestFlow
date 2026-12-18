/**
 * specs/devis/devis-extras-parity-and-price-lock.md §3 rules 13-16 — a quote holds its price until it expires.
 *
 * A devis is a price promise with an end date: re-opening and re-saving a VALID one must not move a
 * cent, even if the tariff has been raised in the meantime; once the validity date is past, the same
 * save re-prices everything at the current tariffs and re-issues a fresh window.
 */

const { todayIso: localTodayIso } = require('../shared/localDate');
const test = require('node:test');
const assert = require('node:assert/strict');

const { FAR_YEAR } = require('./farYearFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { isDevisExpired, computeValidUntil } = require('../domains/pricing/utils/devisValidity');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

const CLEANING = 1;

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30 });
  let serial = 0;
  db.generateDevisNumber = () => `D-LOCK-${++serial}`;
  property(db, { id: 1, name: 'Aventura Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: CLEANING, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: CLEANING });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

// Far-future stay so `validUntil` is driven by quoteValidityDays, not by the startDate − 2 cap.
const BASE = {
  propertyId: 1,
  clientId: 1,
  startDate: `${FAR_YEAR}-07-10`,
  endDate: `${FAR_YEAR}-07-13`,
  adults: 2,
  platform: 'direct',
  selectedOptions: [{ optionId: CLEANING, quantity: 1 }],
};

// Raise every price after the quote was issued.
function raiseTariffs(db) {
  db.prepare('UPDATE pricing_rules SET pricePerNight = 200 WHERE propertyId = 1').run();
  db.prepare('UPDATE options SET price = 200 WHERE id = ?').run(CLEANING);
}

function expire(db, devisId) {
  db.prepare("UPDATE reservations SET validUntil = '2020-01-01' WHERE id = ?").run(devisId);
}

test('a VALID devis keeps its quoted prices across a tariff rise (rule 13)', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  const quotedTotal = created.data.finalPrice;
  assert.equal(quotedTotal, 380); // 3 × 100 + 80

  raiseTariffs(db);
  const updated = model.update(created.data.id, { ...BASE, notes: 'rappel client' });

  assert.equal(updated.data.finalPrice, quotedTotal, 'the guest was quoted 380 € and still owes 380 €');
  assert.equal(updated.data.options.find((o) => Number(o.optionId) === CLEANING).totalPrice, 80);
});

test('an EXPIRED devis is re-priced at the current tariffs (rule 14)', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  raiseTariffs(db);
  expire(db, created.data.id);

  const updated = model.update(created.data.id, { ...BASE, notes: 'relance' });

  assert.equal(updated.data.finalPrice, 800); // 3 × 200 + 200
  assert.equal(updated.data.options.find((o) => Number(o.optionId) === CLEANING).totalPrice, 200);
});

test('saving an expired devis re-issues a validity window (rule 14)', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  expire(db, created.data.id);

  const updated = model.update(created.data.id, { ...BASE });
  const today = localTodayIso();

  assert.equal(isDevisExpired(updated.data.validUntil, today), false, 'the refreshed quote is valid again');
  assert.equal(updated.data.expired, false);
  assert.equal(updated.data.pricingLocked, true);
});

test('« Actualiser les tarifs » re-prices a still-valid devis on demand (rule 15)', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  raiseTariffs(db);

  const updated = model.update(created.data.id, { ...BASE, refreshPricingToCurrent: true });

  assert.equal(updated.data.finalPrice, 800, 'the operator explicitly asked for today\'s tariffs');
});

test('moving the stay dates drops the lock — those prices were for other nights', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  raiseTariffs(db);

  const updated = model.update(created.data.id, { ...BASE, startDate: `${FAR_YEAR}-08-10`, endDate: `${FAR_YEAR}-08-13` });

  assert.equal(updated.data.finalPrice, 800);
});

test('findById exposes the validity verdict the fiche renders (rule 16)', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);

  const fresh = model.findById(created.data.id);
  assert.equal(fresh.expired, false);
  assert.equal(fresh.pricingLocked, true);
  assert.ok(fresh.validUntil, 'a date to show in the chip');

  expire(db, created.data.id);
  const stale = model.findById(created.data.id);
  assert.equal(stale.expired, true);
  assert.equal(stale.pricingLocked, false);
});

test('a legacy devis with no validUntil is treated as expired, and gets one on the first save', () => {
  const { model, db } = freshModel();
  const created = model.create(BASE);
  db.prepare('UPDATE reservations SET validUntil = NULL WHERE id = ?').run(created.data.id);
  raiseTariffs(db);

  assert.equal(model.findById(created.data.id).expired, true);
  const updated = model.update(created.data.id, { ...BASE });
  assert.equal(updated.data.finalPrice, 800, 'an undated quote cannot freeze a price');
  assert.ok(updated.data.validUntil);
});

test('isDevisExpired: the validity date is inclusive', () => {
  assert.equal(isDevisExpired('2026-08-14', '2026-08-14'), false); // date-literal-ok: pure input
  assert.equal(isDevisExpired('2026-08-13', '2026-08-14'), true); // date-literal-ok: pure input
  assert.equal(isDevisExpired(null, '2026-08-14'), true); // date-literal-ok: pure input
  assert.equal(isDevisExpired('', '2026-08-14'), true); // date-literal-ok: pure input
  assert.equal(isDevisExpired('pas-une-date', '2026-08-14'), true); // date-literal-ok: pure input
});

test('computeValidUntil still caps at startDate − 2 days', () => {
  assert.equal(computeValidUntil({ createdAtIsoDate: '2026-08-01', startDateIso: '2026-08-10', quoteValidityDays: 30 }), '2026-08-08'); // date-literal-ok: pure input
  assert.equal(computeValidUntil({ createdAtIsoDate: '2026-08-01', startDateIso: '2030-08-10', quoteValidityDays: 30 }), '2026-08-31'); // date-literal-ok: pure input
});
