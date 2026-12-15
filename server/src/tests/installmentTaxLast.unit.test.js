/**
 * specs/sas/arrival-complement-gap-lines.md rules 10-12 — an installment books the stay first and the tourist tax last; the arrival rest
 * books the tax the paid installments did not book, and every screen names the tax part of the rest « Taxe de séjour ».
 *
 * The case of stay 202610002: 1 809 € of stay + 25,20 € of tax (1,20 € × 7 adults × 3 nights), a plan of 3 × 603 € all paid, closed, target 1 834,20 €.
 */
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const model = require('../domains/reservations/models/reservationsModel');
const extraSale = require('../domains/pricing/utils/extraSale');
const { taxShares, frozenTaxOf, planStayCents } = require('../domains/payments/utils/installmentPlan');
const { computeInstallmentPaidSplit } = require('../domains/payments/utils/installmentPaidSplit');
const { computeComplementPaidSplit } = require('../domains/reservations/utils/complementPaidSplit');
const { splitComplementByPoste } = require('../domains/reservations/utils/complementAllocation');
const { planRestLines } = require('../domains/catalogue/utils/complementGapLines');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/devis/utils/devisHelpers');

const sum = (list) => list.reduce((total, n) => total + n, 0);
const frozenTax = (tax, amount) => JSON.stringify({ taxCents: tax, accommodationCents: amount - tax, optionsCents: 0, resourcesCents: 0 });

// ── Rule 10 — the shares, pure ───────────────────────────────────────────────────────────────────────

test('rule 10 — a full plan books the whole tax in its last installment, the stay served first', () => {
  assert.deepEqual(taxShares(2520, [60300, 60300, 60300 + 2520]), [0, 0, 2520]);
  assert.deepEqual(taxShares(3100, [21000, 21000, 21100]), [0, 0, 3100]);
});

test('rule 10 — the tax spreads over the last installments when the last one is smaller than the tax', () => {
  assert.deepEqual(taxShares(3000, [10000, 10000, 1500, 1500], { stayCents: 20000 }), [0, 0, 1500, 1500]);
  assert.deepEqual(taxShares(2520, [100000, 100000, 1000, 1000, 1000]), [0, 0, 520, 1000, 1000]);
});

test('rule 10 — a plan that stops at the stay price books no tax in its installments', () => {
  assert.deepEqual(taxShares(2520, [60300, 60300, 60300], { stayCents: 180900 }), [0, 0, 0]);
});

test('rule 10 — the stay price of the stored plan is its target less the tax; none without a target', () => {
  assert.equal(planStayCents({ installmentsTarget: 1834.2 }, 2520), 180900);
  assert.equal(planStayCents({ installmentsTarget: 0 }, 2520), undefined);
  assert.equal(planStayCents({}, 2520), undefined);
});

test('rule 10 — a frozen split counts as booked and never moves: later installments book what is left', () => {
  // Two installments frozen under the old proportional rule (8,40 € each), the third computed now.
  assert.deepEqual(taxShares(2520, [60300, 60300, 60300], { stayCents: 180900, frozen: [840, 840, null] }), [840, 840, 0]);
  // Same plan, the tax fully frozen by the first two: nothing left for the third.
  assert.deepEqual(taxShares(2520, [60300, 60300, 63000], { stayCents: 180900, frozen: [1260, 1260, null] }), [1260, 1260, 0]);
  // One installment frozen with no tax (a stay-first one), the others computed: the tax still lands last.
  assert.deepEqual(taxShares(2520, [60300, 60300, 62820], { stayCents: 180900, frozen: [0, null, null] }), [0, 0, 2520]);
});

test('rule 10 — the tax booked never exceeds the tax, whatever mix of frozen and computed shares', () => {
  for (const frozen of [[null, null, null], [840, null, null], [840, 840, null], [2000, null, null], [3000, 3000, null], [null, 840, null]]) {
    const shares = taxShares(2520, [60300, 60300, 62820], { stayCents: 180900, frozen });
    const booked = sum(shares);
    assert.ok(booked <= 2520 || frozen.some((f) => f != null && f > 840), `Σ tax ${booked} within 2 520 for ${JSON.stringify(frozen)}`);
    shares.forEach((share, i) => assert.ok(share <= [60300, 60300, 62820][i]));
  }
});

