// specs/guest-app/guest-app-demo-mode.md rule 33 (amended 2026-12-09, studio-r2-2, decided by Adrien) — the app address is typed in one place only: Paramètres › Intégrations › « Application clients ».
// The Studio shows it read-only with a link there, and every refusal that cannot build a link or a QR for lack of it names « Paramètres › Intégrations ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const { MISSING, TO_FILL } = require('../appAddress');
const { startStudio } = require('./studioFixtures');

test('rule 33: the shared wording names Paramètres › Intégrations, never the Studio', () => {
  assert.equal(MISSING, 'Il manque l’adresse de l’application (Paramètres › Intégrations).');
  assert.equal(TO_FILL, 'Adresse de l’app clients à renseigner dans Paramètres › Intégrations.');
  assert.doesNotMatch(`${MISSING} ${TO_FILL}`, /Studio/);
});

test('rule 33: the Application screen shows the address read-only, with a link to Paramètres › Intégrations, and refuses to save it', async () => {
  const studio = await startStudio();
  try {
    studio.settings.set('guestHost', 'sejour.example.test');
    const body = (await studio.screen('establishment', 'main', 'application')).body;
    const host = studio.fieldOf(body, 'guestHost');
    assert.deepEqual([host.type, host.readOnly, host.value, host.link], ['readOnly', true, 'sejour.example.test', { label: 'Modifier dans Paramètres › Intégrations', to: '/settings/integrations?tab=guest-app' }]);
    const refused = await studio.put('establishment', 'main', 'application', { guestHost: 'autre.example.test' });
    assert.deepEqual([refused.status, refused.body.errors.guestHost], [422, 'Champ inconnu.']);
    assert.equal(studio.settings.get('guestHost'), 'sejour.example.test');
    const saved = await studio.put('establishment', 'main', 'application', { appName: 'Mon domaine' });
    assert.equal(saved.status, 200);
    assert.equal(studio.settings.get('guestHost'), 'sejour.example.test');
  } finally { await studio.close(); }
});

test('rule 33: with no address the read-only field shows the dash the contacts use', async () => {
  const studio = await startStudio();
  try {
    const host = studio.fieldOf((await studio.screen('establishment', 'main', 'application')).body, 'guestHost');
    assert.equal(host.value, '—');
  } finally { await studio.close(); }
});

test('rule 33 demoLink: on the Application screen itself the field says where to enter it, and « Régénérer » refuses with it', async () => {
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

test('rule 33: with no address the QR posters carry no warning badge (the « Lien de démo » field names it once) and the print button has no URL', async () => {
  const studio = await startStudio();
  try {
    const posters = studio.fieldOf((await studio.screen('establishment', 'main', 'application')).body, 'posters');
    assert.equal('hostMissing' in posters.props, false);
    assert.ok(posters.value.every((p) => p.posterUrl === null));
  } finally { await studio.close(); }
});
