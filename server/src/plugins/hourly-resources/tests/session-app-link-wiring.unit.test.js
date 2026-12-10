// specs/guest-app/guest-app-link-email.md rule 4 — « Envoyer par e-mail » of a bath reads the live booking through the plugin as the host wires it: the offer the
// session service is given carries `sessionOf` (the session access's), so the send reaches its own refusals instead of failing on a missing function.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const bath = fx.newResource();
const clientId = fx.newClient();
const DATE = '2026-11-20'; // date-literal-ok: the suite runs on its own clock, never the real today

test('rule 4: the wired send reads the live booking, then refuses a session with no app link', async () => {
  const bookingId = fx.insert('resource_bookings', {
    resourceId: bath, reservationId: null, clientId, date: DATE, startTime: '18:00', endTime: '20:00',
  });
  await assert.rejects(
    () => fx.offer.sendAppLink({ bookingId, to: 'camille.passant@example.test' }),
    (err) => !(err instanceof TypeError) && /lien d’application/.test(err.message),
  );
});

test('rule 4: an unknown booking is refused by its owner', async () => {
  await assert.rejects(
    () => fx.offer.sendAppLink({ bookingId: 999999, to: 'camille.passant@example.test' }),
    (err) => !(err instanceof TypeError) && /n’existe plus/.test(err.message),
  );
});
