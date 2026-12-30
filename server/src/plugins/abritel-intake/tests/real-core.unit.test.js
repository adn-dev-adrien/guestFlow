// specs/platforms/abritel-mail-intake.md rules 6, 8, 9 on the real core: real in-memory database, real reservations
// controller, real `ctx.core.reservations.update`, real intake service.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

process.env.DB_PATH = ':memory:';
const f = require('../../../tests/reservationSaveFixture');
const reservationsModel = require('../../../domains/reservations/models/reservationsModel');
const optionsModel = require('../../../domains/catalogue/models/optionsModel');
const core = require('../../sdk/coreServices');
const { buildModel, TABLE_SQL } = require('../intakesModel');
const { createIntakeService } = require('../intakeService');
const { bookingMail, REPLY_TO } = require('./fixtures');

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const day = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const ARRIVAL = f.inDays(60);
const DEPARTURE = f.inDays(62);
const DATES = `${day(ARRIVAL)} ${ARRIVAL.slice(0, 4)} - ${day(DEPARTURE)} ${DEPARTURE.slice(0, 4)}, 2 nuits`;

f.seed();
f.db.prepare('UPDATE properties SET maxGuests = 15, singleBeds = 8, doubleBeds = 4 WHERE id = 1').run();

function placeholder() {
  f.db.prepare('DELETE FROM reservations').run();
  const id = f.createStay({ startDate: ARRIVAL, endDate: DEPARTURE, platform: 'Abritel', adults: 1 });
  f.db.prepare("UPDATE reservations SET sourceType = 'ical', icalSyncLocked = 0, platformGrossAmount = NULL WHERE id = ?").run(id);
  return id;
}

async function runMail(mail = {}) {
  const idb = new Database(':memory:');
  idb.exec(TABLE_SQL);
  const received = new Date().toISOString();
  const service = createIntakeService({
    intakes: buildModel(idb),
    settings: { mailbox: () => ({ host: 'imap.test', user: 'u', password: 'p' }), sender: () => 'sender@messages.homeaway.com', listingNumbers: () => ({ 1: '2577203' }), autoApply: () => true },
    readMails: async (cfg, h) => h.onMail({ messageId: `<${Math.random()}@homeaway>`, receivedAt: received, text: bookingMail({ dates: DATES }), replyTo: REPLY_TO, authenticated: true, ...mail }),
    findReservations: ({ propertyIds, startDate, endDate }) => f.db.prepare(`SELECT * FROM reservations WHERE propertyId IN (${propertyIds.map(() => '?').join(',')}) AND startDate = ? AND endDate = ?`).all(...propertyIds, startDate, endDate),
    propertyOptions: (pid) => optionsModel.listForProperty(pid),
    getReservation: (rid) => reservationsModel.getByIdWithDetails(rid),
    core: {
      updateReservation: core.reservations.update,
      updateBody: core.reservations.updateBody,
      composesStay: core.reservations.composesStay,
      suggestBeds: core.reservations.suggestBeds,
      platformCommission: core.reservations.platformCommission,
    },
  });
  await service.runPass();
  return idb.prepare('SELECT status, error FROM abritel_intakes').get();
}

const fiche = (id) => f.db.prepare(`SELECT r.reservationNumber, r.adults, r.platformGrossAmount, r.platformCommissionAmount, r.platformPayoutAmount,
  c.lastName, c.email, c.phone FROM reservations r JOIN clients c ON c.id = r.clientId WHERE r.id = ?`).get(id);

// specs/platforms/abritel-mail-intake.md rule 11 — children are entered as « Enfants ».
test('children go in « Enfants », no teens nor babies from the mail', async () => {
  const id = placeholder();
  await runMail({ text: bookingMail({ dates: DATES, party: '4 adultes, 3 enfants' }) });
  assert.deepEqual(f.db.prepare('SELECT adults, children, teens, babies FROM reservations WHERE id = ?').get(id), { adults: 4, children: 3, teens: 0, babies: 0 });
});

test('an iCal placeholder is filled through the real save path, client and relay address included', async () => {
  const id = placeholder();
  const intake = await runMail();
  assert.equal(intake.status, 'applied', intake.error);
  assert.deepEqual(fiche(id), {
    reservationNumber: 'HA-ABC123', adults: 10, platformGrossAmount: 656, platformCommissionAmount: 78.72, platformPayoutAmount: 577.28,
    lastName: 'Martin', email: REPLY_TO, phone: '+33600000001',
  });
});

test('a mail whose sums are wrong writes nothing', async () => {
  const id = placeholder();
  const intake = await runMail({ text: bookingMail({ dates: DATES, payout: '500,00' }) });
  assert.equal(intake.status, 'error');
  assert.equal(fiche(id).platformGrossAmount, null);
});
