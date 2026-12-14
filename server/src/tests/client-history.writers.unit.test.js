// specs/resources/outside-booking-client-record.md rules 17, 17a — every writer of the `clients` table leaves its line in `client_history`, with the origin it really comes from: the iCal import, « enregistrer
// comme client », the e-mail typed at the send, the website's request, a client made with a stay or a devis, a platform intake through the SDK, the startup pass over iCal placeholders.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const clientsModel = require('../domains/clients/models/clientsModel');
const sales = require('../domains/payments/models/standaloneSalesModel');
const { saveWithDraftClient } = require('../domains/clients/utils/draftClient');
const { sourceOfRequest } = require('../domains/clients/utils/clientAudit');
const { splitSharedIcalPlaceholderClients } = require('../domains/calendar/models/icalPlaceholderClientsMigration');
const coreServices = require('../plugins/sdk/coreServices');

const entries = (id) => db.prepare('SELECT eventType, source FROM client_history WHERE clientId = ? ORDER BY id').all(id);

test('rule 17a — the iCal import writes its placeholder client with the origin « Calendrier iCal »', () => {
  const model = require('../domains/calendar/models/propertyIcalModel').buildModel(db);
  const id = model.getOrCreateIcalClient({ isFallback: true }, 'Booking.com');
  assert.deepEqual(entries(id).map((e) => [e.eventType, e.source]), [['create', 'Calendrier iCal']]);
  const named = model.getOrCreateIcalClient({ firstName: 'Zoé', lastName: 'Ical' }, 'Airbnb');
  assert.deepEqual(entries(named).map((e) => e.source), ['Calendrier iCal']);
});

test('rule 17a — « enregistrer comme client » (a sale) is traced with its origin', () => {
  const id = sales.createClient({ firstName: 'Paul', lastName: 'Registre', email: 'paul.registre@example.test' });
  assert.deepEqual(entries(id).map((e) => [e.eventType, e.source]), [['create', 'Enregistré depuis une vente']]);
});

test('rule 17a — the address typed when an e-mail is sent is traced, and never overwrites an existing one', () => {
  const id = clientsModel.insert({ firstName: 'Sans', lastName: 'Courrier' }).id;
  const source = { type: 'label', label: 'Adresse saisie à l’envoi d’un e-mail' };
  clientsModel.setEmailIfEmpty(id, 'Sans.Courrier@example.test', { source });
  assert.equal(db.prepare('SELECT email FROM clients WHERE id = ?').get(id).email, 'Sans.Courrier@example.test');
  assert.equal(entries(id).at(-1).source, source.label);
  const count = entries(id).length;
  clientsModel.setEmailIfEmpty(id, 'autre@example.test', { source });
  assert.equal(db.prepare('SELECT email FROM clients WHERE id = ?').get(id).email, 'Sans.Courrier@example.test');
  assert.equal(entries(id).length, count);
});

test('rule 17a — a client made with a stay or a devis (draft client) is traced to the user who saved it', () => {
  const req = { user: { firstName: 'Léa', lastName: 'Gestion' } };
  const out = saveWithDraftClient({
    db, clientsModel, body: { newClient: { firstName: 'Nina', lastName: 'Brouillon', email: 'nina.brouillon@example.test' } }, source: sourceOfRequest(req), run: (body) => ({ status: 200, body: { clientId: body.clientId } }),
  });
  assert.equal(out.status, 200);
  assert.deepEqual(entries(out.body.clientId).map((e) => e.source), ['À la main · Léa Gestion']);
});

test('rule 17a — the SDK: a platform intake creates and updates a client with the platform\'s own origin, never « À la main »', () => {
  const made = coreServices.clients.findOrCreate({ firstName: 'Ida', lastName: 'Plateforme', email: 'ida.plateforme@example.test' }, { source: { type: 'label', label: 'Rempli depuis l’extranet Booking (réservation 1)' } });
  assert.equal(entries(made.id)[0].source, 'Rempli depuis l’extranet Booking (réservation 1)');
  coreServices.clients.update(made.id, { phone: '0612345678' });
  assert.deepEqual(entries(made.id).map((e) => [e.eventType, e.source]), [['create', 'Rempli depuis l’extranet Booking (réservation 1)'], ['update', 'Saisie depuis une plateforme']]);
  coreServices.clients.update(made.id, { city: 'Privas' }, { source: { type: 'label', label: 'Extranet Booking' } });
  assert.equal(entries(made.id).at(-1).source, 'Extranet Booking');
});

test('rule 17a — the startup pass over shared iCal placeholders traces the rename and the copies', () => {
  const property = Number(db.prepare("INSERT INTO properties (name) VALUES ('Gîte')").run().lastInsertRowid);
  const shared = Number(db.prepare("INSERT INTO clients (lastName, firstName, notes) VALUES ('Not available', 'Closed', '')").run().lastInsertRowid);
  const stay = (platform) => db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, platform, sourceType, kind) VALUES (?, ?, '2027-05-01', '2027-05-03', 2, ?, 'ical', 'reservation')`) // date-literal-ok: a stored stay nothing compares with today
    .run(property, shared, platform);
  stay('Booking.com');
  stay('Booking.com');
  const out = splitSharedIcalPlaceholderClients(db);
  assert.ok(out.renamedClients + out.movedReservations > 0, JSON.stringify(out));
  const traced = db.prepare("SELECT COUNT(*) AS n FROM client_history WHERE source = 'Calendrier iCal'").get().n;
  assert.ok(traced >= 1, `${traced} entries`);
});
