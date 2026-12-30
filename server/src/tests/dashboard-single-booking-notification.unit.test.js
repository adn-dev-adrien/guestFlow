// specs/planning/dashboard-ical-new-reservations.md rules 16-19 — one home row per booking: what it brings in, one status,
// its payments no longer repeated in « Paiements reçus », and no « Devis confirmés » subject.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const { newBookingStatus } = require('../domains/dashboard/utils/newBookingStatus');
const { buildController } = require('../domains/dashboard/controllers/dashboardController');
const { storedHeadlineOf } = require('../domains/reservations/controllers/reservationsSupport');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { emailAmount } = require('../shared/emailMoney');

const headline = (amount, secondary = null) => ({ amount, secondary: secondary === null ? null : { amount: secondary } });
const unpaid = { platform: 'direct', depositAmount: 100, balanceAmount: 200 };
const statusOf = (row, h = headline(300)) => newBookingStatus(row, h).status;

test('rule 19 — the status, first match wins', () => {
  assert.deepEqual(newBookingStatus(unpaid, headline(0)), { status: { tone: 'warning', label: 'Montant à saisir' } });
  assert.deepEqual(statusOf({ ...unpaid, depositPaid: 1, balancePaid: 1 }), { tone: 'success', label: 'Payé' });
  assert.deepEqual(statusOf({ ...unpaid, depositPaid: 1 }), { tone: 'info', label: `Reste ${emailAmount(200)}` });
  assert.deepEqual(statusOf({ ...unpaid, depositPaid: 1, depositPaidCash: 1 }), { tone: 'info', label: `Reste ${emailAmount(200)}` });
  assert.deepEqual(statusOf({ platform: 'Booking', balanceAmount: 300 }), { tone: 'neutral', label: 'Versement plateforme à venir' });
  assert.deepEqual(statusOf(unpaid), { tone: 'warning', label: 'À payer' });
});

test('rule 19 — a stay paid in full by a prepaid voucher reads « Payé », an installment plan reads what is left', () => {
  // A voucher payment marks its bucket paid; the tender only says how.
  assert.equal(statusOf({ platform: 'direct', balanceAmount: 120, balancePaid: 1 }).label, 'Payé');
  const plan = { platform: 'direct', installmentsPaidAmount: 0, installmentsUnpaidAmount: 300 };
  assert.equal(statusOf(plan).label, 'À payer');
  assert.equal(statusOf({ ...plan, installmentsPaidAmount: 100, installmentsUnpaidAmount: 200 }).label, `Reste ${emailAmount(200)}`);
  assert.equal(statusOf({ ...plan, installmentsPaidAmount: 300, installmentsUnpaidAmount: 0 }).label, 'Payé');
});

function cardOf(options = {}) {
  let body;
  const controller = buildController({ listNewBookings: () => [], ...options });
  controller.newReservations({}, { json: (b) => { body = b; } });
  return body.alerts;
}

test('rule 18 — the amount is the fiche\'s « Total perçu », direct and platform', () => {
  const direct = f.createStay();
  const platform = f.createStay({ platform: 'Booking', customPrice: 400 });
  f.db.prepare('UPDATE reservations SET platformCommissionAmount = 45 WHERE id IN (?, ?)').run(direct, platform);
  f.db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, method, totalTtc) VALUES (?, ?, 'transfer', 20)").run(direct, f.inDays(0));
  const rows = new Map(cardOf().map((row) => [row.reservationId, row]));
  const directHead = storedHeadlineOf(reservationsModel.getRow(direct));
  const platformHead = storedHeadlineOf(reservationsModel.getRow(platform));
  assert.equal(directHead.secondary.label, 'Total perçu');
  assert.equal(rows.get(direct).amountLabel, emailAmount(directHead.secondary.amount));
  assert.equal(platformHead.label, 'Vous percevez');
  assert.equal(rows.get(platform).amountLabel, emailAmount(platformHead.amount));
  assert.equal(rows.get(platform).status.label, 'Versement plateforme à venir');
});

test('rule 18 — a stay that fails to compute is listed without amount, the others keep theirs', (t) => {
  t.mock.method(console, 'error', () => {});
  const [first, second] = [f.createStay(), f.createStay()];
  const rows = cardOf({ headlineOf: (row) => { if (row.id === first) throw new Error('boom'); return headline(10); } });
  assert.equal(rows.find((r) => r.reservationId === first).amountLabel, undefined);
  assert.equal(rows.find((r) => r.reservationId === second).amountLabel, emailAmount(10));
});

test('rule 17 — a payment on a listed booking leaves « Paiements reçus », one on an older booking stays', () => {
  const recent = f.createStay();
  const older = f.createStay();
  f.db.prepare("UPDATE reservations SET createdAt = datetime('now', '-25 hours') WHERE id = ?").run(older);
  let body;
  buildController({ receivedPayments: () => [{ reservationId: recent }, { reservationId: older }] })
    .paymentsReceived({}, { json: (b) => { body = b; } });
  assert.deepEqual(body.alerts, [{ reservationId: older }]);
});
