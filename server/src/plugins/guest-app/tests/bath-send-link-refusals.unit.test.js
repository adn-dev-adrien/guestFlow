// specs/guest-app/guest-app-bath-session-access.md rules 4 and 24 (loop Dec r2 emails-3, emails-4) — « Envoyer par e-mail » (specs/guest-app/guest-app-link-email.md rule 4) answers 409 with the owner's own words for a refusal (never a 500).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBathAdminController } = require('../controllers/bathAdminController');

const booking = { resourceId: 7, clientEmail: 'lea@example.test' };
const controller = (sendAppLink) => buildBathAdminController({
  bathSpaces: () => ({ findEnabled: () => ({ resourceId: 7 }) }),
  sessionLinks: () => ({}),
  access: () => ({ sessionOf: () => booking }),
  guestHost: () => 'https://app.example.test',
  mediaPath: () => null,
  mediaExists: () => true,
  sendAppLink,
  now: () => new Date(), // the route never reads it for a send
});
const send = async (sendAppLink) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let failure = null;
  await controller(sendAppLink).send({ params: { id: '3' } }, res, (error) => { failure = error; });
  return { res, failure };
};

test('rule 4 — a template switched off answers 409 TEMPLATE_DISABLED naming the template', async () => {
  const { res } = await send(async () => ({ sent: false, skipped: 'disabled' }));
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { error: 'Le modèle « Lien de l’application » est désactivé.', code: 'TEMPLATE_DISABLED' });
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

test('rule 4 — a sent link answers the address it left for', async () => {
  const { res } = await send(async () => ({ sent: true }));
  assert.deepEqual(res.body, { email: 'lea@example.test' });
});
