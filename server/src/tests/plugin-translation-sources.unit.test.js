// specs/gift-vouchers/gift-voucher-titles-translated.md rules 1-5 — a plugin declares its translatable labels (`ctx.translationSource`, SDK 2.58.0): the
// declaration and its prefix refusal, the catalogue keys, a deactivated plugin still collected, a throwing source never costing a translation, and the plugin
// rows coming after the core rows of the CSV with their French type.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { collectSources, collectPluginSources, collectAll, pluginKinds, isCoreKey } = require('../domains/emails/utils/translationCollector');
const translationsModel = require('../domains/emails/models/translationsModel');
const translationCsv = require('../domains/emails/utils/translationCsv');
const { forLang } = require('../domains/emails/utils/translationResolver');
const { freshDb, seedSources } = require('./translationCatalogueFixture');

const silent = { warn: () => {} };
const ctxOf = (id) => createContext(id, { dataDir: () => '' });
const rowsOf = (...keys) => keys.map(([k, text]) => ({ key: k, text }));

function declare(id, collect, kind = `${id}.thing.name`) {
  const ctx = ctxOf(id);
  ctx.translationSource({ kind, label: 'Chose · nom', collect });
  return ctx;
}

test.afterEach(() => { registry.all().filter((r) => r.id.startsWith('tp-')).forEach((r) => registry.discard(r.id)); });

test('specs/plugins/plugins-phase-1-sdk.md rule 67 / rule 1 — a source declares a kind of its own plugin, a French label and a synchronous collect; anything else is refused', () => {
  const ctx = ctxOf('tp-a');
  assert.throws(() => ctx.translationSource({ kind: 'other.thing', label: 'x', collect: () => [] }), /must start with "tp-a\."/);
  assert.throws(() => ctx.translationSource({ kind: 'tp-a.', label: 'x', collect: () => [] }), /must start with/);
  assert.throws(() => ctx.translationSource({ kind: 'tp-a.x', label: '', collect: () => [] }), /needs a label/);
  assert.throws(() => ctx.translationSource({ kind: 'tp-a.x', label: 'x' }), /needs a collect function/);
  ctx.translationSource({ kind: 'tp-a.x', label: 'X', collect: () => [] });
  assert.throws(() => ctx.translationSource({ kind: 'tp-a.x', label: 'X', collect: () => [] }), /already declared/);
  assert.deepEqual(pluginKinds().filter((k) => k.kind.startsWith('tp-')), [{ kind: 'tp-a.x', label: 'X' }]);
});

test('rule 2 — a plugin label is keyed by its provenance: a rename keeps the translation and flags it to re-check; a key outside the plugin prefix is refused', () => {
  const db = seedSources(freshDb());
  let title = 'Premier nom';
  declare('tp-b', () => rowsOf(['tp-b:thing:4:name', title]));
  const model = translationsModel.create(db);
  const run = () => { const { sources, keep } = collectAll(db); return model.collect(sources, { keep }); };
  run();
  model.applyImport(model.planImport([{ entryKey: 'tp-b:thing:4:name', values: { en: 'First name' } }]));
  title = 'Second nom';
  assert.equal(run().updated, 1);
  const entry = model.listEntries().find((e) => e.entryKey === 'tp-b:thing:4:name');
  assert.equal(entry.sourceText, 'Second nom');
  assert.equal(entry.values.en.text, 'First name');
  assert.notEqual(entry.values.en.sourceAtTime, entry.sourceText, 'the French moved since: to re-check');

  declare('tp-c', () => rowsOf(['tp-b:thing:9:name', 'Intrus']));
  const { sources } = collectPluginSources(registry, silent);
  assert.ok(!sources.some((s) => s.entryKey === 'tp-b:thing:9:name'), 'a key outside the prefix yields nothing');
  assert.equal(isCoreKey('tp-b:thing:4:name'), false);
  assert.equal(isCoreKey('option:4:title'), true);
});

test('rule 3 — every registered plugin is collected, live or not; a plugin that is no longer registered keeps its entries', () => {
  const db = seedSources(freshDb());
  const model = translationsModel.create(db);
  declare('tp-d', () => rowsOf(['tp-d:thing:1:name', 'Un']));
  assert.equal(registry.isLive('tp-d'), false, 'declared but not live');
  const run = () => { const { sources, keep } = collectAll(db); return model.collect(sources, { keep }); };
  run();
  assert.ok(model.listEntries().some((e) => e.entryKey === 'tp-d:thing:1:name'));
  registry.discard('tp-d');
  assert.equal(run().removed, 0, 'a missing or incompatible package is not a removed plugin');
  assert.ok(model.listEntries().some((e) => e.entryKey === 'tp-d:thing:1:name'));
});

