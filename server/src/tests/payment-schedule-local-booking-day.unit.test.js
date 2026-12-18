// specs/payments/payment-schedule-and-cancellation.md rule 54 — the payment schedule reads the booking day on the
// operator's calendar, like the VAT regime and « today ». `createdAt` is a UTC timestamp: between 00:00
// and 01:00 / 02:00 in Paris its first ten characters are still yesterday, so the schedule computed on
// create (local day) flipped at the first unchanged re-save (UTC day). The clock is frozen at
// 2026-10-30T23:30Z: 31/10 00:30 in Paris, still 30/10 in UTC.
process.env.TZ = 'Europe/Paris';
process.env.DB_PATH = ':memory:';

const FROZEN = Date.parse('2026-10-30T23:30:00Z');
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...args) { if (args.length === 0) super(FROZEN); else super(...args); }
  static now() { return FROZEN; }
};

const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { toIsoDay, isLastMinuteStay, resolveDepositDueDate } = require('../domains/pricing/utils/paymentSchedule');
const { testDb, settings, property, client, insertRow } = require('./testDb');


const SCHEDULE_COLUMNS = 'depositAmount, depositDueDate, balanceAmount, balanceDueDate, finalPrice';
// Booked on 31/10 (Paris), arrival 30/11: exactly 30 days out, the last-minute threshold (inclusive).
const LAST_MINUTE_STAY = { propertyId: 1, clientId: 1, startDate: '2026-11-30', endDate: '2026-12-03', adults: 2, platform: 'direct' };

test('rule 54 — toIsoDay keeps a date-only value as it is', () => {
  assert.equal(toIsoDay('2026-10-30'), '2026-10-30');
});

test('rule 54 — toIsoDay reads a UTC datetime on its Paris day', () => {
  assert.equal(toIsoDay('2026-10-30 23:30:00'), '2026-10-31');
  assert.equal(toIsoDay('2026-10-30T23:30:00.000Z'), '2026-10-31');
  assert.equal(toIsoDay('2026-10-30 12:00:00'), '2026-10-30');
});

test('rule 54 — toIsoDay rejects what is not a day', () => {
  assert.equal(toIsoDay(null), null);
  assert.equal(toIsoDay(''), null);
  assert.equal(toIsoDay('not a date'), null);
});

test('rule 54 — a stay booked at 00:30 Paris, 30 days out, is last-minute from the timestamp too', () => {
  assert.equal(isLastMinuteStay({ bookingDate: '2026-10-30 23:30:00', startDate: '2026-11-30' }), true);
  assert.equal(isLastMinuteStay({ bookingDate: '2026-10-31', startDate: '2026-11-30' }), true);
});

test('rule 54 — the acompte deadline counts from the Paris booking day', () => {
  assert.equal(resolveDepositDueDate({ bookingDate: '2026-10-30 23:30:00', depositDueDays: 7 }), '2026-11-07');
});

test('rule 54 — devis: an unchanged re-save keeps the schedule it was created with', () => {
  const db = testDb();
  settings(db, { quoteValidityDays: 30 });
  // depositEnabled: the hand-built table had no switch; the real default (0) would make « no acompte » trivial.
  property(db, { id: 1, name: 'Maison test', depositPercent: 30, balanceDaysBefore: 30, depositEnabled: 1 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  db.generateDevisNumber = () => 'D-TEST-1';
  const model = devisModel.buildModel(db);

  const { data } = model.create(LAST_MINUTE_STAY);
  const read = () => db.prepare(`SELECT ${SCHEDULE_COLUMNS} FROM reservations WHERE id = ?`).get(data.id);
  const created = read();
  assert.equal(created.depositAmount, 0, 'booked 30 days out: one single payment');

  const saved = model.update(data.id, { ...LAST_MINUTE_STAY, status: 'draft' });
  assert.ok(!saved.error, JSON.stringify(saved));
  assert.deepEqual(read(), created);
});

// The reservation path: the real controller on the boot schema. SQLite stamps `createdAt` with its own
// clock, so the row is given the frozen instant's UTC timestamp, as a real save at 00:30 would carry.
const fakeRes = () => ({
  statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

test('rule 54 — reservation: an unchanged re-save and the fiche keep the schedule it was created with', async () => {
  const db = require('../database');
  const controller = require('../domains/reservations/controllers/reservationsController');
  db.prepare("INSERT INTO properties (id, name, maxGuests, depositPercent, depositEnabled, balanceDaysBefore) VALUES (1, 'Maison test', 4, 30, 1, 30)").run();
  db.prepare('INSERT INTO pricing_rules (propertyId, pricePerNight, minNights) VALUES (1, 120, 1)').run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont')").run();
  const body = {
    ...LAST_MINUTE_STAY, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 1, babyBeds: 0,
    checkInTime: '16:00', checkOutTime: '10:00', reservationOptions: [], discountPercent: 0, customPrice: '',
  };

  const created = fakeRes();
  await controller.create({ body }, created);
  assert.equal(created.statusCode, 200, JSON.stringify(created.body));
  const { id } = created.body;
  db.prepare("UPDATE reservations SET createdAt = '2026-10-30 23:30:00' WHERE id = ?").run(id);
  const read = () => db.prepare(`SELECT ${SCHEDULE_COLUMNS} FROM reservations WHERE id = ?`).get(id);
  const stored = read();
  assert.deepEqual([stored.depositAmount, stored.balanceAmount], [0, 360], 'booked 30 days out: one single payment');

  const saved = fakeRes();
  await controller.update({ params: { id: String(id) }, body: { ...body } }, saved);
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
  assert.deepEqual(read(), stored);

  const preview = fakeRes();
  await controller.calculatePrice({ body: { ...body, reservationId: id } }, preview);
  assert.equal(preview.statusCode, 200, JSON.stringify(preview.body));
  const { depositAmount, depositDueDate, balanceAmount, balanceDueDate } = preview.body;
  assert.deepEqual(
    { depositAmount, depositDueDate, balanceAmount, balanceDueDate },
    { depositAmount: stored.depositAmount, depositDueDate: stored.depositDueDate, balanceAmount: stored.balanceAmount, balanceDueDate: stored.balanceDueDate },
  );
});
