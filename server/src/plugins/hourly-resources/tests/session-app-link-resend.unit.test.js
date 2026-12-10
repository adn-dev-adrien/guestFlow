// specs/guest-app/guest-app-link-email.md rule 7 — « Renvoyer » of the e-mail history reaches the session service through the handlers the plugin really registers with `ctx.mail.onResend`:
// the link mail (`guest-app-link:<id>`) and the old confirmation rows of a team-made booking (`session-booking:booking-<id>`), which go out again as the link mail.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const registry = require('../../sdk/registry');
const fx = require('./outsideBookingFixture');

const handler = (kind) => registry.ensure('hourly-resources').resendHandlers.get(kind);
const TO = 'camille.passant@example.test';

test('rule 7: the plugin declares « Renvoyer » for the link mail and for the confirmation kind', () => {
  assert.equal(typeof handler('guest-app-link'), 'function');
  assert.equal(typeof handler('session-booking'), 'function');
});

test('rule 7: an old `session-booking:booking-<id>` row is routed to the link mail — a session that is gone is refused in the owner’s words, never « La commande n’existe plus »', async () => {
  await assert.rejects(
    handler('session-booking')({ mailKey: 'session-booking:booking-999999', to: TO }),
    (err) => err.refused === true && err.message === 'La séance n’existe plus.',
  );
});

test('rule 7: a live booking reaches the link mail itself (here refused for lack of an app link, which only the link mail says)', async () => {
  const bookingId = fx.insert('resource_bookings', {
    resourceId: fx.newResource(), reservationId: null, clientId: fx.newClient(), date: '2026-11-20', startTime: '18:00', endTime: '20:00', // date-literal-ok: the suite runs on its own clock
  });
  await assert.rejects(
    handler('session-booking')({ mailKey: `session-booking:booking-${bookingId}`, to: TO }),
    (err) => err.refused === true && /lien d’application/.test(err.message),
  );
});
