// specs/sas/outside-booking-sas.md rule 42 and specs/pricing/pricing-components.md rule 86 (end review R1-4) — a sale's e-mail is logged like every other:
// the rolling purge keeps it for the retention window after the later of its sale day and its send, and never takes it for an orphan of a stay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { buildModel } = require('../domains/emails/models/emailLogModel');
const { STAY_RETENTION_DAYS } = buildModel;
const sales = require('../domains/payments/models/standaloneSalesModel');

const model = buildModel(db);
const sale = (soldAt) => sales.insertSale({ soldAt, status: 'due', totalCents: 650 });
const log = (saleId, sentAt) => {
  const info = db.prepare("INSERT INTO email_log (templateId, reservationId, saleRef, sentAt, status, renderedSubject, renderedBody) VALUES (NULL, NULL, ?, ?, 'failed', 'S', 'B')")
    .run(`standalone:${saleId}`, sentAt);
  return Number(info.lastInsertRowid);
};
const left = () => db.prepare('SELECT saleRef FROM email_log WHERE saleRef IS NOT NULL ORDER BY id').all().map((r) => r.saleRef);

const { OUTSIDE_STAY_RETENTION_DAYS } = buildModel;
test('rule 42, then rule 15 of specs/emails/outside-stay-email-log.md — a sale\'s e-mail is kept 30 days after it was sent, whatever the day of its sale; an older one is purged', () => {
  const recent = sale('2027-03-10T09:00:00.000Z'); // date-literal-ok — fixture rows written by raw SQL and read back by key, no write path checks them against today
  const old = sale('2027-02-01T09:00:00.000Z'); // date-literal-ok — fixture rows written by raw SQL and read back by key, no write path checks them against today
  log(recent, '2027-03-10 09:05:00'); // date-literal-ok — fixture rows written by raw SQL and read back by key, no write path checks them against today
  log(old, '2027-02-01 09:05:00'); // date-literal-ok — fixture rows written by raw SQL and read back by key, no write path checks them against today
  model.purgeRealizedStays('2027-03-10'); // date-literal-ok — fixture rows written by raw SQL and read back by key, no write path checks them against today
  assert.deepEqual(left(), [`standalone:${recent}`], 'the old one is gone, the one sent today is kept');
  assert.equal(OUTSIDE_STAY_RETENTION_DAYS, 30);
  model.purgeRealizedStays('2027-04-09'); // date-literal-ok — 30 days after the send of the recent row
  assert.deepEqual(left(), [`standalone:${recent}`], 'still inside the window on its last day');
  model.purgeRealizedStays('2027-04-10'); // date-literal-ok — the day after the window
  assert.deepEqual(left(), []);
});
