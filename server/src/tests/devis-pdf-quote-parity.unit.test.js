/**
 * specs/devis/devis-pdf-total-parity.md — the devis PDF must print the amounts the operator validated.
 *
 * The PDF draws its table from the PERSISTED devis but resolves its tourist tax + TOTAL from a live
 * re-quote. The re-quote therefore has to replay the state the devis was SOLD under; when it didn't,
 * the printed total matched nothing on the page (user report 2026-08-17: « Sous-total TTC 523,92 »
 * followed by « TOTAL TTC 595,00 », tourist tax 11,08 instead of 9,60).
 *
 * Part A — `devisModel.recomputeQuote` reproduces the stored devis (rules 1-4).
 * Part B — the PDF-side guard: whatever the re-quote says, the total is the printed lines + the
 *          printed tax (rules 6-9).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { FAR_YEAR } = require('./farYearFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { __test: { resolveLiveTaxTotals } } = require('../domains/devis/utils/devisPdf');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

const CLEANING = 1;   // billed, 80 €
const BED_LINEN = 2;  // property default « offerte » → 0 € + tourist-tax deduction
const BREAKFAST = 3;  // planning-card option
const EARLY_IN = 4;   // engine-managed auto-option

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30, vatRate: 10 });
  let serial = 0;
  db.generateDevisNumber = () => `D-PARITY-${++serial}`;
  // Percentage-based tourist tax + department surcharge: the mode where losing the « comprise dans
  // le tarif » deduction visibly moves the tax (the user's property is configured this way).
  property(db, { id: 1, name: 'Aventura Lodge', touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: CLEANING, title: 'Ménage', priceType: 'per_stay', price: 80 });
  option(db, { id: BED_LINEN, title: 'Linge de lit', priceType: 'per_stay', price: 60 });
  option(db, { id: BREAKFAST, title: 'Petit-déjeuner', priceType: 'per_stay', price: 12, showsPlanningCard: 1 });
  option(db, { id: EARLY_IN, title: 'Arrivée anticipée', priceType: 'per_stay', price: 30, autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'fixed' });
  for (const optionId of [CLEANING, BED_LINEN, BREAKFAST, EARLY_IN]) insertRow(db, 'property_options', { propertyId: 1, optionId });
  // The « Linge de lit » is a property default configured OFFERED → included in the night rate.
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: BED_LINEN, offered: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

// Far-future stay so the quote stays valid (validUntil is driven by quoteValidityDays).
const BASE = {
  propertyId: 1, clientId: 1,
  startDate: `${FAR_YEAR}-07-10`, endDate: `${FAR_YEAR}-07-13`,
  adults: 2, children: 2, platform: 'direct',
  selectedOptions: [{ optionId: CLEANING, quantity: 1 }],
};

function raiseTariffs(db) {
  db.prepare('UPDATE pricing_rules SET pricePerNight = 200 WHERE propertyId = 1').run();
  db.prepare('UPDATE options SET price = price * 2').run();
}

// The sum of the rows the PDF draws = the persisted accommodation + option + resource lines.
function printedRowsTtc(devis) {
  const nights = (devis.nights || []).reduce((sum, night) => sum + Number(night.price || 0), 0);
  const options = (devis.options || []).reduce((sum, line) => sum + Number(line.totalPrice || 0), 0);
  const resources = (devis.resources || []).reduce((sum, line) => sum + Number(line.totalPrice || 0), 0);
  return Math.round((nights + options + resources) * 100) / 100;
}

// ── Part A — the replay reproduces the sold devis ──────────────────────────────────────

test('offered property-default option: the replay keeps it at 0 € AND re-quotes the same tax', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;

  // 3 × 100 + 80 (ménage) + 0 (linge offert, comprise dans le tarif)
  assert.equal(devis.finalPrice, 380);
  const storedLinen = devis.options.find((o) => Number(o.optionId) === BED_LINEN);
  assert.equal(storedLinen.totalPrice, 0);
  assert.equal(Number(storedLinen.offered), 1);

  const quote = model.recomputeQuote(devis.id);
  assert.equal(quote.finalPrice, devis.finalPrice, 'the PDF must re-quote the stay it prints');
  assert.equal(quote.touristTaxTotal, devis.touristTaxTotal, 'and the tax the devis was saved with');
  const replayedLinen = quote.optionLines.find((l) => Number(l.optionId) === BED_LINEN);
  assert.equal(replayedLinen.totalPrice, 0);
  assert.equal(replayedLinen.includedInRate, true);
});

test('REGRESSION: an input that drops offeredOptionIds re-bills the option AND inflates the tax', () => {
  // What the PDF controller used to build. Kept as an executable description of the bug: the offered
  // 60 € comes back into the total, and the line — no longer « comprise » — stops leaving the tourist
  // tax base, so the declared tax inflates too (specs/tourist-tax/tourist-tax-included-services-deduction.md
  // rule 2: only a line tagged `includedInRate` is deducted).
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  const naive = calculateReservationQuote({
    db, propertyId: 1,
    startDate: devis.startDate, endDate: devis.endDate,
    checkInTime: devis.checkInTime, checkOutTime: devis.checkOutTime,
    adults: devis.adults, children: devis.children, teens: devis.teens, babies: devis.babies,
    selectedOptions: devis.options.filter((o) => !o.isCustom).map((o) => ({ optionId: Number(o.optionId), quantity: Number(o.quantity || 1) })),
    customOptions: [], selectedResources: [], platform: devis.platform,
  });

  assert.equal(naive.finalPrice, devis.finalPrice + 60);
  assert.ok(naive.touristTaxTotal > devis.touristTaxTotal, 'the lost deduction inflates the declared tax');
  // …and the fixed replay does neither.
  assert.equal(model.recomputeQuote(devis.id).finalPrice, devis.finalPrice);
});

test('price lock: a tariff rise after the devis was issued does not reach the PDF (rule 3)', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  raiseTariffs(db);

  const quote = model.recomputeQuote(devis.id);
  assert.equal(quote.finalPrice, 380, 'the guest was quoted 380 € — the PDF still says 380 €');
  assert.equal(quote.touristTaxTotal, devis.touristTaxTotal);
});

test('engine-managed auto-option: the replay does not double-count the persisted line', () => {
  const { model } = freshModel();
  const devis = model.create({ ...BASE, checkInTime: '12:00' }).data;
  const early = devis.options.find((o) => Number(o.optionId) === EARLY_IN);
  assert.ok(early && Number(early.totalPrice) > 0, 'the early check-in was auto-added and persisted');

  const quote = model.recomputeQuote(devis.id);
  assert.equal(quote.finalPrice, devis.finalPrice);
  assert.equal(quote.optionLines.filter((l) => Number(l.optionId) === EARLY_IN).length, 1);
});

test('public devis: the planning-card option keeps its quantity-based price in the replay', () => {
  const { model, db } = freshModel();
  const devis = model.create({
    ...BASE,
    selectedOptions: [{ optionId: BREAKFAST, quantity: 2 }],
    planningCardAsQuantity: true,
  }).data;
  db.prepare("UPDATE reservations SET requestOrigin = 'public' WHERE id = ?").run(devis.id);

  assert.equal(devis.finalPrice, 324); // 3 × 100 + 2 × 12
  // Without `planningCardAsQuantity` the engine treats an unscheduled card option as « not taken »
  // and the line vanishes — the PDF would print a total 24 € below its own lines.
  assert.equal(model.recomputeQuote(devis.id).finalPrice, 324);
});

test('unknown devis → null (the PDF falls back to the stored row instead of throwing)', () => {
  const { model } = freshModel();
  assert.equal(model.recomputeQuote(999999), null);
});

// ── Part B — the PDF guard: the total is the printed lines + the printed tax ───────────

test('end to end: PDF totals equal the persisted devis, so PDF == devis screen', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;
  const quote = model.recomputeQuote(devis.id);

  const rows = printedRowsTtc(devis);
  const out = resolveLiveTaxTotals(devis, quote, rows);
  assert.equal(out.quoteReconciles, true);
  assert.equal(out.liveTaxTotal, devis.touristTaxTotal);
  assert.equal(out.grandTotalTtc, Math.round((devis.finalPrice + devis.touristTaxTotal) * 100) / 100);
});

test('expired devis: the PDF prints the prices it was sold at, not today’s tariffs (rule 11)', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  raiseTariffs(db);
  db.prepare("UPDATE reservations SET validUntil = '2020-01-01' WHERE id = ?").run(devis.id);

  // Once expired the replay legitimately unlocks and re-prices (devis-extras-parity-and-price-lock, validUntil rule)…
  const stale = model.findById(devis.id);
  const quote = model.recomputeQuote(devis.id);
  assert.ok(quote.finalPrice > stale.finalPrice);

  // …but the document still prints its own lines, so the guard discards that re-quote.
  const out = resolveLiveTaxTotals(stale, quote, printedRowsTtc(stale));
  assert.equal(out.quoteReconciles, false);
  assert.equal(out.liveTaxTotal, stale.touristTaxTotal);
  assert.equal(out.grandTotalTtc, Math.round((stale.finalPrice + stale.touristTaxTotal) * 100) / 100);
});
