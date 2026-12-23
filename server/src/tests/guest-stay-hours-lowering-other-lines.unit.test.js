// specs/guest-app/guest-app-early-late-booking.md rule 16 — the guest-lowering permission (`arrivalTimeChange.refund`) covers the early / late lines only: a paid line of another kind
// removed or lowered in the same save keeps the usual refusal.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, stay, row, beer, addDaysToIsoDate,
} = require('./saleRound1Fixtures');
const extraSale = require('../domains/reservations/utils/extraSale');
const ctrl = require('../domains/reservations/controllers/reservationsController');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');

const at = (id, time, offset = 0) => new Date(`${addDaysToIsoDate(row(id).startDate, offset)}T${time}:00`);

function cardPaidBeer(platform = 'direct') {
  const id = stay(3);
  if (platform !== 'direct') db.prepare('UPDATE reservations SET platform = ? WHERE id = ?').run(platform, id);
  const now = at(id, '12:00', -3);
  assert.equal(ctrl.performUpdate(id, { ...storedBody(id), restatePricing: true }, { now }).status, 200);
  db.prepare("UPDATE reservations SET balancePaid = 1, balancePaidDate = '2026-01-01' WHERE id = ?").run(id); // date-literal-ok: a paid flag's date, never read by the judgment
  const requests = [{ articleRef: `option:${beer}`, quantity: 5 }];
  const quoted = extraSale.quote(id, requests, { now, source: 'shop' });
  const sold = extraSale.sell(id, requests, { now, source: 'shop', paid: { amountCents: quoted.totalCents, ref: 'card-1' }, orderRef: 'order:1' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  return { id, now };
}

test('a paid line that is not an hour is not removable under the guest-lowering permission', () => {
  const { id, now } = cardPaidBeer();
  const body = storedBody(id);
  body.options = body.options.filter((o) => Number(o.optionId) !== beer);
  const saved = ctrl.performUpdate(id, body, { now, arrivalTimeChange: { refund: true } });
  assert.deepEqual([saved.status, saved.body.code], [409, 'LINE_PAID']);
});

test('a paid line that is not an hour is not forced owed-back when offered in the same save (a platform stay asks to confirm)', () => {
  const { id, now } = cardPaidBeer('Booking');
  const body = storedBody(id);
  body.options = body.options.map((o) => (Number(o.optionId) === beer ? { ...o, offered: true } : o));
  const saved = ctrl.performUpdate(id, body, { now, arrivalTimeChange: { refund: true } });
  assert.deepEqual([saved.status, saved.body.code], [409, 'OVERPAID']);
});
