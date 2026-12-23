// specs/emails/stay-app-from-booking.md rule 5 (the immediate confirmation on an online payment is a direct stay's only) and
// rule 5bis (no confirmation for a stay entered after its arrival).
const test = require('node:test');
const assert = require('node:assert/strict');

const { MAIL, REASONS, planStayMails } = require('../domains/reservations/utils/guestEmailSequence');
const { buildConfirmationSender } = require('../domains/reservations/utils/reservationEmailSender');
const senderModel = require('../domains/reservations/models/reservationEmailSenderModel');

// date-literal-ok: planStayMails compares these dates only with each other, never with today
const ACTIVATION = '2026-01-01';
// date-literal-ok: dates of one stay, compared with each other only
const [LATE, START, END, EARLY] = ['2027-07-20', '2027-07-10', '2027-07-17', '2027-03-02'];
const confirmationOf = (reservation) => planStayMails({
  reservation: { id: 7, clientId: 1, endDate: END, ...reservation }, client: { id: 1, email: 'camille@example.fr' }, startDate: ACTIVATION,
}).find((e) => e.stableKey === MAIL.CONFIRMATION);

test('rule 5bis: a stay entered after its arrival is refused with its own reason, whatever its channel', () => {
  for (const platform of ['direct', 'Booking']) {
    const entry = confirmationOf({ platform, createdAt: LATE, startDate: START });
    assert.equal(entry.blocked, 'enteredAfterArrival', platform);
  }
  assert.equal(REASONS.enteredAfterArrival, 'Séjour saisi après l\'arrivée');
});

test('rule 5bis: a stay booked the day of its arrival or before is still confirmed', () => {
  assert.equal(confirmationOf({ platform: 'direct', createdAt: START, startDate: START }).blocked, null);
  assert.equal(confirmationOf({ platform: 'Booking', createdAt: EARLY, startDate: START }).blocked, null);
});

test('rule 5: an online payment on a platform stay sends no immediate confirmation; a direct stay goes on to the plan', async (t) => {
  const stays = {
    1: { id: 1, clientId: null, platform: 'Booking', createdAt: EARLY, startDate: START, endDate: END },
    2: { id: 2, clientId: null, platform: 'direct', createdAt: LATE, startDate: START, endDate: END },
  };
  t.mock.method(senderModel, 'findReservationsById', (database, id) => stays[id]);
  const send = buildConfirmationSender({ database: {}, settingsModel: { read: () => ({ guestSequenceStartDate: ACTIVATION }) } });
  assert.deepEqual(await send(1), { sent: false, reason: 'not-direct' });
  assert.deepEqual(await send(2), { sent: false, reason: 'enteredAfterArrival' }, 'a direct stay passes the channel guard and reaches the plan');
});
