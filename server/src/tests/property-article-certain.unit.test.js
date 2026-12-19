// specs/settings/settings-fewer-fields.md rule 17 — the article labels answer says whether the server read the article in the name.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { articleLabels } = require('../domains/catalogue/controllers/propertiesController');

const answer = (name) => {
  let body;
  articleLabels({ query: { name } }, { json: (value) => { body = value; } });
  return body;
};

test('rule 17 — a name that starts with its article is certain', () => {
  for (const name of ['Le Fournil', 'La Bergerie', 'Les Pins', 'L’Estiva']) assert.equal(answer(name).certain, true, name);
  assert.deepEqual(answer('Le Fournil').labels, [{ value: 'au', label: 'au Fournil' }]);
});

test('rule 17 — any other name is asked its article', () => {
  for (const name of ['Sapinière', 'Estiva', 'Hôtel', '']) assert.equal(answer(name).certain, false, name);
});
