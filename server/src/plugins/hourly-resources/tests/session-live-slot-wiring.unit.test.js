// specs/emails/outside-stay-email-log.md rule 9 — the session confirmation reads the live booking (`live`, « Envoyer la confirmation ») through the plugin as the host
// wires it: the offer the session service is given carries `sessionOf` (the session access's), so a send reaches its own refusals instead of a TypeError.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

test('rule 9: the wired confirmation send reads the live booking (an unknown one is refused by its owner)', async () => {
  await assert.rejects(
    () => fx.offer.sendConfirmation({ bookingId: 999999, to: 'camille.passant@example.test' }),
    (err) => !(err instanceof TypeError) && /n’existe plus/.test(err.message),
  );
});
