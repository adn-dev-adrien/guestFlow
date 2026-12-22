// specs/platforms/airbnb-mail-intake.md rule 38 — the fiche banner and the dashboard line carry the server's wording of
// why the sender was not recognised; a verified mail carries none.
const test = require('node:test');
const assert = require('node:assert/strict');

const { PLACEHOLDER, mail, setup } = require('./serviceFixtures');

const MISMATCH = { authenticated: false, authReason: 'dkim-domain-mismatch', from: 'automated@airbnb.com', authSigners: ['mail.other.test'], authExpected: ['airbnb.com'] };

test('rule 38: an unrecognised sender reaches the banner with the reservation to check, and the dashboard with its line', async () => {
  const { service } = setup([mail(MISMATCH)]);
  await service.runPass();
  const { senderIssue } = service.blockFor(PLACEHOLDER.id);
  assert.equal(senderIssue.title, 'Expéditeur non reconnu : signé par mail.other.test');
  assert.match(senderIssue.text, /^Le mail dit venir de automated@airbnb\.com, mais il est signé par mail\.other\.test et non par airbnb\.com\. Rien n’est rempli : vérifier la réservation \S+ sur Airbnb, puis appliquer\.$/);
  assert.deepEqual(service.attention().map((i) => i.text), ['signé par mail.other.test au lieu de airbnb.com']);
});

test('rule 38: a verified mail carries no sender issue', async () => {
  const { service } = setup([mail({ authenticated: true })]);
  await service.runPass();
  assert.equal(service.blockFor(PLACEHOLDER.id).senderIssue, null);
});
