/**
 * specs/payments/payment-link-quote-parity.md — the Qonto payment link must ask for the amount the devis shows.
 *
 * `paymentsController` resolved its amounts from a hand-rolled engine input built in the controller,
 * instead of the authoritative replay `devisModel.recomputeQuote` that the devis screen and the PDF
 * read (specs/devis/devis-pdf-total-parity.md §3.1). That input dropped the scheduled moments of a
 * planning-card option, the sessions of an hourly resource, the offered lines and the price lock — so
 * the guest was invoiced less (or more) than the quote they accepted.
 *
 * Part A — the resolvers now read the same replay as the devis (rules 1-4).
 * Part B — REGRESSION: the input the controller used to build, kept as an executable description of
 *          the bug (rule 2).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { FAR_YEAR } = require('./farYearFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { __test: { resolveAmountCents, resolveVatComponents } } = require('../domains/payments/controllers/paymentsController');
const { testDb, property, client, option, insertRow } = require('./testDb');

const CLEANING = 1;   // billed, 80 €
const MEAL = 2;       // planning-card option, 25 €/pers./moment — the one that used to vanish
const BED_LINEN = 3;  // property default « offerte » → 0 €

function freshModel() {
  const db = testDb();
  let serial = 0;
  db.generateDevisNumber = () => `D-PAYLINK-${++serial}`;
  // depositEnabled / balanceDaysBefore: the hand-built table had no switch and a 7-day balance; the real defaults are 0 and 30.
  property(db, { id: 1, name: 'Gîte', touristTaxPerDayPerPerson: 1, depositEnabled: 1, balanceDaysBefore: 7 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: CLEANING, title: 'Ménage', priceType: 'per_stay', price: 80 });
  option(db, {
    id: MEAL, title: 'Le repas des trappeurs', priceType: 'per_person_per_night', price: 25,
    showsPlanningCard: 1, cardRepeat: 'multiple_per_day', planningCardTimes: '["19:30"]',
  });
  option(db, { id: BED_LINEN, title: 'Linge de lit', priceType: 'per_stay', price: 60 });
  for (const id of [CLEANING, MEAL, BED_LINEN]) insertRow(db, 'property_options', { propertyId: 1, optionId: id });
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: BED_LINEN, offered: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

// Far-future stay so the quote stays valid (validUntil is driven by quoteValidityDays).
const MOMENTS = [{ date: `${FAR_YEAR}-07-11`, time: '19:30' }];
const BASE = {
  propertyId: 1, clientId: 1,
  startDate: `${FAR_YEAR}-07-10`, endDate: `${FAR_YEAR}-07-13`,
  adults: 2, children: 0, platform: 'direct',
  selectedOptions: [
    { optionId: CLEANING, quantity: 1 },
    { optionId: MEAL, quantity: 1, cardOccurrences: MOMENTS },
  ],
};

// The controller's real resolvers, driven on the in-memory devis instead of the production database.
const quoteOf = (model) => (id) => model.recomputeQuote(id);
const cents = (euros) => Math.round(Number(euros) * 100);

// ── Part A — the payment link asks for what the devis shows ──────────────────────────────────

test('a devis carrying a scheduled card option: acompte, solde and total match the quote', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;

  // 3 × 100 + 80 (ménage) + 1 moment × 2 pers. × 25 (repas) = 430
  assert.equal(devis.finalPrice, 430);
  const meal = devis.options.find((o) => Number(o.optionId) === MEAL);
  assert.equal(meal.totalPrice, 50, 'the meal IS on the devis the guest accepted');

  const row = { depositAmount: devis.depositAmount, balanceAmount: devis.balanceAmount, finalPrice: devis.finalPrice };
  // A full link charges acompte + solde, tourist tax included (specs/payments/deposit-blocks-the-dates.md rule 18).
  assert.equal(resolveAmountCents(devis.id, 'full', row, quoteOf(model)), cents(devis.depositAmount + devis.balanceAmount));
  assert.equal(resolveAmountCents(devis.id, 'deposit', row, quoteOf(model)), cents(devis.depositAmount));
  assert.equal(resolveAmountCents(devis.id, 'balance', row, quoteOf(model)), cents(devis.balanceAmount));
});

// ── The acompte/solde split: one rule, from the engine (specs/tourist-tax/tourist-tax-on-solde.md rule 1) ──

test('the devis screen shows the engine split: acompte on the accommodation, tax on the solde', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;
  const quote = model.recomputeQuote(devis.id);

  // 30 % of the accommodation (430), NOT of the tax-inclusive total (436) — the devis used to
  // display 130,80 € while its own stored row, the guest's email and the Qonto page said 129,00 €.
  assert.equal(devis.depositAmount, 129);
  assert.equal(devis.balanceAmount, 307, 'the whole 6 € of tourist tax rides on the solde');
  assert.equal(devis.totalStayPrice, 436, 'the displayed stay total stays tax-inclusive');
  assert.equal(devis.depositAmount, quote.depositAmount, 'devis screen == engine == payment link');
  assert.equal(devis.balanceAmount, quote.balanceAmount);
});

test('a devis with no acompte keeps 0 — it is never re-derived to a percentage', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  db.prepare('UPDATE reservations SET depositAmount = 0, balanceAmount = ? WHERE id = ?')
    .run(436, devis.id);

  const reread = model.findById(devis.id);
  assert.equal(reread.depositAmount, 0, 'a last-minute stay owes everything on the solde');
  assert.equal(reread.balanceAmount, 436);
});

test('a legacy row with no stored split at all falls back to the historic derivation', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  db.prepare('UPDATE reservations SET depositAmount = NULL, balanceAmount = NULL WHERE id = ?').run(devis.id);

  const reread = model.findById(devis.id);
  assert.equal(reread.depositAmount, 130.8, '30 % of the tax-inclusive total, as before');
  assert.equal(reread.balanceAmount, 305.2);
});

test('an offered option is not re-billed by the payment link', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;   // the linen rides in as a property default, « offerte »
  const linen = devis.options.find((o) => Number(o.optionId) === BED_LINEN);
  assert.ok(linen, 'the property default is on the devis');
  assert.equal(linen.totalPrice, 0, 'offered → 0 €');

  const row = { finalPrice: devis.finalPrice };
  assert.equal(resolveAmountCents(devis.id, 'full', row, quoteOf(model)), cents(436), 'not 436 + 60');
});

test('price lock: a tariff rise after the devis was issued never reaches the payment page', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;
  db.prepare('UPDATE pricing_rules SET pricePerNight = 200 WHERE propertyId = 1').run();
  db.prepare('UPDATE options SET price = price * 2').run();

  const row = { finalPrice: devis.finalPrice, depositAmount: devis.depositAmount };
  assert.equal(resolveAmountCents(devis.id, 'full', row, quoteOf(model)), cents(436), 'the guest owes what was quoted');
});

test('the VAT basket is built from the same quote (tourist tax on the solde, 0 %)', () => {
  const { model } = freshModel();
  const devis = model.create(BASE).data;

  const full = resolveVatComponents(devis.id, 'full', quoteOf(model));
  assert.deepEqual(full.components.map((c) => [c.grossCents, c.taxable]), [[cents(430), true], [cents(6), false]],
    'a full payment carries the tax on a 0 % line, like the solde');

  const balance = resolveVatComponents(devis.id, 'balance', quoteOf(model));
  const taxLine = balance.components.find((c) => c.title === 'Taxe de séjour');
  assert.ok(taxLine, 'the tourist tax rides on the solde');
  assert.equal(taxLine.taxable, false);
  assert.equal(
    balance.components.reduce((s, c) => s + c.grossCents, 0),
    cents(devis.balanceAmount),
    'the basket sums to the charged amount',
  );
});

test('a reservation (no devis replay) keeps the stored column', () => {
  const { model } = freshModel();
  const row = { depositAmount: 123.45 };
  // `recomputeQuote` returns null for anything that is not a devis — the fallback must hold.
  assert.equal(resolveAmountCents(999, 'deposit', row, quoteOf(model)), 12345);
  assert.equal(resolveVatComponents(999, 'deposit', quoteOf(model)), null);
});

// ── Part B — REGRESSION: what the controller used to build ───────────────────────────────────

test('REGRESSION: an engine input without the scheduled moments mis-bills the meal', () => {
  const { model, db } = freshModel();
  const devis = model.create(BASE).data;

  // The mapping paymentsController built inline: no cardOccurrences, no offered set, no price lock.
  const naive = calculateReservationQuote({
    db,
    kind: 'devis',
    validUntil: devis.validUntil || null,
    propertyId: 1,
    startDate: devis.startDate, endDate: devis.endDate,
    checkInTime: devis.checkInTime, checkOutTime: devis.checkOutTime,
    adults: 2, children: 0, teens: 0, babies: 0,
    selectedOptions: (devis.options || []).filter((o) => !o.isCustom).map((o) => ({
      optionId: Number(o.optionId), quantity: Number(o.quantity || 1),
      unitPrice: o.unitPrice != null ? Number(o.unitPrice) : undefined,
    })),
    customOptions: [], selectedResources: [], platform: devis.platform,
  });

  // The meal no longer VANISHES — an unplaced card option keeps its line
  // (specs/options/unscheduled-card-option.md rule 1) — but a naive input carries neither the moments nor
  // the line's snapshot, so the engine has nothing to price it on but the bare quantity: 1 couvert
  // where the guest was billed 2. The line is wrong, which is why the controller replays instead.
  const naiveMeal = naive.optionLines.find((l) => Number(l.optionId) === MEAL);
  assert.ok(naiveMeal, 'an unplaced card option is never dropped');
  assert.equal(naiveMeal.toBeScheduled, true, 'and it comes back « à planifier »');
  assert.equal(naiveMeal.totalPrice, 25,
    'priced on the bare quantity (1 couvert) instead of the 2 the guest paid');
  // The same input also re-bills the offered linen (no `offeredOptionIds`), so the total is wrong in
  // BOTH directions at once — it matches nothing the guest ever saw.
  assert.notEqual(naive.finalPrice, devis.finalPrice);
  assert.equal(naive.optionLines.find((l) => Number(l.optionId) === BED_LINEN).totalPrice, 60,
    'the offered linen comes back at full price');
  // …and the replay the controller now uses charges exactly the accepted quote.
  const replay = model.recomputeQuote(devis.id);
  assert.equal(replay.finalPrice, 430);
  assert.equal(replay.optionLines.find((l) => Number(l.optionId) === MEAL).totalPrice, 50);
});
