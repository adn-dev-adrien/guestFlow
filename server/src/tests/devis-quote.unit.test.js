// devisQuote — the online full-payment amount for a public devis (specs/site/public-online-payment.md,
// specs/payments/deposit-blocks-the-dates.md rule 18).
// SENSITIVE: the guest must be charged EXACTLY what the payment then records — the stored acompte plus
// the stored solde, i.e. the pre-arrival amount of the quote they agreed to (tourist tax included unless
// paid on arrival, arrival-complement lines excluded) — never a fresh engine recompute (which can drift,
// e.g. auto-add a "Linge de lit" option the quote never showed).
//
// Part A: fullPaymentCents / fullPaymentComponents (stubbed) — the agreed-amount rule, the tax line, the
//         anti-drift guarantee, and the fallback.
// Part B: recomputeDevisQuote over the REAL pricing engine — proves the engine prices options/resources
//         and the tourist tax correctly (this is what feeds the stored devis amounts at creation).

const test = require('node:test');
const assert = require('node:assert/strict');

const { recomputeDevisQuote, fullPaymentCents, fullPaymentComponents } = require('../domains/devis/utils/devisQuote');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow, property, option } = require('./testDb');

// ---------- Part A: agreed amount + tax decision + anti-drift + fallback ----------

// devisModel.findById returns the SAVED devis row (the amounts the guest saw); calc only feeds the
// collectedOnArrival flag.
const deps = ({ devis, onArrival = false, recomputeFinalPrice }) => ({
  database: { prepare: () => ({ get: () => ({ vatRate: 10 }), all: () => [] }) },
  devisModel: { findById: () => devis },
  calc: () => ({ finalPrice: recomputeFinalPrice != null ? recomputeFinalPrice : (devis && devis.finalPrice), touristTaxCollectedOnArrival: onArrival }),
});

test('charges the stored acompte + solde — the pre-arrival amount, tourist tax included', () => {
  const devis = { finalPrice: 782.40, touristTaxTotal: 7.20, depositAmount: 0, balanceAmount: 789.60 };
  assert.equal(fullPaymentCents(deps({ devis }), 1, devis), 78960); // 789,60 €
});

test('a line routed to the arrival complement is NOT charged now (it is asked for on arrival)', () => {
  // 3 nights × 100 + ménage 80 in the Complément, tax 6: finalPrice 380, solde 306, complement 80.
  const devis = { finalPrice: 380, touristTaxTotal: 6, depositAmount: 0, balanceAmount: 306, complementAmount: 80 };
  assert.equal(fullPaymentCents(deps({ devis }), 1, devis), 30600, 'never finalPrice + tax = 386');
  const basket = fullPaymentComponents(deps({ devis }), 1, devis);
  assert.deepEqual(basket.components.map((c) => [c.grossCents, c.taxable]), [[30000, true], [600, false]]);
});

test('an acompte on the devis: the full payment covers acompte + solde', () => {
  const devis = { finalPrice: 440, touristTaxTotal: 6, depositAmount: 132, balanceAmount: 314 };
  assert.equal(fullPaymentCents(deps({ devis }), 1, devis), 44600);
});

test('collected on arrival → the solde carries no tax, and the basket has no tax line', () => {
  const devis = { finalPrice: 782.40, touristTaxTotal: 7.20, depositAmount: 0, balanceAmount: 782.40 };
  assert.equal(fullPaymentCents(deps({ devis, onArrival: true }), 1, devis), 78240);
  const basket = fullPaymentComponents(deps({ devis, onArrival: true }), 1, devis);
  assert.deepEqual(basket.components.map((c) => c.grossCents), [78240]);
});

test('REGRESSION: a drifting engine recompute (auto-added option) must NOT change the charge', () => {
  const devis = { finalPrice: 782.40, touristTaxTotal: 7.20, depositAmount: 0, balanceAmount: 789.60 };
  assert.equal(fullPaymentCents(deps({ devis, recomputeFinalPrice: 796.40 }), 1, devis), 78960);
});

test('no devis found → falls back to the passed row (payment never blocked)', () => {
  const cents = fullPaymentCents({ database: {}, devisModel: { findById: () => null }, calc: () => null }, 1, { depositAmount: 0, balanceAmount: 512 });
  assert.equal(cents, 51200);
});

test('engine throws (flag unknown) → the basket keeps the tax line', () => {
  const devis = { finalPrice: 782.40, touristTaxTotal: 7.20, depositAmount: 0, balanceAmount: 789.60 };
  const basket = fullPaymentComponents({ database: deps({ devis }).database, devisModel: { findById: () => devis }, calc: () => { throw new Error('boom'); } }, 1, devis);
  assert.deepEqual(basket.components.map((c) => c.grossCents), [78240, 720]);
});

