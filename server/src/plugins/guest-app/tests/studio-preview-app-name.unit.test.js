// specs/settings/settings-fewer-fields.md rule 20 — one name of the app everywhere: the one typed, else the company's, else « Mon séjour ».
// The Studio preview shows the name the app shows (it used to keep a fixed default of its own).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const settings = require('../settings');
const { webManifest } = require('../webManifest');
const { shareTextOf } = require('../appLinkSend');
const { startStudio } = require('./studioFixtures');

test('rule 20 — the name typed wins, then the company name, then « Mon séjour »', () => {
  assert.equal(settings.appNameOf(' Les Cabanes ', 'Domaine Solio'), 'Les Cabanes');
  assert.equal(settings.appNameOf('', ' Domaine Solio '), 'Domaine Solio');
  assert.equal(settings.appNameOf(null, ''), 'Mon séjour');
  assert.equal(settings.appNameOf(undefined, undefined), 'Mon séjour');
});

test('rule 20 — with no company name the manifest and the share text carry « Mon séjour », not an empty name', () => {
  const name = settings.appNameOf('', '');
  assert.equal(webManifest({ appName: name }).name, 'Mon séjour');
  assert.match(shareTextOf('stay', name), /^Notre séjour au Mon séjour : /);
});

for (const [label, typed, company, shown] of [['the company name', '', 'Les Cabanes du Lac', 'Les Cabanes du Lac'], ['« Mon séjour »', '', '', 'Mon séjour'], ['the name typed', 'Chez Léa', 'Les Cabanes du Lac', 'Chez Léa']]) {
  test(`rule 20 — the Studio preview shows ${label} when the app does`, async () => {
    const studio = await startStudio({ api: { appName: settings.appNameOf(typed, company) }, bath: false });
    try {
      const { body } = await studio.preview('lodging', 1, 'infos', {});
      assert.deepEqual([body.model.appName, body.model.brand.title], [shown, shown]);
    } finally { await studio.close(); }
  });
}
