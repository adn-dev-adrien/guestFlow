const test = require('node:test');
const assert = require('node:assert/strict');
const { buildController } = require('../domains/dashboard/controllers/dashboardController');

// specs/gift-vouchers/voucher-paid-badge.md rule 4 — each stay alert of « Nouvelles réservations » carries what paid it in advance.
const stay = (id) => ({ kind: 'stay', key: `reservation:${id}`, reservationId: id, createdAt: `2026-01-0${id} 10:00:00` });
const badge = { label: 'Bon cadeau', amountCents: 12000, text: 'Bon cadeau · 120 €' };

function alerts(prepaidFor, listNewBookings = () => []) {
  let body;
  buildController({
    reservationsModel: { listNewReservations: () => [stay(1), stay(2)] }, listNewBookings, prepaidFor,
  }).newReservations({}, { json: (b) => { body = b; } });
  return body.alerts;
}

test('a stay paid by voucher carries its prepaid badges, another carries []', () => {
  const out = alerts((id) => (id === 2 ? [badge] : []));
  assert.deepEqual(out.map((a) => [a.reservationId, a.prepaid]), [[2, [badge]], [1, []]]);
});

test('a session row keeps its own prepaid field untouched by the stays', () => {
  const session = { kind: 'session', key: 'hourly-resources:9', platformLabel: 'Site', prepaid: [badge], createdAt: '2026-01-09 10:00:00' };
  const out = alerts(() => [], () => [session]);
  assert.deepEqual(out[0].prepaid, [badge]);
  assert.equal(out[0].platformLabel, 'Site');
});

test('the ledger of a devis carries no badge, a stay does', () => {
  const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
  const settlements = [{ tenders: [{ method: 'prepaid', label: 'Bon cadeau', amountCents: 12000 }], parts: [] }];
  const today = '2026-06-01'; // date-literal-ok: pure function, nothing compares it with the real today
  assert.equal(buildLedger({ row: { kind: 'reservation' }, settlements, today }).prepaid[0].amountCents, 12000);
  assert.deepEqual(buildLedger({ row: { kind: 'devis' }, settlements, today }).prepaid, []);
});
