// Shared by the sender tests (rules 22, 38): an in-memory intakes table, the service on one untouched placeholder.
const Database = require('better-sqlite3');

const { buildModel, TABLE_SQL } = require('../intakesModel');
const { createIntakeService } = require('../intakeService');
const { withStoredUpdateBody } = require('../../sdk/testing');
const { SUBJECT, SENT_AT, bookingMail } = require('./fixtures');

const PLACEHOLDER = { id: 22326, propertyId: 1, platform: 'Airbnb', kind: 'reservation', sourceType: 'ical', icalSyncLocked: 0, platformGrossAmount: null, cancelledAt: null };
const mail = (extra = {}) => ({ messageId: '<m1@airbnb>', receivedAt: SENT_AT, sentAt: SENT_AT, subject: SUBJECT, text: bookingMail(), ...extra });

function setup(mails, extraDeps = {}) {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL);
  const intakes = buildModel(db);
  const calls = { updates: [] };
  const service = createIntakeService(withStoredUpdateBody({
    intakes,
    settings: {
      mailbox: () => ({ host: 'imap.test', port: 993, user: 'contact@test', password: 'x' }),
      sender: () => 'automated@airbnb.com',
      authentication: () => ({ allowedDomains: 'airbnb.com', trustedAuthservId: 'mx.test' }),
      listings: () => [[1, '1234567890123456789']],
      autoApply: () => true,
    },
    readMails: async (cfg, h) => { calls.readWith = cfg; for (const m of mails) if (!h.seen(m.messageId)) await h.onMail(m); },
    findReservations: () => [PLACEHOLDER],
    propertyOptions: () => [],
    getReservation: () => ({ ...PLACEHOLDER, notes: '', options: [] }),
    core: {
      updateReservation: (id, patch, opts) => { calls.updates.push({ id, patch, opts }); return { status: 200, body: { ok: true } }; },
      suggestBeds: () => ({ singleBeds: 5, doubleBeds: 4 }),
      platformCommission: ({ gross, payout, touristTax }) => Math.round((gross + touristTax - payout) * 100) / 100,
      touristTaxMode: () => 'platform_reversed',
    },
    now: () => new Date('2026-10-25T09:00:00.000Z'), // date-literal-ok: the service's pinned clock, moved as is from sender-verification
    ...extraDeps,
  }));
  return { service, intakes, calls };
}

module.exports = { PLACEHOLDER, mail, setup };
