// specs/platforms/gites-de-france-mail-intake.md rule 38 — nights cancelled then booked again before the fiche exists.
const test = require('node:test');
const assert = require('node:assert/strict');

const { setup } = require('./serviceFixtures');
const { BOOKING_MAIL } = require('./fixtures');

const booking = (dossier, receivedAt, extra = {}) => ({
  messageId: `<${dossier}@gdf07>`, receivedAt, text: BOOKING_MAIL.replaceAll('10001', dossier), ...extra,
});
// date-literal-ok: reception times compared with each other only, never with the real day
const OLDER = booking('11701', '2026-10-14T08:00:00.000Z');
const newer = (extra) => booking('11702', '2026-10-14T12:00:00.000Z', extra); // date-literal-ok: same
const filledWith = (calls) => calls.updates.map((u) => u.patch.reservationNumber);

test('rule 38: the cancelled dossier\'s mail never fills the next guest\'s fiche', async () => {
  const { service, calls } = setup({ mails: [newer(), OLDER] });
  await service.runPass();
  assert.deepEqual(filledWith(calls), ['11702']);
});

test('rule 38: an unverified newer mail sets nothing aside', async () => {
  const { service, calls } = setup({ mails: [newer({ authenticated: false }), OLDER] });
  await service.runPass();
  assert.deepEqual(filledWith(calls), ['11701']);
});
