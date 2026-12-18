// specs/platforms/booking-extranet-intake.md rule 28 — the read-only report of the reservations whose client was
// overwritten through a client shared with other stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['booking-intake'])) return;

const { findOverwrittenClients, formatReport } = require('../../scripts/diagnose-shared-clients');
const { testDb, insertRow, property, client } = require('./testDb');

function fixtureDb(file = null) {
  const db = testDb({ plugins: ['booking-intake'] });
  property(db, { id: 1, name: 'La Granja' });
  client(db, { id: 140, firstName: 'Emma', lastName: 'Leroy', email: 'emma.5@guest.booking.com' });
  client(db, { id: 141, firstName: 'Reserved', lastName: 'Ical' });
  client(db, { id: 300, firstName: 'Jean', lastName: 'Fidèle', email: 'jean@exemple.fr' });
  [
    [22307, 140, '2027-02-05', '2027-02-07', 'Booking', 'ical', '4444444444', 300],
    [22308, 140, '2027-02-26', '2027-02-28', 'Booking', 'ical', '5555555555', 400],
    [22309, 140, '2027-03-05', '2027-03-07', 'Booking', 'ical', '202610001', null],
    [22400, 141, '2027-04-01', '2027-04-03', 'Airbnb', 'ical', null, null],
    [22401, 141, '2027-04-10', '2027-04-12', 'Airbnb', 'ical', null, null],
    [21000, 300, '2025-07-01', '2025-07-04', 'Direct', 'manual', null, 900],
    [21001, 300, '2026-07-01', '2026-07-04', 'Direct', 'manual', null, 900],
  ].forEach(([id, clientId, startDate, endDate, platform, sourceType, reservationNumber, platformGrossAmount]) => insertRow(db, 'reservations', {
    id, propertyId: 1, clientId, startDate, endDate, platform, sourceType, reservationNumber, platformGrossAmount,
  }));
  insertRow(db, 'booking_intakes', {
    resId: '4444444444', hotelId: '1', reservationId: 22307, status: 'applied', createdAt: '2026-10-18 02:09',
    parsed: '{"booking":{"guest":{"firstName":"David","lastName":"Roux","email":"david.4@guest.booking.com"}}}',
  });
  insertRow(db, 'booking_intakes', {
    resId: '5555555555', hotelId: '1', reservationId: 22308, status: 'applied', createdAt: '2026-10-18 02:10',
    parsed: '{"booking":{"guest":{"firstName":"Emma","lastName":"Leroy","email":"emma.5@guest.booking.com"}}}',
  });
  if (file) fs.writeFileSync(file, db.serialize());
  return db;
}

test('specs/platforms/booking-extranet-intake.md rule 28: a client shared by iCal stays and carrying a guest’s e-mail is reported with its stays', () => {
  const { suspects } = findOverwrittenClients(fixtureDb());
  assert.deepEqual(suspects.map((s) => s.client.id), [140]);
  assert.deepEqual(suspects[0].reservations.map((r) => r.id), [22307, 22308, 22309]);
  assert.equal(suspects[0].owner, 22308, 'the applied intake whose guest has this e-mail owns the client');
  assert.equal(suspects[0].reservations[0].intake.guest.email, 'david.4@guest.booking.com');
});

test('specs/platforms/booking-extranet-intake.md rule 28: an untouched shared placeholder and a repeat direct guest are not suspects', () => {
  const ids = findOverwrittenClients(fixtureDb()).suspects.map((s) => s.client.id);
  assert.equal(ids.includes(141), false);
  assert.equal(ids.includes(300), false);
});

test('specs/platforms/booking-extranet-intake.md rule 28: the report names what to keep and what to check, in French', () => {
  const text = formatReport(findOverwrittenClients(fixtureDb()));
  assert.match(text, /Client 140 — Emma Leroy — emma\.5@guest\.booking\.com/);
  assert.match(text, /fiche 22308 \(n° 5555555555\).*à garder/);
  assert.match(text, /fiche 22307 .*saisie Booking 4444444444 : David Roux <david\.4@guest\.booking\.com>/);
  assert.match(text, /fiche 22309 .*à vérifier/);
  assert.equal(formatReport({ suspects: [] }), 'Aucun client partagé portant les coordonnées d’un voyageur : rien à réparer.');
});

test('specs/platforms/booking-extranet-intake.md rule 28: a database without the intake table is still diagnosed', () => {
  const db = fixtureDb();
  db.exec('DROP TABLE booking_intakes');
  const { suspects } = findOverwrittenClients(db);
  assert.equal(suspects[0].owner, null);
});

test('specs/platforms/booking-extranet-intake.md rule 28: the script opens the file read-only and leaves it byte-identical', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-diag-'));
  const file = path.join(dir, 'copy.db');
  fixtureDb(file).close();
  const before = fs.readFileSync(file);
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'diagnose-shared-clients.js'), file, '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(out).suspects.length, 1);
  assert.ok(before.equals(fs.readFileSync(file)));
  fs.rmSync(dir, { recursive: true, force: true });
});