test('recomputeDevisQuote: passes the devis options + resources to the engine (so they are priced)', () => {
  let input = null;
  const calc = (i) => { input = i; return {}; };
  const devisModel = { findById: () => ({ propertyId: 1, startDate: '2026-09-15', endDate: '2026-09-18', adults: 2, options: [{ optionId: 7, quantity: 2 }], resources: [{ resourceId: 3, quantity: 1 }] }) };
  recomputeDevisQuote({ database: {}, devisModel, calc }, 1);
  assert.deepEqual(input.selectedOptions, [{ optionId: 7, quantity: 2, unitPrice: undefined }]);
  assert.deepEqual(input.selectedResources, [{ resourceId: 3, quantity: 1, unitPrice: undefined, offered: false, sessions: [] }]);
});

test('recomputeDevisQuote: carries the scheduled sessions of an hourly resource', () => {
  // Regression guard: this path rebuilt `selectedResources` WITHOUT `sessions`, so an hourly resource
  // was re-priced from its quantity alone and the recompute diverged from the stored devis
  // (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §1 defect 3).
  let input = null;
  const calc = (i) => { input = i; return {}; };
  const sessions = [{ date: '2026-09-16', start: '20:00', end: '22:00' }];
  const devisModel = {
    findById: () => ({
      propertyId: 1, startDate: '2026-09-15', endDate: '2026-09-18', adults: 2, options: [],
      resources: [{ resourceId: 3, quantity: 2, sessions }],
    }),
  };
  recomputeDevisQuote({ database: {}, devisModel, calc }, 1);
  assert.deepEqual(input.selectedResources[0].sessions, sessions);
});

// ---------- Part B: real pricing engine — options / resources / tourist tax ----------

function seedDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Gîte test', touristTaxPerDayPerPerson: 1, depositPercent: 30 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  option(db, { id: 7, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 7 });
  insertRow(db, 'resources', { id: 10, name: 'Forfait', quantity: 1, price: 30, priceType: 'per_stay' });
  insertRow(db, 'resource_properties', { propertyId: 1, resourceId: 10 }); // the real link (the harness' propertyIds column is gone)
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 10, price: 30 });
  return db;
}

const STAY = { propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13', adults: 2, children: 0, teens: 0, babies: 0 };
const engineDeps = (db, devis) => ({ database: db, devisModel: { findById: () => devis }, calc: calculateReservationQuote });

test('real engine — base: finalPrice excl. tax; totalStayPrice = finalPrice + tourist tax', () => {
  const q = recomputeDevisQuote(engineDeps(seedDb(), { ...STAY, options: [], resources: [] }), 1);
  assert.equal(q.finalPrice, 360);
  assert.equal(q.touristTaxTotal, 6); // 1 € x 2 adultes x 3 nuits
  assert.equal(q.totalStayPrice, 366);
});

test('real engine — with an option: option included in finalPrice', () => {
  const q = recomputeDevisQuote(engineDeps(seedDb(), { ...STAY, options: [{ optionId: 7, quantity: 1 }], resources: [] }), 1);
  assert.equal(q.finalPrice, 410); // 360 + 50
});

test('real engine — with a resource: resource included in finalPrice', () => {
  const q = recomputeDevisQuote(engineDeps(seedDb(), { ...STAY, options: [], resources: [{ resourceId: 10, quantity: 1 }] }), 1);
  assert.equal(q.finalPrice, 390); // 360 + 30
});

test('real engine — options + resources: finalPrice = accommodation + options + resources; totalStayPrice adds the tax', () => {
  const q = recomputeDevisQuote(engineDeps(seedDb(), { ...STAY, options: [{ optionId: 7, quantity: 1 }], resources: [{ resourceId: 10, quantity: 1 }] }), 1);
  assert.equal(q.finalPrice, 440); // 360 + 50 + 30
  assert.equal(q.touristTaxTotal, 6);
  assert.equal(q.totalStayPrice, 446);
});

test('real engine — invariant: totalStayPrice always = finalPrice + touristTaxTotal', () => {
  const db = seedDb();
  for (const devis of [
    { ...STAY, options: [], resources: [] },
    { ...STAY, options: [{ optionId: 7, quantity: 1 }], resources: [{ resourceId: 10, quantity: 1 }] },
  ]) {
    const q = recomputeDevisQuote(engineDeps(db, devis), 1);
    assert.equal(Math.round(q.totalStayPrice * 100), Math.round((q.finalPrice + q.touristTaxTotal) * 100));
  }
});
