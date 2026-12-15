// specs/pricing/pricing-components.md §3 rule 76 — the one trop-perçu formula (Σ allocations − the stay's total − the free lines given back).
// specs/payments/reservation-refunds.md rule 34 — a stay reduced below what the guest already paid is a
// trop-perçu: the save says so with the amount the server computed, and the fiche offers the refund.
// Review 2026-10-18, F3: reservation 22296 had 798,20 € received online and a solde lowered to 665 €,
// with nothing on the fiche to say so.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

// The stays hang on today: a literal date becomes a stay in the past.
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

const { overpayment } = require('../domains/pricing/utils/pricing/refunds/overpayment');

// Rule 76: the one formula, in cents — Σ allocations less the stay's total less the free « Trop-perçu » lines given back.
const ctx = (over = {}) => ({ platform: 'direct', paymentsCents: 0, totalCents: 0, overpaymentRefundedCents: 0, ...over });

test('rule 34 — a paid bucket counts what its captured contribs collected, not the lowered stored amount', () => {
  assert.equal(overpayment(ctx({ paymentsCents: 79820, totalCents: 66500 })).cents, 13320);
});

test('rule 34 — an unpaid bucket collects nothing, so nothing is in excess', () => {
  assert.deepEqual(overpayment(ctx({ paymentsCents: 0, totalCents: 80000 })), { cents: 0, unclampedCents: -80000 });
});

test('rule 34 — the caisse interne is money received; the trop-perçu given back is netted', () => {
  assert.equal(overpayment(ctx({ paymentsCents: 79820, totalCents: 66500 })).cents, 13320);
  assert.equal(overpayment(ctx({ paymentsCents: 79820, totalCents: 66500, overpaymentRefundedCents: 10000 })).cents, 3320);
  assert.equal(overpayment(ctx({ paymentsCents: 79820, totalCents: 66500, overpaymentRefundedCents: 20000 })).cents, 0);
});

test('rule 34 — the new schedule is what the save would store: the posted fiche lowers the stored total by the engine drift', () => {
  const held = ctx({ paymentsCents: 24000, totalCents: 80000 });
  assert.equal(overpayment({ ...held, totalCents: 24000 + 5600 }, { basis: 'asSaved' }).cents, 0);
  assert.equal(overpayment({ ...held, totalCents: 24000, engineDriftCents: 0 }, { basis: 'asSaved' }).cents, 0);
  assert.equal(overpayment({ ...held, totalCents: 24000, engineDriftCents: 4000 }, { basis: 'asSaved' }).cents, 4000, 'a fiche 40 € cheaper: 40 € in excess');
  assert.equal(overpayment({ ...held, totalCents: 1000, engineDriftCents: 9000 }, { basis: 'asSaved' }).cents, 24000, 'a posted fiche costs 0 at least');
});

