// specs/clients/clients.md rule 20 — a refused e-mail address reads « Adresse e-mail invalide. » (hyphenated, like the rest of the app).
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateClientPayload } = require('../domains/clients/utils/clientValidation');

test('rule 20 — an invalid address is refused with the hyphenated wording', () => {
  assert.equal(validateClientPayload({ firstName: 'Ana', lastName: 'Diaz', email: 'pas-un-mail', phone: '' }), 'Adresse e-mail invalide.');
});
