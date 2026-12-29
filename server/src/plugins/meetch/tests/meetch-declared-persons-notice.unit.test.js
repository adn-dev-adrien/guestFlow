/**
 * specs/plugins/meetch-cancellation-insurance.md rules 35-36 — the address warning that never blocks, and the e-mail token
 * of the notice; plus the additive migration of §3.6.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { createMeetchController } = require('../controller');
const { emailContextProvider } = require('../emailContext');
const { MIGRATIONS } = require('../migrations');
const { freshMeetchDb, fakeMeetchSettings, insertReservation, silentLogger } = require('./meetchFixtures');

const NOW = () => new Date('2027-06-01T10:00:00Z'); // date-literal-ok: the clock injected into the controller.

test('rule 35 — a missing postal address warns on the fiche, a full one says nothing', () => {
  const db = freshMeetchDb();
  const controller = createMeetchController({ db, model: buildModel(db), settingsModel: fakeMeetchSettings(), now: NOW, logger: silentLogger });
  const id = insertReservation(db);
  const block = () => controller.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id));
  assert.equal(block().addressWarning, 'Adresse du client manquante');
  db.prepare("UPDATE clients SET street = 'rue des Lilas', postalCode = '18000', city = 'Bourges' WHERE id = 1").run();
  assert.equal(block().addressWarning, null);
  db.close();
});

test('rule 36 — the notice link only for a direct stay carrying the insurance line', () => {
  const db = freshMeetchDb();
  const provider = emailContextProvider(db, fakeMeetchSettings());
  const urlOf = (id) => provider.build(id).tokens.cancellationInsuranceNoticeUrl;
  assert.equal(urlOf(insertReservation(db, { depositPaid: 0 })), 'https://meetch.example/notice.pdf');
  assert.equal(urlOf(insertReservation(db, { insured: false })), '');
  assert.equal(urlOf(insertReservation(db, { platform: 'booking' })), '');
  db.close();
});

test('the §3.6 migration runs twice without harm', () => {
  const db = freshMeetchDb();
  for (const migration of MIGRATIONS) migration.up(db);
  for (const migration of MIGRATIONS) migration.up(db);
  db.close();
});
