/**
 * specs/sas/arrival-complement-gap-lines.md rule 12 — the e-mail path (J-2 / J-1 through the sale detail) names the tax part of a closed plan's
 * rest « Taxe de séjour », once, and only for the plan's real tax: the lines add up to the complement.
 */
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const model = require('../domains/reservations/models/reservationsModel');
const extraSale = require('../domains/reservations/utils/extraSale');
const { splitComplementByPoste } = require('../domains/reservations/utils/complementAllocation');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const sum = (list) => list.reduce((total, n) => total + n, 0);
const cents = (lines) => Math.round(sum(lines.map((l) => l.amount)) * 100);
const frozenTax = (tax, amount) => JSON.stringify({ taxCents: tax, accommodationCents: amount - tax, optionsCents: 0, resourcesCents: 0 });

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9621, 'Veillas', 12, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9621, 'Camille', 'Veillas')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9621, 'Standard', 603)").run();

// The stay of 202610002: 1 809 € + 25,20 € of tax, a closed plan of 3 × 603 € all paid (target 1 834,20 €), `complement` the stored arrival complement.
function veillas({ complement = 25.2, finalPrice = 1809, tax = 'stayFirst', captured = false } = {}) {
  const startDate = addDaysToIsoDate(todayIso(), 30);
  const endDate = addDaysToIsoDate(startDate, 3);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, balanceAmount, complementAmount, complementPaid, kind, checkInTime, balanceDueDate,
      touristTaxTotal, touristTaxRate, installmentsTarget, installmentsPaidAmount, installmentsUnpaidAmount, installmentsClosed)
    VALUES (9621, 9621, ?, ?, 'direct', 7, ?, ?, 0, ?, 0, 'reservation', '15:00', ?, 25.2, 1.2, 1834.2, 1809, 0, 1)`)
    .run(startDate, endDate, finalPrice, finalPrice, complement, startDate).lastInsertRowid);
  // What the plan collected of the stay and of the tax, captured at payment: the gap above it is the stay's rise since.
  if (captured) db.prepare('UPDATE reservations SET accommodationAcompteContribTtc = 0, accommodationSoldeContribTtc = 1809, touristTaxAcompteContribTtc = 0, touristTaxSoldeContribTtc = 25.2 WHERE id = ?').run(id);
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod, amountEdited, paidSplit) VALUES (?, ?, ?, 60300, 1, ?, ?, 1, ?)');
  [1, 2, 3].forEach((n) => insert.run(id, n, todayIso(), todayIso(), 'transfer', tax === 'stayFirst' ? frozenTax(0, 60300) : null));
  return id;
}

test('rule 12 — the reference stay: the e-mail path lists « Taxe de séjour 25,20 € » with its arithmetic, summing to the complement', () => {
  const id = veillas();
  const sale = extraSale.arrivalComplementDetailOf(id);
  assert.equal(sale.amount, 25.2);
  assert.deepEqual(sale.detail.map((l) => [l.kind, l.label, l.amount, l.bucket]), [['planTax', 'Taxe de séjour', 25.2, 'tax']]);
  assert.equal(sale.detail[0].detail, '1,20 € × 7 adultes × 3 nuits');
  assert.equal(cents(sale.detail), 2520);
  const stored = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(sale.detail.map((l) => [l.kind, l.label, l.amount, l.bucket]), stored.map((l) => [l.kind, l.label, l.amount, l.bucket]), 'the sale detail and the stored reader agree');
});

test('rule 12 — the e-mail context prints the tax part of the rest, in French and in English', () => {
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  const detail = extraSale.arrivalComplementDetailOf(veillas()).detail;
  const input = (language) => ({
    reservation: { startDate: '2026-07-10', endDate: '2026-07-13', checkInTime: '15:00', checkOutTime: '10:00', adults: 7, complementAmount: 25.2, complementPaid: 0, finalPrice: 1809 }, lang: language, // date-literal-ok: e-mail context input, the notice reads no clock
    client: { firstName: 'Jean', lastName: 'Dupont', email: 'j@d.fr' }, property: { name: 'Veillas' }, options: [], resources: [], customOptions: [],
    settings: { companyName: 'X' }, arrivalComplementDetail: { amount: 25.2, paid: 0, detail },
  });
  assert.match(buildContext(input('fr')).vars.complementNotice, /- Taxe de séjour : 1,20 € × 7 adultes × 3 nuits = 25,20 €/);
  assert.match(buildContext(input('en')).vars.complementNotice, /- Tourist tax: 1\.20 € × 7 adults × 3 nights = €25\.20/);
});

test('rule 12 — a real 50 € gap beside the 25,20 € rest: the tax is named once, the gap keeps its own lines, nothing claims 50 € of tax', () => {
  const id = veillas({ complement: 75.2, finalPrice: 1859, captured: true });
  const sale = extraSale.arrivalComplementDetailOf(id);
  assert.equal(sale.amount, 75.2);
  assert.equal(cents(sale.detail), 7520, 'the lines add up to the complement');
  const tax = sale.detail.filter((l) => /taxe/i.test(l.label));
  assert.deepEqual(tax.map((l) => l.amount), [25.2], 'the tax is named once, for its real amount');
  assert.deepEqual(sale.detail.map((l) => [l.kind, l.label, l.amount]), [['planTax', 'Taxe de séjour', 25.2], ['remainder', 'Complément d\'arrivée', 50]], 'the gap keeps its own name, not the tax\'s');
});

test('rule 12 — a plan collected stay first, complement 40 €: no tax label beyond the plan\'s tax, the lines add up to the complement', () => {
  const id = veillas({ complement: 40, finalPrice: 1824.8, captured: true });
  const sale = extraSale.arrivalComplementDetailOf(id);
  assert.equal(sale.amount, 40);
  assert.equal(cents(sale.detail), 4000);
  const taxCents = Math.round(sum(sale.detail.filter((l) => /taxe de séjour/i.test(l.label)).map((l) => l.amount)) * 100);
  assert.ok(taxCents <= 2520, `no more tax named than the plan carries (${taxCents})`);
  const poste = splitComplementByPoste(sale.detail, 40);
  assert.equal(Math.round((poste.tax + poste.accommodation) * 100), 4000, 'the books place every euro of it');
});

test('rule 12 — the engine and the stored reader agree on the lines, their books and the floor when the rest is capped by the complement', async () => {
  const { createStay, liveQuote } = require('./ledgerFixture');
  // 3 nights × 100 € for 2 adults + 7,20 € of tax; the plan asks 320 € (3 × 100 € collected, no split frozen): its shortfall of 20 € is capped to the 7,20 € the complement holds.
  const id = createStay();
  db.prepare(`UPDATE reservations SET depositAmount = 0, balanceAmount = 0, depositPaid = 0, balancePaid = 0, complementAmount = 7.2, installmentsTarget = 320,
      installmentsPaidAmount = 300, installmentsUnpaidAmount = 0, installmentsClosed = 1 WHERE id = ?`).run(id);
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod, amountEdited, paidSplit) VALUES (?, ?, ?, 10000, 1, ?, ?, 1, NULL)');
  [1, 2, 3].forEach((n) => insert.run(id, n, todayIso(), todayIso(), 'transfer'));
  const reservation = model.getByIdWithDetails(id);
  const stored = model.arrivalComplementDetailOf(reservation).detail;
  const quote = await liveQuote(id, { adults: 2 });
  assert.equal(quote.complementAmount, 7.2);
  const shape = (lines) => lines.map((l) => [l.kind, l.label, l.amount, l.bucket, l.postes]);
  assert.deepEqual(shape(quote.complementDetailLines), shape(stored));
  assert.deepEqual(splitComplementByPoste(quote.complementDetailLines, 7.2), splitComplementByPoste(stored, 7.2));
  assert.equal(stored[0].bucket, 'tax', 'the installments, stay first, booked none of the tax: the rest books it');
  assert.equal(reservation.complementAdjustment.floor, 7.2);
});