test('rule 4 — a plugin whose registration failed keeps its entries and translations; once it answers in full, a label it no longer yields goes', () => {
  const db = seedSources(freshDb());
  const model = translationsModel.create(db);
  let rows = rowsOf(['tp-g:thing:1:name', 'Un'], ['tp-g:thing:2:name', 'Deux']);
  declare('tp-g', () => rows);
  const run = () => { const { sources, keep } = collectAll(db); return model.collect(sources, { keep }); };
  run();
  model.applyImport(model.planImport([{ entryKey: 'tp-g:thing:1:name', values: { en: 'One' } }]));
  registry.markFailed('tp-g', new Error('migration failed'));
  assert.equal(run().removed, 0);
  assert.equal(model.listEntries().find((e) => e.entryKey === 'tp-g:thing:1:name').values.en.text, 'One');
  registry.discard('tp-g');
  declare('tp-g', () => rows);
  rows = rowsOf(['tp-g:thing:1:name', 'Un']);
  assert.equal(run().removed, 1, 'the label the healthy plugin no longer yields');
  assert.equal(model.listEntries().find((e) => e.entryKey === 'tp-g:thing:1:name').values.en.text, 'One');
});

test('rule 2 — a plugin whose id is a core prefix (option, resource, category) cannot declare a source', () => {
  for (const id of ['option', 'resource', 'category']) {
    assert.throws(() => ctxOf(id).translationSource({ kind: `${id}.x`, label: 'X', collect: () => [] }), /core catalogue prefix/);
    registry.discard(id);
  }
});

test('rule 4 — a source that throws costs no entry and no translation of its plugin, the rest of the collection proceeds, and the error is logged once without the labels', () => {
  const db = seedSources(freshDb());
  const model = translationsModel.create(db);
  let broken = false;
  declare('tp-e', () => { if (broken) throw new Error('no such table'); return rowsOf(['tp-e:thing:1:name', 'Secret label']); });
  const run = (logger) => { const plugins = collectPluginSources(registry, logger); return model.collect([...collectSources(db), ...plugins.sources], { keep: (k) => !isCoreKey(k) && !plugins.answered.has(k.split(':')[0]) }); };
  run(silent);
  model.applyImport(model.planImport([{ entryKey: 'tp-e:thing:1:name', values: { en: 'Kept' } }]));
  broken = true;
  const logged = [];
  const logger = { warn: (m) => logged.push(m) };
  assert.equal(run(logger).removed, 0);
  run(logger);
  assert.equal(model.listEntries().find((e) => e.entryKey === 'tp-e:thing:1:name').values.en.text, 'Kept');
  assert.equal(logged.length, 1, 'logged once');
  assert.ok(!logged[0].includes('Secret label'));
  assert.ok(model.listEntries().some((e) => e.entryKey === 'option:12:title'), 'the core entries are collected as usual');
});

test('rule 4 — the boot pass, which runs before any plugin registers, never removes a plugin entry', () => {
  const db = seedSources(freshDb());
  const model = translationsModel.create(db);
  db.prepare("INSERT INTO translation_entries (entryKey, kind, sourceId, sourceText, seenAt) VALUES ('tp-f:thing:1:name', 'tp-f.thing.name', NULL, 'Un', 'x')").run();
  assert.equal(model.collect(collectSources(db), { keep: (k) => !isCoreKey(k) }).removed, 0);
  assert.equal(model.collect(collectSources(db)).removed, 1, 'without the guard the core pass would have removed it');
});

test('rule 5 — in the file the plugin rows come after the core rows, grouped by kind in registration order, with the French label as « Type »', () => {
  const db = seedSources(freshDb());
  const model = translationsModel.create(db);
  declare('tp-g', () => rowsOf(['tp-g:thing:2:name', 'Zèbre'], ['tp-g:thing:1:name', 'Abeille']));
  declare('tp-h', () => rowsOf(['tp-h:thing:1:name', 'Aaa']));
  const { sources, keep } = collectAll(db);
  model.collect(sources, { keep });
  const csv = translationCsv.serialise(model.listEntries(), ['en'], pluginKinds());
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n').slice(1).map((l) => l.split(','));
  const keys = lines.map((l) => l[0]);
  const firstPlugin = keys.findIndex((k) => k.startsWith('tp-'));
  assert.ok(keys.slice(0, firstPlugin).every(isCoreKey), 'core rows first');
  assert.deepEqual(keys.slice(firstPlugin), ['tp-g:thing:1:name', 'tp-g:thing:2:name', 'tp-h:thing:1:name']);
  assert.equal(lines[firstPlugin][1], 'Chose · nom');
});

test('rule 7 — the resolver gives a plugin label its translation, or the French, never empty; French reads nothing', () => {
  const asked = [];
  const model = { valuesFor: (lang) => { asked.push(lang); return new Map([['tp-i:thing:1:name', 'Hello'], ['tp-i:thing:2:name', '  ']]); } };
  const en = forLang('en', model);
  assert.equal(en.label('tp-i:thing:1:name', 'Bonjour'), 'Hello');
  assert.equal(en.label('tp-i:thing:2:name', 'Vide'), 'Vide');
  assert.equal(en.label('tp-i:thing:3:name', 'Absent'), 'Absent');
  asked.length = 0;
  assert.equal(forLang('fr', model).label('tp-i:thing:1:name', 'Bonjour'), 'Bonjour');
  assert.deepEqual(asked, []);
});
