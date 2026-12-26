// specs/gift-vouchers/gift-voucher-campaigns.md rule 68 (rule 37) — the first draft of the activity terms names the establishment from the settings, for a new install only,
// and no bath name or capacity: a stored draft is never rewritten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { createTermsSeed } = require('../termsSeed');

test('rule 68 — the seed carries the establishment name of the settings, read when the draft is made', () => {
  let name = 'Les Chênes';
  const seed = createTermsSeed({ companyName: () => name });
  assert.match(seed.fr, /de séances proposées par Les Chênes,/);
  assert.match(seed.en, /of sessions offered by Les Chênes,/);
  name = 'Le Pré';
  assert.match(seed.fr, /proposées par Le Pré/);
});

test('rule 68 — without a name, or when the settings cannot be read, the draft says « l\'établissement »; it names no bath name, no capacity and no « Domaine »', () => {
  for (const companyName of [() => '', () => { throw new Error('no settings'); }]) {
    const { fr, en } = createTermsSeed({ companyName });
    assert.match(fr, /séances proposées par l'établissement/);
    assert.match(en, /sessions offered by the establishment/);
    assert.doesNotMatch(`${fr}${en}`, /Solio|Domaine|bain nordique|nordic bath|8 personnes|8 people/);
  }
});
