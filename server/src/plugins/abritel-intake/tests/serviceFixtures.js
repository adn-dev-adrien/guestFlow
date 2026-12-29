// The intake service wired to an in-memory intakes table and recording doubles of the core, shared by the service
// suites. The stay of BOOKING_MAIL is 3 → 5/01/2027; « today » is pinned before it.
const Database = require('better-sqlite3');

const { buildModel, TABLE_SQL } = require('../intakesModel');
const { createIntakeService } = require('../intakeService');
const { withStoredUpdateBody } = require('../../sdk/testing');
// The `platform` tax mode: the platform keeps the tax, the commission is gross − payout.
const statementCommission = ({ gross, payout }) => Math.round((gross - payout) * 100) / 100;
const { BOOKING_MAIL, REPLY_TO } = require('./fixtures');

const PLACEHOLDER = {
  id: 99372, propertyId: 1, platform: 'Abritel', kind: 'reservation', sourceType: 'ical', icalSyncLocked: 0, platformGrossAmount: null,
};
const CATALOGUE = [{ id: 7, title: 'Ménage', autoOptionType: 'cleaning', price: 80, autoEnabled: 0 }];

function setup({
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  reservations = [PLACEHOLDER], mail = {}, mails = null, autoApply = true, today = '2026-12-29', contact = {}, updateStatus = 200,
  listingNumbers = { 1: '2577203' },
} = {}) {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL);
  const intakes = buildModel(db);
  const calls = { updates: [] };
  // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
  const inbox = mails || [{ messageId: '<m1@homeaway>', receivedAt: '2026-12-29T09:00:00.000Z', text: BOOKING_MAIL, replyTo: REPLY_TO, authenticated: true, ...mail }];
  const service = createIntakeService(withStoredUpdateBody({
    intakes,
    settings: {
      mailbox: () => ({ host: 'imap.test', port: 993, user: 'contact@test', password: 'x' }),
      sender: () => 'sender@messages.homeaway.com',
      listingNumbers: () => listingNumbers,
      autoApply: () => autoApply,
    },
    readMails: async (cfg, h) => { for (const m of inbox) if (!h.seen(m.messageId)) await h.onMail(m); },
    findReservations: ({ propertyIds, startDate, endDate }) => reservations
      // date-literal-ok: an input of a pure function or of the injected clock, never compared with the real day
      .filter((r) => propertyIds.includes(r.propertyId) && startDate === '2027-01-03' && endDate === '2027-01-05'),
    propertyOptions: () => CATALOGUE,
    getReservation: (id) => ({ ...reservations.find((r) => r.id === id), ...contact }),
    today: () => today,
    core: {
      platformCommission: statementCommission,
      updateReservation: (id, patch, opts) => {
        calls.updates.push({ id, patch, opts });
        return { status: updateStatus, body: updateStatus === 200 ? { ok: true } : { error: 'Refusé' } };
      },
      suggestBeds: () => ({ singleBeds: 2, doubleBeds: 4 }),
      composesStay: () => false,
    },
  }));
  const row = () => db.prepare('SELECT * FROM abritel_intakes ORDER BY id LIMIT 1').get();
  return { service, intakes, calls, db, row };
}

module.exports = { PLACEHOLDER, CATALOGUE, setup };
