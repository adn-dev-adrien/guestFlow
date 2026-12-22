// specs/platforms/gites-de-france-mail-intake.md rule 37 — the fiche banner and the dashboard line carry the server's
// wording of why the sender was not recognised; a verified mail carries none.
const test = require('node:test');
const assert = require('node:assert/strict');

const { setup, PLACEHOLDER } = require('./serviceFixtures');
const { BOOKING_MAIL, withTotals } = require('./fixtures');

const ONE_RENT = withTotals(BOOKING_MAIL, { net: '455.00', options: '80.00', total: '535.00' });
const mail = (extra = {}) => ({ messageId: '<m1@gdf07>', receivedAt: '2026-10-14T16:32:00.000Z', text: ONE_RENT, ...extra }); // date-literal-ok: a stored receipt stamp, never compared with today

test('rule 37: an unsigned mail reaches the banner with the dossier to check, and the dashboard with its line', async () => {
  const { service } = setup({ mails: [mail({ authenticated: false, authReason: 'no-dkim-result', from: 'resa@gdf07.com', authSigners: [], authExpected: ['gdf07.com'] })] });
  await service.runPass();
  const { senderIssue } = service.blockFor(PLACEHOLDER.id);
  assert.equal(senderIssue.title, 'Expéditeur non prouvé : mail sans signature');
  assert.match(senderIssue.text, /Rien n’est rempli : vérifier le dossier \S+ sur Gîtes de France, puis appliquer\.$/);
  assert.deepEqual(service.attention().map((i) => i.senderLine), ['sans signature (adresse resa@gdf07.com non prouvée)']);
});

test('rule 37: a verified mail carries no sender issue', async () => {
  const { service } = setup({ mails: [mail({ authenticated: true })] });
  await service.runPass();
  assert.equal(service.blockFor(PLACEHOLDER.id).senderIssue, null);
});
