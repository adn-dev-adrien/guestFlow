// specs/gift-vouchers/gift-voucher-campaigns.md rule 67 (rule 37) — the first draft of the activity terms names the establishment from the settings, for a new install only,
// and no bath: a stored draft is never rewritten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { createTermsSeed } = require('../termsSeed');

test('rule 67 — the seed carries the establishment name of the settings, read when the draft is made', () => {
  let name = 'Les Chênes';
  const seed = createTermsSeed({ companyName: () => name });
  assert.match(seed.fr, /séances à Les Chênes par des clients non hébergés/);
  assert.match(seed.en, /sessions at Les Chênes by guests who are not staying/);
  name = 'Le Pré';
  assert.match(seed.fr, /à Le Pré/);
});

test('rule 67 — without a name, or when the settings cannot be read, the draft says « l\'établissement »; it names no bath and no capacity', () => {
  for (const companyName of [() => '', () => { throw new Error('no settings'); }]) {
    const { fr, en } = createTermsSeed({ companyName });
    assert.match(fr, /séances à l'établissement/);
    assert.match(en, /sessions at the establishment/);
    assert.doesNotMatch(`${fr}${en}`, /Solio|bain nordique|nordic bath|8 personnes|8 people/);
  }
});
