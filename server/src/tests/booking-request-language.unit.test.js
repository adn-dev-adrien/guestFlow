/**
 * specs/site/site-english-version.md §3 rules 11-13 — the language, and the origin, of a public request.
 *
 * Two things are pinned here, both of them silently wrong before:
 *   - an explicit language overwrites the guest's stored one, silence does not — and silence is the
 *     normal case, since the plugin deployed today sends no language at all;
 *   - `requestOrigin` and the quote language survive the conversion to a reservation. Until they
 *     did, a booking from the website looked internal the moment it stopped being hypothetical.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

// The module exports a model bound to the app database, with the factory hung off `.create`.
const clientsModel = require('../domains/clients/models/clientsModel');
const { testDb, property, client } = require('./testDb');

function freshDb() {
  return testDb();
}

// ── Rule 11-12 — the language on the guest record ────────────────────────────

test('a guest created by an English request is stored as English', () => {
  const db = freshDb();
  const clients = clientsModel.create(db);
  const client = clients.insert({
    firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '', emailLanguage: 'en',
  });
  assert.equal(client.emailLanguage, 'en');
});

test('a guest created without any language is French, exactly as before', () => {
  const db = freshDb();
  const clients = clientsModel.create(db);
  const client = clients.insert({ firstName: 'Ada', lastName: 'Lovelace', email: 'a@b.c', phone: '' });
  assert.equal(client.emailLanguage, 'fr');
});

test('specs/site/site-english-version.md rule 21 — an update that does not mention the language leaves it alone', () => {
  // The accident this guard exists for: the client dialog opened from the reservation page did not
  // carry emailLanguage, and buildClientFields normalises an absent value to 'fr'. Editing a phone
  // number reset an English guest to French.
  const db = freshDb();
  const clients = clientsModel.create(db);
  const client = clients.insert({ firstName: 'Ada', lastName: 'L', email: 'a@b.c', emailLanguage: 'en' });

  const updated = clients.update(client.id, {
    firstName: 'Ada', lastName: 'L', email: 'a@b.c', phone: '0600000000',
  });
  assert.equal(updated.emailLanguage, 'en', 'an unmentioned language must survive the update');
});

test('an update that does mention the language sets it', () => {
  const db = freshDb();
  const clients = clientsModel.create(db);
  const client = clients.insert({ firstName: 'Ada', lastName: 'L', email: 'a@b.c', emailLanguage: 'en' });
  const updated = clients.update(client.id, {
    firstName: 'Ada', lastName: 'L', email: 'a@b.c', emailLanguage: 'fr',
  });
  assert.equal(updated.emailLanguage, 'fr', 'an explicit choice must be obeyed, in both directions');
});

test('an empty language on an update is still an explicit value, and means French', () => {
  const db = freshDb();
  const clients = clientsModel.create(db);
  const client = clients.insert({ firstName: 'Ada', lastName: 'L', email: 'a@b.c', emailLanguage: 'en' });
  const updated = clients.update(client.id, {
    firstName: 'Ada', lastName: 'L', email: 'a@b.c', emailLanguage: '',
  });
  assert.equal(updated.emailLanguage, 'fr');
});

// ── Rule 13 — what survives the conversion to a reservation ──────────────────

const devisModel = require('../domains/devis/models/devisModel');

/** A devis row as the public booking funnel writes one. */
function devisFromTheSite(overrides = {}) {
  const db = testDb();
  property(db, { id: 1, name: 'La Granja' });
  client(db, { id: 1 });
  const columns = {
    kind: 'devis', devisNumber: 'D-1', devisStatus: 'pending',
    propertyId: 1, clientId: 1, startDate: '2026-07-10', endDate: '2026-07-13',
    adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
    totalPrice: 600, finalPrice: 600,
    requestOrigin: 'public', publicToken: 'tok', pdfLanguage: 'fr',
    ...overrides,
  };
  const names = Object.keys(columns);
  db.prepare(`INSERT INTO reservations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...names.map((n) => columns[n]));
  const devisId = db.prepare("SELECT id FROM reservations WHERE kind = 'devis'").get().id;
  return { db, model: devisModel.buildModel(db), devisId };
}

test('a reservation born of a website request still says so', () => {
  const { db, model, devisId } = devisFromTheSite();
  const { data } = model.convertToReservation(devisId);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(data.reservationId);
  assert.equal(reservation.requestOrigin, 'public',
    'the origin badge must survive the conversion, or the site disappears from the statistics');
});

// specs/site/site-traffic-analytics.md rule 17 — the source travels with the origin.
test('a reservation born of a website request keeps where the visitor came from', () => {
  const raw = JSON.stringify({ referrer: 'l.instagram.com', landingPath: '/la-granja/' });
  const { db, model, devisId } = devisFromTheSite({
    attributionChannel: 'social', attributionLabel: 'Instagram', attribution: raw, attributionAt: '2026-09-28T10:00:00.000Z',
  });
  const { data } = model.convertToReservation(devisId);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(data.reservationId);
  assert.equal(reservation.attributionChannel, 'social');
  assert.equal(reservation.attributionLabel, 'Instagram');
  assert.equal(reservation.attribution, raw);
  assert.equal(reservation.attributionAt, '2026-09-28T10:00:00.000Z');
});

test('a reservation created internally is not relabelled as a website request', () => {
  const { db, model, devisId } = devisFromTheSite({ requestOrigin: null });
  const { data } = model.convertToReservation(devisId);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(data.reservationId);
  assert.equal(reservation.requestOrigin, null);
});

test('an English quote produces an English reservation on BOTH columns', () => {
  // They are read by different code paths: emails resolve from emailLanguage, the PDF from
  // pdfLanguage. Carrying one alone ships an English email with a French PDF attached.
  const { db, model, devisId } = devisFromTheSite({ pdfLanguage: 'en' });
  const { data } = model.convertToReservation(devisId);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(data.reservationId);
  assert.equal(reservation.emailLanguage, 'en');
  assert.equal(reservation.pdfLanguage, 'en');
});

test('a French quote stays French on both columns', () => {
  const { db, model, devisId } = devisFromTheSite({ pdfLanguage: 'fr' });
  const { data } = model.convertToReservation(devisId);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(data.reservationId);
  assert.equal(reservation.emailLanguage, 'fr');
  assert.equal(reservation.pdfLanguage, 'fr');
});
