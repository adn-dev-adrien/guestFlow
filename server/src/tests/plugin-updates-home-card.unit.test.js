/**
 * specs/plugins/plugin-updates-signalled.md rules 4, 5 — the home subject `plugin-updates`.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { CORE_SUMMARIES, buildAttention } = require('../domains/dashboard/utils/dashboardAttention');
const { coreAttentionSources } = require('../domains/dashboard/routes/dashboard');
const { buildPluginUpdatesAttention } = require('../domains/settings/controllers/systemController').__test;

const items = [{ id: 'airbnb-intake', name: 'Saisie Airbnb', to: '1.8.1' }, { id: 'linen', name: 'Linge et blanchisserie', to: '1.6.1' }];
const summary = (postponed, list = items) => CORE_SUMMARIES['plugin-updates']({ items: list, postponed });

test('rule 4: the card counts and names the updates, and carries the versions of « Plus tard » to the home', () => {
  const { items: [subject] } = buildAttention([{ key: 'plugin-updates', rank: 41, summary: summary({}) }]);
  assert.equal(subject.title, '2 mises à jour de plugins');
  assert.equal(subject.detail, 'Saisie Airbnb 1.8.1 · Linge et blanchisserie 1.6.1');
  assert.equal(subject.severity, 'info');
  assert.deepEqual(subject.versions, { 'airbnb-intake': '1.8.1', linen: '1.6.1' });
  assert.equal(summary({}, items.slice(0, 1)).title, '1 mise à jour de plugin');
  assert.equal(summary({}, []), null);
});

test('rule 5: hidden for exactly the versions put off, back as soon as one plugin offers another', () => {
  const postponed = { 'airbnb-intake': '1.8.1', linen: '1.6.1' };
  assert.equal(summary(postponed), null);
  assert.equal(summary(postponed, [items[0], { ...items[1], to: '1.6.2' }]).count, 2);
  assert.equal(summary({ 'airbnb-intake': '1.8.1' }).count, 2);
});

test('rule 1: the source offers nothing while a GuestFlow update runs or on a managed space', () => {
  const views = () => [{ id: 'linen', name: 'Linge', version: '1.0.0', update: { version: '1.1.0', installable: true } }];
  const read = (locked, managed) => buildPluginUpdatesAttention({
    views, env: {}, managed: () => managed, model: { isLocked: () => locked, readState: () => ({ postponedPlugins: {} }) },
  }).items.length;
  assert.equal(read(false, false), 1);
  assert.equal(read(true, false), 0);
  assert.equal(read(false, true), 0);
});

test('rule 4: the subject is read for the administrator only, next to the GuestFlow update', () => {
  const sources = coreAttentionSources();
  const source = sources.find((s) => s.key === 'plugin-updates');
  assert.equal(source.rank, sources.find((s) => s.key === 'update-available').rank + 1);
  assert.equal(source.skip({ user: { roles: ['reception'] } }), true);
  assert.equal(source.skip({ user: { roles: ['admin'] } }), false);
});