// End to end on the real boot schema: a solde paid online, then a save with fewer guests.
function fixture() {
  const db = require('../database');
  const controller = require('../domains/reservations/controllers/reservationsController');
  const { recordStayPayment, depsFor } = require('../domains/reservations/utils/stayPaymentRecorder');
  db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson, depositEnabled)
              VALUES (1, 'Gîte', 8, 'per_day_per_person', 4, 0)`).run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
  const optionId = db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Petit déjeuner test', 'per_person_per_night', 8)").run().lastInsertRowid;
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(optionId);
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Revue')").run();
  const body = (adults) => ({
    propertyId: 1, clientId: 1, startDate: inDays(90), endDate: inDays(93),
    checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0,
    depositDisabled: 1, options: [{ optionId, quantity: 1 }],
  });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  controller.create({ body: body(6), user: { role: 'admin' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const id = res.body.id;
  recordStayPayment(depsFor(db), { reservationId: id, bucket: 'balance', paidDate: inDays(-16), keepPaymentOnCaptureFailure: true });
  return { db, controller, id, body };
}

test('rule 34 — paid online, then reduced: 409 OVERPAID with the amount, saved once confirmed, then offered as a refund', async () => {
  const { db, controller, id, body } = fixture();
  const paid = db.prepare('SELECT balanceAmount FROM reservations WHERE id = ?').get(id).balanceAmount;

  const refused = controller.performUpdate(id, body(2));
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'OVERPAID');
  assert.ok(refused.body.overpaymentTtc > 0);
  assert.match(refused.body.error, /^Trop-perçu : \d+,\d{2} € déjà encaissés au-delà du nouveau total\.$/);
  assert.equal(db.prepare('SELECT adults FROM reservations WHERE id = ?').get(id).adults, 6, 'nothing written');

  const forced = controller.performUpdate(id, { ...body(2), forceOverpayment: true });
  assert.equal(forced.status, 200, JSON.stringify(forced.body));
  const after = db.prepare('SELECT balanceAmount FROM reservations WHERE id = ?').get(id).balanceAmount;
  assert.equal(after, paid, 'rule 36 — the paid solde keeps what it collected');
  const expected = refused.body.overpaymentTtc;

  const refunds = require('../domains/finance/controllers/refundsController');
  assert.equal(await liveOverpayment(controller, id, body(2)), expected, 'the fiche shows the trop-perçu');

  // An unrelated save of a stay already over-collected is not stopped again.
  const again = controller.performUpdate(id, { ...body(2), notes: 'Arrivée tardive' });
  assert.equal(again.status, 200, JSON.stringify(again.body));

  // Once refunded, there is nothing left to warn about.
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  refunds.create({
    params: { id },
    body: { refundDate: inDays(-16), method: 'transfer', reason: '', fromOverpayment: true, overpaymentTtc: expected, lines: [{ label: 'Trop-perçu', bucket: 'options', amountTtc: expected }] },
  }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(await liveOverpayment(controller, id, body(2)), 0);
});

// The quote the fiche asks for carries the live trop-perçu.
async function liveOverpayment(controller, id, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await controller.calculatePrice({ body: { ...body, selectedOptions: body.options, reservationId: id }, user: { role: 'admin' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body.overpaymentTtc;
}

// The engine keeps a paid acompte and solde frozen: reducing the stay afterwards leaves them above the
// new total (browser check 2026-10-18 — 1 adult fewer, 3,60 € of tourist tax, nothing said).
test('rule 34 — acompte and solde paid, then the stay reduced: the frozen excess is a trop-perçu', async () => {
  const db = require('../database');
  const controller = require('../domains/reservations/controllers/reservationsController');
  db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson) VALUES (2, 'Lodge', 8, 'per_day_per_person', 1.2)").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (2, 'Standard', 100)").run();
  const body = (adults, extra = {}) => ({
    propertyId: 2, clientId: 1, startDate: inDays(121), endDate: inDays(124),
    checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, ...extra,
  });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  controller.create({ body: body(2), user: { role: 'admin' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const id = res.body.id;
  const row = db.prepare('SELECT depositAmount, balanceAmount, touristTaxTotal FROM reservations WHERE id = ?').get(id);
  const { recordStayPayment, depsFor } = require('../domains/reservations/utils/stayPaymentRecorder');
  recordStayPayment(depsFor(db), { reservationId: id, bucket: 'full', paidDate: inDays(-16) });

  const paidFlags = { depositPaid: true, balancePaid: true, depositAmount: row.depositAmount, balanceAmount: row.balanceAmount };
  assert.equal(await liveOverpayment(controller, id, body(2, paidFlags)), 0, 'nothing in excess before the change');
  const refused = controller.performUpdate(id, body(1, paidFlags));
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'OVERPAID');
  assert.equal(refused.body.overpaymentTtc, 3.6, 'one adult × 3 nights × 1,20 €');
  assert.equal(await liveOverpayment(controller, id, body(1, paidFlags)), 3.6);
});
