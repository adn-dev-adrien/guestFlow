// Shared fixture of specs/resources/resource-booking-pricing-and-invoicing.md suites: an in-memory database with the plugin's
// table at its current migration, one « Bain fictif » (10:00-22:00, slot 30 min, minimum 60 min, guest 25 / 35 €/h from
// 19:00, external 50 / 70 €/h), and logement 2 offering 60 min. No VAT period table: a sale outside a stay takes the
// plugin's setting, passed in.

const bookingsModel = require('../bookingsModel');
const { farDay } = require('../../../tests/farYearFixture');
const { testDb, insertRow, property } = require('../../../tests/testDb');

const DAY = farDay();
const databases = new WeakMap();

function seed({ resource = {}, vatRate = 20, now } = {}) {
  const db = testDb({ plugins: ['hourly-resources'] });
  const r = {
    name: 'Bain fictif', quantity: 1, price: 25, priceType: 'per_hour', turnoverMinutes: 0,
    minimumUsageMinutes: 60, slotDuration: 30, isComplex: 1, openTime: '10:00', closeTime: '22:00',
    showsPlanningCard: 1, hourlyEveningStart: '19:00', hourlyEveningRate: 35,
    hourlyExternalDayRate: 50, hourlyExternalEveningRate: 70, ...resource,
  };
  const resourceId = insertRow(db, 'resources', r);
  property(db, { id: 2, name: 'Cabane fictive' });
  insertRow(db, 'property_resource_prices', { propertyId: 2, resourceId, price: 25, freeMinutes: 60 });
  const model = bookingsModel.create(db, { standaloneVatRate: () => vatRate, ...(now ? { now } : {}) });
  databases.set(model, db);
  return { db, model, resourceId };
}

// The client record every outside booking has (specs/resources/outside-booking-client-record.md rule 1): one per database and e-mail.
function clientOf(db, { firstName = 'Claire', lastName = 'Martin', email = 'claire.martin@example.test', ...rest } = {}) {
  const known = db.prepare('SELECT id FROM clients WHERE email = ? AND lastName = ?').get(email, lastName);
  if (known) return known.id;
  const columns = ['firstName', 'lastName', 'email', ...Object.keys(rest)];
  return Number(db.prepare(`INSERT INTO clients (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(firstName, lastName, email, ...Object.values(rest)).lastInsertRowid);
}

// A walk-in guest 18:00-20:00 (one day hour 50 €, one evening hour 70 € from 19:00: 120 €), offered minutes as given.
function book(model, resourceId, extra = {}) {
  const clientId = extra.clientId || clientOf(databases.get(model));
  const out = model.createBooking({ resourceId, date: DAY, startTime: '18:00', endTime: '20:00', clientId, ...extra });
  if (!out.ok) throw new Error(`book: ${out.error}`);
  return Number(out.id);
}

const card = (amountCents) => [{ method: 'card', amountCents, internal: false }];

module.exports = { seed, book, card, clientOf, DAY };
