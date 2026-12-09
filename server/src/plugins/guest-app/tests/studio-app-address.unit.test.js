// specs/guest-app/guest-app-demo-mode.md rule 33 (December loop, studio-2) — a missing app address is named where it is entered: Studio › Application. The setting is internal, so
// « Paramètres › Intégrations » never shows it. One shared wording; the Studio's own Application screen says it short.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const { MISSING, TO_FILL } = require('../appAddress');
const { startStudio } = require('./studioFixtures');

test('rule 33: the shared wording names Studio › Application, never Paramètres › Intégrations', () => {
  assert.equal(MISSING, 'Il manque l’adresse de l’app clients (Studio › Application).');
  assert.equal(TO_FILL, 'Adresse de l’app clients à renseigner.');
  assert.doesNotMatch(`${MISSING} ${TO_FILL}`, /Intégrations/);
});

test('rule 33 demoLink: on the Application screen itself the field says the short text, and « Régénérer » refuses with it', async () => {
  const studio = await startStudio();
  try {
    const link = studio.fieldOf((await studio.screen('establishment', 'main', 'application')).body, 'demoLink');
    assert.deepEqual([link.type, link.value, link.props.unavailable], ['demoLink', null, TO_FILL]);
    const refused = await studio.op('establishment', 'main', 'demoLink', 'regenerate');
    assert.deepEqual([refused.status, refused.body.code, refused.body.message], [409, 'NO_HOST', TO_FILL]);
  } finally { await studio.close(); }
});

test('rule 33: the admin endpoints that build a link or a QR elsewhere answer with the full sentence', async () => {
  const studio = await startStudio();
  try {
    const demo = await studio.call('GET', '/api/guest-app/studio/demo-link');
    assert.deepEqual([demo.status, demo.body.error], [409, MISSING]);
  } finally { await studio.close(); }
});
