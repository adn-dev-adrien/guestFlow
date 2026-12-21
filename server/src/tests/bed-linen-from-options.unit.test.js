// specs/settings/settings-fewer-fields.md rule 22 — the bed linen is no answer of the property any more: the J-7 says what the
// property's options say (« Inclus par défaut » and « Offert »), whatever the way the property was created.

const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, seedClient, seedReservation } = require('./guestEmailSequenceFixtures');
const { applyProductisationSchema } = require('./helpers/solioProductisation');
const { buildController } = require('../domains/dashboard/controllers/onboardingController');
const { buildController: buildReadiness } = require('../domains/emails/controllers/emailReadinessController');
const propertiesModelModule = require('../domains/catalogue/models/propertiesModel');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');

function call(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    Promise.resolve(handler({ body: {}, params: {}, query: {}, ...req }, res));
  });
}

const FULL = { companyName: 'Les Cabanes', companyPhone: '06 12 34 56 78', smtpFromName: 'Claire', companyAddress: '1 place du Lac' };

function setup() {
  const db = freshDb();
  applyProductisationSchema(db);
  db.prepare('INSERT INTO app_settings (id) VALUES (1)').run();
  let row = { ...FULL };
  const settingsModel = { read: () => row, upsert: (p) => { row = { ...row, ...p }; } };
  const controller = buildController({ database: db, settingsModel, propertiesModel: propertiesModelModule.buildModel(db), plugins: { list: (req, res) => res.json([]) } });
  return { db, controller, settingsModel };
}

const PROPERTY = { name: 'Le Fournil', doubleBeds: '1', singleBeds: '0', maxGuests: '2', checkIn: '16:00', checkOut: '10:00', pricePerNight: '95' };

function j7(db, propertyId) {
  if (!db.prepare('SELECT 1 FROM clients WHERE id = 1').get()) seedClient(db, { id: 1 });
  const id = seedReservation(db, { propertyId, doubleBeds: 1, startDate: '2027-07-10', endDate: '2027-07-14' });
  const template = db.prepare("SELECT * FROM email_templates WHERE stableKey = 'arrival_reminder_7d'").get();
  const context = buildContext({ ...loadReservationGraph(db, id), settings: FULL, lang: 'fr', sequence: { lastMinute: false } });
  return renderTemplate({ subject: template.subject, body: template.body }, context).body;
}

function addLinenOption(db, propertyId, offered) {
  const { lastInsertRowid } = db.prepare("INSERT INTO options (title, price, priceType, autoOptionType) VALUES ('Linge de lit', 20, 'per_stay', 'bed_linen')").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, lastInsertRowid);
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, ?)').run(propertyId, lastInsertRowid, offered);
}

test('rule 22: the J-7 of an assistant property follows its options, and nothing is listed to complete', async () => {
  const { db, controller, settingsModel } = setup();
  const { body: { id } } = await call(controller.saveProperty, { body: PROPERTY });
  assert.match(j7(db, id), /draps/);
  const items = buildReadiness({ database: db, settingsModel }).compute().items;
  assert.ok(!items.some((i) => i.id === `property.linen:${id}`));
});

test('rule 22: the bed linen offered by default on the property is what makes the beds', async () => {
  const { db, controller } = setup();
  const { body: { id } } = await call(controller.saveProperty, { body: PROPERTY });
  addLinenOption(db, id, 1);
  assert.match(j7(db, id), /Nous préparerons les lits ainsi : 1 lit double/);
  assert.doesNotMatch(j7(db, id), /draps/);
});

test('rule 22: a property that existed before keeps its linen sentence (nothing pending)', () => {
  const db = freshDb();
  applyProductisationSchema(db);
  db.prepare("INSERT INTO properties (id, name, nameArticle, doubleBeds) VALUES (1, 'La Granja', 'à', 1)").run();
  assert.match(j7(db, 1), /draps/);
});
