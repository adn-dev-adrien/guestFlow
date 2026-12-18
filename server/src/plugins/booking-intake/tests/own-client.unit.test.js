// specs/platforms/booking-extranet-intake.md rule 27 — the guest gets a client of their own. The iCal import gave
// one placeholder client to every stay of a feed (« Closed Not available » on Booking's), so filling a
// fiche used to rename every other stay sharing it, e-mail included (review 2026-10-18, B1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, property, client, reservation } = require('../../../tests/testDb');

const { buildModel, TABLE_SQL } = require('../intakesModel');
const { createIntakeService } = require('../intakeService');
const { PAGE_6300000001 } = require('./fixtures');

const DAVID = { name: 'David Roux', email: 'droux.4444@guest.booking.com', resId: '6300000001' };
const MIKE = { name: 'Mike Leroy', email: 'eleroy.5555@guest.booking.com', resId: '6300000002' };

const pageFor = (guest) => ({
  hotelId: '14407976',
  resId: guest.resId, // the real schema keeps a booking number unique: each guest has their own
  text: PAGE_6300000001.split('6300000001').join(guest.resId).split('Camille Sierra').join(guest.name).split('csierra.123456@guest.booking.com').join(guest.email),
});

// A database with the intake table and the stays it touches, and a core that writes them the way the real one does.
function setup() {
  const db = testDb();
  db.exec(TABLE_SQL);
  property(db, { id: 1 });
  client(db, { id: 140, firstName: 'Closed', lastName: 'Not available', email: null }); // the placeholder has no e-mail (the column defaults to '')
  [22307, 22308].forEach((id) => reservation(db, { id, propertyId: 1, clientId: 140, startDate: '2026-11-06', endDate: '2026-11-08', platform: 'Booking', adults: 1, children: 0, teens: 0, babies: 0, notes: '' })); // date-literal-ok: window scenario
  const RES_COLUMNS = ['clientId', 'platform', 'reservationNumber', 'adults', 'children', 'teens', 'babies', 'checkInTime', 'notes',
    'platformGrossAmount', 'platformTouristTaxAmount', 'platformPayoutAmount'];
  const target = { id: 22307 };
  const findOrCreate = (p) => db.prepare('SELECT * FROM clients WHERE lower(email) = lower(?)').get(p.email)
    || db.prepare('SELECT * FROM clients WHERE id = ?').get(db.prepare(
      'INSERT INTO clients (firstName, lastName, email, phone, emailLanguage) VALUES (?, ?, ?, ?, ?)',
    ).run(p.firstName, p.lastName, p.email, p.phone || null, p.emailLanguage).lastInsertRowid);
  const service = createIntakeService({
    intakes: buildModel(db),
    hotelIds: () => ({ 1: '14407976' }),
    today: () => '2026-10-16',
    now: () => new Date(2026, 9, 16, 9, 0),
    findReservations: () => [{ id: target.id }],
    getReservation: (id) => db.prepare(`
      SELECT r.*, c.firstName, c.lastName, c.email, c.phone FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?
    `).get(id),
    clientShared: (clientId, reservationId) => Boolean(db
      .prepare('SELECT 1 FROM reservations WHERE clientId = ? AND id != ? LIMIT 1').get(clientId, reservationId == null ? -1 : reservationId)),
    core: {
      // Like the core (SDK 2.7.0): the client of `opts.client`, found by e-mail or created, becomes the fiche's.
      updateReservation: (id, rawPatch, opts = {}) => {
        const own = opts.client ? findOrCreate(opts.client) : null;
        const patch = own ? { ...rawPatch, clientId: own.id } : rawPatch;
        const cols = RES_COLUMNS.filter((c) => c in patch);
        db.prepare(`UPDATE reservations SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`)
          .run({ ...Object.fromEntries(cols.map((c) => [c, patch[c]])), id });
        return { status: 200, clientId: own ? own.id : undefined, body: { ok: true } };
      },
      updateClient: (id, p) => db.prepare('UPDATE clients SET firstName = ?, lastName = ?, email = ? WHERE id = ?').run(p.firstName, p.lastName, p.email, id),
      suggestBeds: () => ({ singleBeds: 6, doubleBeds: 4 }),
      platformCommission: (f) => Math.round((f.gross - f.payout) * 100) / 100,
      touristTaxMode: () => 'platform',
      platformAmountsChecked: () => {},
    },
  });
  const guestOf = (id) => db.prepare('SELECT c.id, c.firstName, c.lastName, c.email FROM reservations r JOIN clients c ON c.id = r.clientId WHERE r.id = ?').get(id);
  const fill = (id, guest) => { target.id = id; return service.handlePage(pageFor(guest)); };
  return { db, service, guestOf, fill };
}

test('specs/platforms/booking-extranet-intake.md rule 27: two stays sharing the placeholder client, filled in turn, each get their own guest', () => {
  const { fill, guestOf, db } = setup();
  assert.equal(fill(22307, DAVID).status, 'applied');
  assert.equal(guestOf(22307).email, DAVID.email);
  assert.equal(guestOf(22308).email, null, 'the other stay keeps its placeholder');
  assert.equal(fill(22308, MIKE).status, 'applied', 'the second stay is still untouched, not « déjà remplie »');
  assert.deepEqual([guestOf(22307).firstName, guestOf(22307).email], ['David', DAVID.email]);
  assert.deepEqual([guestOf(22308).firstName, guestOf(22308).email], ['Mike', MIKE.email]);
  assert.deepEqual(db.prepare('SELECT firstName, lastName, email FROM clients WHERE id = 140').get(),
    { firstName: 'Closed', lastName: 'Not available', email: null }, 'the shared placeholder is never written');
});

test('specs/platforms/booking-extranet-intake.md rule 27: a shared client already carrying another guest’s e-mail counts as untouched', () => {
  const { db, fill, guestOf } = setup();
  db.prepare("UPDATE clients SET firstName = 'David', lastName = 'Roux', email = ? WHERE id = 140").run(DAVID.email);
  assert.equal(fill(22308, MIKE).status, 'applied');
  assert.equal(guestOf(22308).email, MIKE.email);
  assert.equal(guestOf(22307).email, DAVID.email, 'the other stay is left as it was');
});

test('specs/platforms/booking-extranet-intake.md rule 27: « Appliquer » on a proposal relinks the fiche, never renames the other guest', () => {
  const { db, service, fill, guestOf } = setup();
  fill(22307, DAVID);
  db.prepare('UPDATE reservations SET clientId = (SELECT clientId FROM reservations WHERE id = 22307), platformGrossAmount = 1 WHERE id = 22308').run();
  const proposed = fill(22308, MIKE);
  assert.equal(proposed.status, 'proposed');
  const intake = db.prepare("SELECT id FROM booking_intakes WHERE status = 'proposed'").get();
  assert.equal(service.applyProposal(intake.id).status, 'applied');
  assert.equal(guestOf(22308).email, MIKE.email);
  assert.deepEqual([guestOf(22307).firstName, guestOf(22307).email], ['David', DAVID.email]);
});

test('specs/platforms/booking-extranet-intake.md rule 27: a client found by e-mail that another stay uses is linked, not rewritten', () => {
  const { db, fill, guestOf } = setup();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (200, 'Dave', 'Roux-Martin', ?)").run(DAVID.email);
  db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate) VALUES (21000, 1, 200, '2025-07-01', '2025-07-04')").run();
  assert.equal(fill(22307, DAVID).status, 'applied');
  assert.equal(guestOf(22307).id, 200);
  assert.deepEqual([guestOf(21000).firstName, guestOf(21000).lastName], ['Dave', 'Roux-Martin']);
});
