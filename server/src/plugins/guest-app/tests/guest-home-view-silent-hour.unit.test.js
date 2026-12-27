// specs/guest-app/guest-app-home-automation.md rule 30 (loop December 3, guest-stay-2) — a silent house says its hour once:
// no value carries an `at`, the hour of the page is typed with non-breaking spaces.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildHomeView } = require('../homeView');
const { validateHomeBlocks } = require('../homeBlocksValidation');
const { CATALOG, GRANJA_BLOCKS, readingsAt } = require('./homeFixtures');

// date-literal-ok: an injected clock — the model reads no « today »
const NOW = new Date('2026-11-15T20:30:00Z');
const blocks = () => validateHomeBlocks(GRANJA_BLOCKS, CATALOG, (() => { let n = 0; return () => `item${String(n += 1).padStart(2, '0')}`; })()).blocks;
const silentView = (lang) => buildHomeView({
  blocks: blocks(), catalog: CATALOG, readings: readingsAt(NOW), series: [], lastPollAt: new Date(NOW.getTime() - 40 * 60 * 1000).toISOString(), now: NOW, lang,
});

test('rule 30 — silent house: one hour, on no value, no room, no block', () => {
  const v = silentView('fr');
  assert.equal(v.updated, 'à 20 h 50');
  const withAt = [];
  v.blocks.forEach((b) => {
    if ('at' in b) withAt.push(b.kind);
    (b.items || []).forEach((i) => { if ('at' in i) withAt.push(`${b.kind}:${i.label}`); });
  });
  assert.deepEqual(withAt, []);
  assert.ok(v.blocks.some((b) => b.state === 'stale' || (b.items || []).some((i) => i.state === 'stale')), 'values are still muted');
});

test('rule 30 — the English hour has no space to break', () => {
  assert.equal(silentView('en').updated, 'at 20:50');
});
