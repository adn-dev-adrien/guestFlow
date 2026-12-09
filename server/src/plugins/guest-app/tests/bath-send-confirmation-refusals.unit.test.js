// specs/guest-app/guest-app-bath-session-access.md rules 4 and 24 (loop Dec r2 emails-3, emails-4) — « Envoyer la confirmation » answers 409 with the owner's own words for a refusal
// (never a 500), and the generic « Le modèle de l’e-mail est désactivé. » when the template that is off may be the voucher's rather than the session's.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBathAdminController } = require('../controllers/bathAdminController');

const booking = { resourceId: 7, clientEmail: 'lea@example.test' };
const controller = (sendConfirmation) => buildBathAdminController({
  bathSpaces: () => ({ findEnabled: () => ({ resourceId: 7 }) }),
  sessionLinks: () => ({}),
  access: () => ({ sessionOf: () => booking }),
  guestHost: () => 'https://app.example.test',
  mediaPath: () => null,
  mediaExists: () => true,
  sendConfirmation,
  now: () => new Date(), // the route never reads it for a send
});
const send = async (sendConfirmation) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let failure = null;
  await controller(sendConfirmation).send({ params: { id: '3' } }, res, (error) => { failure = error; });
  return { res, failure };
};

test('rule 4 — a template switched off answers 409 TEMPLATE_DISABLED in generic words, naming no template', async () => {
  const { res } = await send(async () => ({ sent: false, skipped: 'disabled' }));
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { error: 'Le modèle de l’e-mail est désactivé.', code: 'TEMPLATE_DISABLED' });
});

test('rule 24 — a refusal of the booking\'s owner answers 409 with its message, not a 500', async () => {
  const refused = Object.assign(new Error('Le bon n’existe plus.'), { refused: true });
  const { res, failure } = await send(async () => { throw refused; });
  assert.equal(failure, null);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'Le bon n’existe plus.');
});

test('rule 24 — an error that is not a refusal still goes to the error handler', async () => {
  const { res, failure } = await send(async () => { throw new Error('boom'); });
  assert.equal(failure.message, 'boom');
  assert.equal(res.body, null);
});

test('rule 4 — a sent confirmation answers the address it left for', async () => {
  const { res } = await send(async () => ({ sent: true }));
  assert.deepEqual(res.body, { sent: true, email: 'lea@example.test' });
});
