const test = require('node:test');
const assert = require('node:assert/strict');
const { frenchEuros } = require('../shared/money');
const { buildController } = require('../domains/dashboard/controllers/dashboardController');

// specs/gift-vouchers/voucher-paid-badge.md rule 4 — each stay alert of « Nouvelles réservations » carries what paid it in advance.
const stay = (id) => ({ kind: 'stay', key: `reservation:${id}`, reservationId: id, createdAt: `2026-01-0${id} 10:00:00` }); // date-literal-ok: ordering only, nothing compares it with today
const badge = { label: 'Bon cadeau', amountCents: 12000, text: `Bon cadeau · ${frenchEuros(120)}` };

function alerts(prepaidTendersOf, listNewBookings = () => []) {
  let body;
  buildController({
    reservationsModel: { listNewReservations: () => [stay(1), stay(2)] }, listNewBookings, prepaidTendersOf,
  }).newReservations({}, { json: (b) => { body = b; } });
  return body.alerts;
}

test('a stay paid by voucher carries its prepaid badges, another carries []', () => {
  const out = alerts(() => new Map([[2, [{ method: 'prepaid', label: 'Bon cadeau', amountCents: 12000 }]]]));
  assert.deepEqual(out.map((a) => [a.reservationId, a.prepaid]), [[2, [badge]], [1, []]]);
});

test('a session row keeps its own prepaid field untouched by the stays', () => {
  const session = { kind: 'session', key: 'hourly-resources:9', platformLabel: 'Site', prepaid: [badge], createdAt: '2026-01-09 10:00:00' }; // date-literal-ok: ordering only
  const out = alerts(() => new Map(), () => [session]);
  assert.deepEqual(out[0].prepaid, [badge]);
  assert.equal(out[0].platformLabel, 'Site');
});

test('rule 2 — the ledger of a devis carries no badge, a stay does', () => {
  const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
  const settlements = [{ tenders: [{ method: 'prepaid', label: 'Bon cadeau', amountCents: 12000 }], parts: [] }];
  const today = '2026-06-01'; // date-literal-ok: pure function, nothing compares it with the real today
  assert.equal(buildLedger({ row: { kind: 'reservation' }, settlements, today }).prepaid[0].amountCents, 12000);
  assert.deepEqual(buildLedger({ row: { kind: 'devis' }, settlements, today }).prepaid, []);
});

test('rule 4 — the model reads every stay\'s prepaid tenders in one statement, undone payments excluded', () => {
  const { testDb, property, client, reservation } = require('./testDb');
  const db = testDb();
  client(db, { id: 1 });
  property(db, { id: 1 });
  reservation(db, { id: 1 });
  reservation(db, { id: 2 });
  const { buildModel } = require('../domains/payments/models/paymentSettlementsModel');
  const settle = (reservationId, method, label) => {
    const id = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents) VALUES (?, 'bucket', 'balance', '2026-01-01', 1000)").run(reservationId).lastInsertRowid; // date-literal-ok: stored value only
    db.prepare('INSERT INTO payment_tenders (settlementId, position, method, amountCents, label) VALUES (?, 0, ?, 1000, ?)').run(id, method, label);
  };
  settle(1, 'prepaid', 'Bon cadeau');
  settle(1, 'card', null);
  const byStay = buildModel(db).prepaidTendersOf([1, 2]);
  assert.deepEqual(byStay.get(1).map((t) => t.label), ['Bon cadeau']);
  assert.deepEqual(byStay.get(2), []);
});
