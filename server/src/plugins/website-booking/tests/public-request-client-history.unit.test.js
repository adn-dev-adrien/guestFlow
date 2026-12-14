require('./isolatedDb');
// specs/resources/outside-booking-client-record.md rules 17a, 17b — the client a website request creates is traced with its own origin, « Demande de réservation sur le site », never « À la main ».
const test = require('node:test');
const assert = require('node:assert/strict');

// date-literal-ok: the suite pins its own today
require('../../../domains/reservations/utils/reservationHelpers').getTodayIsoDate = () => '2027-01-01';
const db = require('../../../database');
require('../settings').termsSettings = () => ({ requireTermsAcceptance: false });
const bookingCtl = require('../controllers/publicBookingRequestController');

const pid = db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 6)").run().lastInsertRowid;
db.prepare(`INSERT INTO pricing_rules (propertyId, label, pricePerNight, dateRanges, minNights) VALUES (?, 'An', 100, ?, 1)`)
  // date-literal-ok: a tariff season of the suite's own year
  .run(pid, JSON.stringify([{ startDate: '2027-01-01', endDate: '2027-12-31' }]));

test('rule 17a — a client created by a website request leaves one `create` entry whose origin is the request', () => {
  const r = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  bookingCtl.create({
    // date-literal-ok: a stay of the suite's own year, never compared with today
    body: { propertyId: pid, startDate: '2027-07-03', endDate: '2027-07-05', adults: 2, guest: { firstName: 'Nora', lastName: 'Visiteuse', email: 'nora.visiteuse@example.fr', phone: '06 12 34 56 78' } },
    headers: {}, query: {},
  }, r);
  assert.equal(r.statusCode, 201);
  const client = db.prepare("SELECT id FROM clients WHERE email = 'nora.visiteuse@example.fr'").get();
  assert.deepEqual(db.prepare('SELECT eventType, source FROM client_history WHERE clientId = ?').all(client.id), [{ eventType: 'create', source: 'Demande de réservation sur le site' }]);
});

test('rule 17b — a purged request takes the history of the client it created with it; a client that stays keeps his', () => {
  const { runRequestPurge } = require('../requestPurge');
  require('../../../domains/emails/utils/notificationService').notifyNewSiteDevis = async () => {};
  const make = (email, start, end) => {
    const r = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    bookingCtl.create({ body: { propertyId: pid, startDate: start, endDate: end, adults: 2, guest: { firstName: 'Paul', lastName: 'Purge', email, phone: '+33612345678' } }, headers: {}, query: {}, visitor: {} }, r);
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    const id = r.body.data.requestId;
    db.prepare("UPDATE reservations SET createdAt = datetime('now', '-31 days') WHERE id = ?").run(id);
    db.prepare("UPDATE public_request_stays SET lastRequestAt = datetime('now', '-31 days') WHERE reservationId = ?").run(id);
    return db.prepare('SELECT clientId FROM reservations WHERE id = ?').get(id).clientId;
  };
  const history = (clientId) => db.prepare('SELECT COUNT(*) AS n FROM client_history WHERE clientId = ?').get(clientId).n;
  // date-literal-ok: a stay of the suite's own year, never compared with today
  const gone = make('purge.gone@example.fr', '2027-08-03', '2027-08-05');
  const kept = db.prepare("SELECT id FROM clients WHERE email = 'nora.visiteuse@example.fr'").get().id;
  assert.equal(history(gone), 1);
  const out = runRequestPurge();
  assert.ok(out.clientsDeleted >= 1, JSON.stringify(out));
  assert.equal(db.prepare('SELECT 1 FROM clients WHERE id = ?').get(gone), undefined);
  assert.equal(history(gone), 0);
  assert.equal(history(kept), 1);
});
