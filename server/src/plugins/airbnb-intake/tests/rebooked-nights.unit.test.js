// specs/platforms/airbnb-mail-intake.md rule 39 — nights cancelled then booked again before the fiche exists.
const test = require('node:test');
const assert = require('node:assert/strict');

const { setup, mail } = require('./serviceFixtures');
const { bookingMail } = require('./fixtures');

const booking = (code, receivedAt, extra = {}) => mail({
  messageId: `<${code}@airbnb>`, receivedAt, text: bookingMail().replaceAll('HMTEST1234', code), authenticated: true, ...extra,
});
// date-literal-ok: reception times compared with each other only, never with the real day
const OLDER = booking('HMOLDER123', '2026-10-24T08:00:00.000Z');
const newer = (extra) => booking('HMNEWER456', '2026-10-24T12:00:00.000Z', extra); // date-literal-ok: same
const filledWith = (calls) => calls.updates.map((u) => u.patch.reservationNumber);

test('rule 39: the cancelled booking\'s mail never fills the next guest\'s fiche', async () => {
  const { service, calls } = setup([newer(), OLDER]);
  await service.runPass();
  assert.deepEqual(filledWith(calls), ['HMNEWER456']);
});

test('rule 39: an unverified newer mail sets nothing aside', async () => {
  const forged = setup([newer({ authenticated: false }), OLDER]);
  await forged.service.runPass();
  assert.deepEqual(filledWith(forged.calls), ['HMOLDER123']);
});
