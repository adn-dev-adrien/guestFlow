require('./isolatedDb');
// specs/emails/site-quote-email.md rule 14d and specs/site/public-request-abuse-and-grouping.md rule 36 (loop r3, R3-4) — the purge of untouched website requests ignores a quote-mail
// link only once it is dead and settled: an open link, one still owed its deactivation at the provider and one still owed its
// last look (the codebase's `lastLookAt IS NOT NULL` marker) keep the request, so no payment is left without its stay.
const test = require('node:test');
const assert = require('node:assert/strict');

// date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
require('../../../domains/reservations/utils/reservationHelpers').getTodayIsoDate = () => '2027-01-01';
const db = require('../../../database');
require('../settings').termsSettings = () => ({ requireTermsAcceptance: false });
require('../../../domains/emails/utils/notificationService').notifyNewSiteDevis = async () => {};
const bookingCtl = require('../controllers/publicBookingRequestController');
const devisModel = require('../../../domains/devis/models/devisModel');

const pid = db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 6)").run().lastInsertRowid;
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, dateRanges, minNights) VALUES (?, 'An', 100, ?, 1)")
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  .run(pid, JSON.stringify([{ startDate: '2027-01-01', endDate: '2027-12-31' }]));

let day = 0;
function request(email) {
  day += 3;
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  const start = new Date(Date.UTC(2027, 6, day)).toISOString().slice(0, 10);
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  const end = new Date(Date.UTC(2027, 6, day + 2)).toISOString().slice(0, 10);
  const r = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  bookingCtl.create({ body: { propertyId: pid, startDate: start, endDate: end, adults: 2,
    guest: { firstName: 'A', lastName: 'B', email, phone: '+33612345678' } }, headers: {}, query: {}, visitor: {} }, r);
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  return r.body.data.requestId;
}
const mailLink = (id, fields) => db.prepare(`INSERT INTO payment_links (reservationId, type, url, amountCents, status, origin, expiresAt, lastPolledAt, remoteCancelPendingAt)
  VALUES (?, 'full', 'https://p', 100, ?, 'site-quote-mail', ?, ?, ?)`).run(id, fields.status, fields.expiresAt || null, fields.lastPolledAt || null, fields.pending || null);

test('R3-4: an open mail link keeps the request', () => {
  const id = request('r34-open@example.fr');
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  mailLink(id, { status: 'open', expiresAt: '2027-02-01T10:00:00.000Z' });
  assert.equal(devisModel.purgePublicRequest(id).deleted, false);
});

test('R3-4: a cancelled mail link still owed its deactivation keeps the request; once deactivated it goes', () => {
  const id = request('r34-cancelled@example.fr');
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  const link = mailLink(id, { status: 'cancelled', pending: '2027-01-01T10:00:00.000Z' }).lastInsertRowid;
  assert.equal(devisModel.purgePublicRequest(id).deleted, false);
  db.prepare('UPDATE payment_links SET remoteCancelPendingAt = NULL WHERE id = ?').run(link);
  assert.equal(devisModel.purgePublicRequest(id).deleted, true);
});

test('R3-4: an expired or dates-taken mail link still owed its last look keeps the request', () => {
  const expired = request('r34-lastlook-expired@example.fr');
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  const link = mailLink(expired, { status: 'expired', expiresAt: '2027-01-01T10:00:00.000Z', lastPolledAt: '2027-01-01T11:00:00.000Z' }).lastInsertRowid;
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  db.prepare("UPDATE payment_links SET lastLookAt = '2027-01-01T12:00:00.000Z' WHERE id = ?").run(link);
  assert.equal(devisModel.purgePublicRequest(expired).deleted, false, 'expired, last look owed');
  db.prepare('UPDATE payment_links SET lastLookAt = NULL WHERE id = ?').run(link);
  assert.equal(devisModel.purgePublicRequest(expired).deleted, true, 'last look done');

  const taken = request('r34-lastlook-taken@example.fr');
  const takenLink = mailLink(taken, { status: 'cancelled' }).lastInsertRowid;
  // date-literal-ok: the clock is pinned to 2027-01-01 by getTodayIsoDate above, the dates are fixtures of that day
  db.prepare("UPDATE payment_links SET cancelReason = 'dates-taken', lastLookAt = '2027-01-01T12:00:00.000Z' WHERE id = ?").run(takenLink);
  assert.equal(devisModel.purgePublicRequest(taken).deleted, false, 'dates-taken, last look owed');
});