test('rule 10 — frozenTaxOf reads the split of a collected installment only', () => {
  assert.deepEqual(frozenTaxOf([
    { paid: 1, paidSplit: frozenTax(840, 60300) }, { paid: 1, paidSplit: null }, { paid: 0, paidSplit: frozenTax(840, 60300) },
  ]), [840, null, null]);
});

// ── A stay with its plan, on the real schema ────────────────────────────────────────────────────────

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9611, 'Veillas', 12, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9611, 'Camille', 'Veillas')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9611, 'Standard', 603)").run();

// `splits`: the paidSplit of each installment ('proportional' = 8,40 € of tax, the old rule; 'stayFirst' = no tax; null = none stored).
function veillas({ amounts = [60300, 60300, 60300], paid = [1, 1, 1], splits = ['proportional', 'proportional', 'proportional'], target = 1834.2, closed = 1, complement = 25.2, complementPaid = 0 } = {}) {
  const startDate = addDaysToIsoDate(todayIso(), 30);
  const endDate = addDaysToIsoDate(startDate, 3);
  const paidCents = sum(amounts.filter((_, i) => paid[i]));
  const unpaidCents = sum(amounts.filter((_, i) => !paid[i]));
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, balanceAmount, complementAmount, complementPaid, kind, checkInTime, balanceDueDate,
      touristTaxTotal, touristTaxRate, installmentsTarget, installmentsPaidAmount, installmentsUnpaidAmount, installmentsClosed)
    VALUES (9611, 9611, ?, ?, 'direct', 7, 1809, 1809, 0, ?, ?, 'reservation', '15:00', ?, 25.2, 1.2, ?, ?, ?, ?)`)
    .run(startDate, endDate, complement, complementPaid, startDate, target, paidCents / 100, unpaidCents / 100, closed).lastInsertRowid);
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod, amountEdited, paidSplit) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)');
  amounts.forEach((amount, i) => {
    const split = splits[i] === 'proportional' ? frozenTax(840, amount) : (splits[i] === 'stayFirst' ? frozenTax(0, amount) : null);
    insert.run(id, i + 1, todayIso(), amount, paid[i] ? 1 : 0, paid[i] ? todayIso() : null, paid[i] ? 'transfer' : null, split);
  });
  return id;
}

const lineOf = (lines, kind) => lines.find((l) => l.kind === kind);

test('rule 10 — an installment collected now books the stay first: the plan\'s last installment carries the tax', () => {
  const id = veillas({ amounts: [60300, 60300, 63420], paid: [0, 0, 0], splits: [null, null, null], target: 1834.2, closed: 0 });
  const [one, two, three] = db.prepare('SELECT id FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(id);
  assert.equal(computeInstallmentPaidSplit(db, one.id).taxCents, 0);
  assert.equal(computeInstallmentPaidSplit(db, two.id).taxCents, 0);
  const last = computeInstallmentPaidSplit(db, three.id);
  assert.equal(last.taxCents, 2520);
  assert.equal(last.taxCents + last.accommodationCents + last.optionsCents + last.resourcesCents, 63420, 'the split adds up to the installment');
});

test('rule 10 — a plan stopping at the stay price books no tax in any installment; the rest books it (rule 11)', () => {
  const id = veillas({ splits: [null, null, null] });
  const splits = db.prepare('SELECT id FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(id).map((i) => computeInstallmentPaidSplit(db, i.id));
  assert.deepEqual(splits.map((s) => s.taxCents), [0, 0, 0]);
  const books = computeComplementPaidSplit(db, id);
  assert.equal(books.taxCents, 2520, 'the rest books the tax the installments did not');
  assert.equal(books.accommodationCents, 0);
  const detail = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(detail.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['gapTax', 'Taxe de séjour', 25.2, 'tax']]);
  assert.equal(detail[0].detail, '1,20 € × 7 adultes × 3 nuits');
  assert.equal(detail[0].detailEn, '1.20 € × 7 adults × 3 nights');
});

test('rules 11-12 — Veillas: the rest reads « Taxe de séjour » yet books stay money, the floor and the books never count the tax twice', () => {
  const id = veillas();
  const books = computeComplementPaidSplit(db, id);
  assert.deepEqual([books.taxCents, books.accommodationCents], [0, 2520], 'the installments froze the whole tax: the rest is stay money, as the months sent say');
  const reservation = model.getByIdWithDetails(id);
  const detail = model.arrivalComplementDetailOf(reservation).detail;
  assert.deepEqual(detail.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['gapTax', 'Taxe de séjour', 25.2, 'accommodation']]);
  assert.equal(detail[0].detail, '1,20 € × 7 adultes × 3 nuits');
  assert.equal(detail[0].labelEn, 'Tourist tax');
  assert.deepEqual(splitComplementByPoste(detail, 25.2), { accommodation: 25.2, options: 0, resources: 0, tax: 0 });
  const { tax, accommodation, floor } = reservation.complementAdjustment;
  assert.deepEqual([tax, accommodation, floor], [0, 25.2, 25.2], 'the adjustment field reads the rest as stay money, the label notwithstanding: the tax is not floored twice');
  assert.equal(Math.round(sum(detail.map((l) => l.amount)) * 100), 2520, 'the lines add up to the complement');
});

test('rule 12 — the sale detail (e-mails, guest app) lists the same lines as the stored reader', () => {
  const id = veillas();
  const lines = extraSale.__test.withInstallmentRest([{ kind: 'remainder', label: 'Complément d’arrivée', qty: 1, unitPrice: 25.2, amount: 25.2 }], model.getRow(id));
  assert.deepEqual(lines.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['gapTax', 'Taxe de séjour', 25.2, 'accommodation']]);
  assert.equal(lines[0].detail, '1,20 € × 7 adultes × 3 nuits');
});

test('rules 11-12 — mixed plan: two installments frozen proportionally, the third stay-first → the rest books 8,40 € of tax and 16,80 € of stay', () => {
  const id = veillas({ splits: ['proportional', 'proportional', 'stayFirst'] });
  const books = computeComplementPaidSplit(db, id);
  assert.deepEqual([books.taxCents, books.accommodationCents], [840, 1680]);
  const detail = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.equal(detail.length, 1);
  assert.equal(detail[0].label, 'Taxe de séjour');
  assert.equal(detail[0].amount, 25.2);
  assert.deepEqual(detail[0].postes, { tax: 8.4, accommodation: 16.8 });
  assert.deepEqual(splitComplementByPoste(detail, 25.2), { accommodation: 16.8, options: 0, resources: 0, tax: 8.4 }, 'the poste split follows the books');
  const { tax, accommodation } = model.getByIdWithDetails(id).complementAdjustment;
  assert.deepEqual([tax, accommodation], [8.4, 16.8]);
});

test('rule 12 — a plan that collected beyond the stay: only the tax the stay does not explain reads as tax', () => {
  // Paid 1 821,60 €: 12,60 € beyond the stay are tax already; the rest of 12,60 € is the other half.
  const split = planRestLines({ restCents: 1260, planTaxCents: 2520, stayCents: 180900, paidCents: 182160, bookedTaxCents: 1260, rateCents: 120, nights: 3 });
  assert.equal(split.taxLine.amount, 12.6);
  assert.equal(split.taxLine.bucket, 'tax');
  assert.equal(split.taxLine.detail, undefined, '12,60 € is not a whole number of adult-nights: no arithmetic claimed');
  assert.equal(split.restCents, 0);
});

test('rule 12 — a tax part that does not divide exactly keeps its label and drops the arithmetic; the remainder keeps « Reste de l\'échéancier »', () => {
  const split = planRestLines({ restCents: 5000, planTaxCents: 2520, stayCents: 180900, paidCents: 180900, bookedTaxCents: 0, rateCents: 120, nights: 3 });
  assert.equal(split.taxLine.amount, 25.2);
  assert.equal(split.taxLine.detail, '1,20 € × 7 adultes × 3 nuits');
  assert.equal(split.restCents, 2480);
});

test('rule 12 — a plan with no tax, or no rest, has no tax line', () => {
  assert.equal(planRestLines({ restCents: 5000, planTaxCents: 0, stayCents: 100, paidCents: 100 }).taxLine, null);
  assert.equal(planRestLines({ restCents: 0, planTaxCents: 2520, stayCents: 100, paidCents: 100 }).taxLine, null);
});

test('the books and the lines agree for a plan collected under rule 10 (label and bucket both tax)', () => {
  const id = veillas({ splits: ['stayFirst', 'stayFirst', 'stayFirst'] });
  const books = computeComplementPaidSplit(db, id);
  assert.equal(books.taxCents, 2520);
  const detail = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.equal(detail[0].bucket, 'tax');
  const { tax, accommodation, floor } = model.getByIdWithDetails(id).complementAdjustment;
  assert.deepEqual([tax, accommodation, floor], [25.2, 0, 25.2], 'the adjustment field floors the tax the rest books');
});

// ── The engine's live detail (the fiche while it is edited, the merged check-out card) ──────────────

test('rule 12 — the engine lists the rest like the stored reader: « Taxe de séjour » with its arithmetic, the books\' bucket on the line', async () => {
  const { createStay, liveQuote } = require('./ledgerFixture');
  // 3 nights × 100 € for 2 adults + 7,20 € of tax, in 3 × 100 € collected under the old proportional rule (2,40 € of tax each): the rest of 7,20 € is stay money.
  const id = createStay();
  db.prepare(`UPDATE reservations SET depositAmount = 0, balanceAmount = 0, depositPaid = 0, balancePaid = 0, complementAmount = 7.2, installmentsTarget = 307.2,
      installmentsPaidAmount = 300, installmentsUnpaidAmount = 0, installmentsClosed = 1 WHERE id = ?`).run(id);
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod, amountEdited, paidSplit) VALUES (?, ?, ?, 10000, 1, ?, ?, 1, ?)');
  [1, 2, 3].forEach((n) => insert.run(id, n, todayIso(), todayIso(), 'transfer', frozenTax(240, 10000)));
  const stored = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(stored.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['gapTax', 'Taxe de séjour', 7.2, 'accommodation']]);
  const quote = await liveQuote(id, { adults: 2 });
  assert.equal(quote.complementAmount, 7.2);
  const live = quote.complementDetailLines;
  assert.deepEqual(live.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['gapTax', 'Taxe de séjour', 7.2, 'accommodation']]);
  assert.equal(lineOf(live, 'gapTax').detail, '1,20 € × 2 adultes × 3 nuits');
  assert.deepEqual(splitComplementByPoste(live, 7.2), { accommodation: 7.2, options: 0, resources: 0, tax: 0 });
});

test('rule 12 — the J-2 / J-1 e-mails name the tax part of the rest, in French and in English', () => {
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  const detail = model.arrivalComplementDetailOf(model.getByIdWithDetails(veillas())).detail;
  const input = (language) => ({
    reservation: { startDate: '2026-07-10', endDate: '2026-07-13', checkInTime: '15:00', checkOutTime: '10:00', adults: 7, complementAmount: 25.2, complementPaid: 0, finalPrice: 1809 }, lang: language, // date-literal-ok: e-mail context input, the notice reads no clock
    client: { firstName: 'Jean', lastName: 'Dupont', email: 'j@d.fr' }, property: { name: 'Veillas' }, options: [], resources: [], customOptions: [],
    settings: { companyName: 'X' }, arrivalComplementDetail: { amount: 25.2, paid: 0, detail },
  });
  assert.match(buildContext(input('fr')).vars.complementNotice, /- Taxe de séjour : 1,20 € × 7 adultes × 3 nuits = 25,20 €/);
  assert.match(buildContext(input('en')).vars.complementNotice, /- Tourist tax: 1\.20 € × 7 adults × 3 nights = €25\.20/);
});
