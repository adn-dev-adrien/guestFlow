// specs/guest-app/guest-app-studio-subject-interface.md rules 1, 2 and 5 — `ctx.studioSubject(declaration)`: a keyed multi-declarer registry (the `suggestionContexts` pattern). A `type` is unique
// across the plugins and the core, a malformed declaration refuses the plugin's activation naming the offending member, a subject disappears with its plugin, and the core registers its own
// subject through the same checks.
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const studioSubjects = require('../plugins/sdk/studioSubjects');
const { createContext } = require('../plugins/sdk/createContext');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { satisfies } = require('../shared/semverRange');
const { readSourceManifest } = require('../shared/pluginManifest');
const { skipWithout } = require('../plugins/sdk/testing');
const { createLodgingSubject } = require('../studio/lodgingSubject');

const place = (over = {}) => ({
  type: 'sauna',
  slug: 'sauna',
  label: { one: 'sauna', many: 'Saunas' },
  icon: 'bath',
  group: 'places',
  order: 30,
  instances: () => [{ id: '1', name: 'Sauna du jardin' }],
  card: { kind: 'session', sample: () => ({}) },
  modules: { offered: ['session', 'gate'], locked: ['session'], tiles: ['gate'] },
  ...over,
});

const singleton = (over = {}) => ({
  type: 'settings-demo', slug: 'reglages', label: { one: 'réglage', many: 'Réglages' }, icon: 'info', group: 'settings', order: 5, singleton: true, ...over,
});

function fresh() {
  registry.reset();
  studioSubjects.resetCore();
  registry.configure({ isActive: () => true, allows: () => true });
}

test.beforeEach(fresh);
test.after(() => { registry.reset(); studioSubjects.resetCore(); });

test('rule 1: a plugin declares a subject and the registry lists it with its owner', () => {
  createContext('sauna-plugin', {}).studioSubject(place());
  const [found] = studioSubjects.listLive();
  assert.equal(found.type, 'sauna');
  assert.equal(found.owner, 'sauna-plugin');
  assert.equal(studioSubjects.get('sauna').slug, 'sauna');
});

test('rule 1: the subject disappears with its plugin — off, uninstalled or out of licence — and comes back with it', () => {
  createContext('sauna-plugin', {}).studioSubject(place());
  registry.configure({ isActive: (id) => id !== 'sauna-plugin', allows: () => true });
  assert.deepEqual(studioSubjects.listLive(), []);
  assert.equal(studioSubjects.get('sauna'), null);
  assert.ok(studioSubjects.declared('sauna'), 'declared, but not live: the engine tells « switched off » from « never declared »');
  registry.configure({ isActive: () => true, allows: (id) => id !== 'sauna-plugin' });
  assert.deepEqual(studioSubjects.listLive(), []);
  registry.configure({ isActive: () => true, allows: () => true });
  assert.equal(studioSubjects.listLive().length, 1);
});

test('rule 1: a plugin that failed to register leaves no subject', () => {
  createContext('sauna-plugin', {}).studioSubject(place());
  registry.markFailed('sauna-plugin', new Error('boom'));
  assert.deepEqual(studioSubjects.listLive(), []);
});

test('rule 1: the core registers its own subject through the same path, and it is live whatever the plugins do', () => {
  studioSubjects.registerCore(createLodgingSubject({ db: () => ({ prepare: () => ({ all: () => [] }) }) }));
  registry.configure({ isActive: () => false, allows: () => false });
  const [lodging] = studioSubjects.listLive();
  assert.equal(lodging.type, 'lodging');
  assert.equal(lodging.owner, 'core');
});

test('rule 1: two plugins declaring the same type — the second activation is refused with STUDIO_SUBJECT_TAKEN', () => {
  createContext('sauna-plugin', {}).studioSubject(place());
  assert.throws(() => createContext('other-plugin', {}).studioSubject(place()), (error) => error.code === 'STUDIO_SUBJECT_TAKEN' && /sauna-plugin/.test(error.message));
  assert.throws(() => createContext('sauna-plugin', {}).studioSubject(place()), (error) => error.code === 'STUDIO_SUBJECT_TAKEN', 'a plugin cannot declare a type twice either');
});

test('rule 1: a plugin cannot take the core’s type, nor the core a plugin’s', () => {
  studioSubjects.registerCore(createLodgingSubject({ db: () => ({ prepare: () => ({ all: () => [] }) }) }));
  assert.throws(() => createContext('sauna-plugin', {}).studioSubject(place({ type: 'lodging' })), (error) => error.code === 'STUDIO_SUBJECT_TAKEN' && /core/.test(error.message));
  studioSubjects.resetCore();
  createContext('sauna-plugin', {}).studioSubject(place());
  assert.throws(() => studioSubjects.registerCore(place()), (error) => error.code === 'STUDIO_SUBJECT_TAKEN');
});

test('rule 14: a subject names an icon of the closed set shared with the guest app, never one of its own', () => {
  const ctx = () => createContext('sauna-plugin', {});
  assert.throws(() => ctx().studioSubject(place({ icon: 'my-sauna-glyph' })), (error) => /icon set/.test(error.message));
  assert.doesNotThrow(() => ctx().studioSubject(place({ type: 'sauna-icons', slug: 'sauna-icones', icon: 'bath' })));
});

test('rule 2: a malformed declaration is refused and the offending member is named', () => {
  const ctx = () => createContext('sauna-plugin', {});
  const refused = (over, member) => assert.throws(() => ctx().studioSubject(place(over)), (error) => error.message.includes(member) && /studio subject/.test(error.message), member);
  refused({ type: 'Bad Type' }, 'type');
  refused({ slug: '1x' }, 'slug');
  refused({ label: { one: 'sauna' } }, 'label');
  refused({ icon: 'not-an-icon' }, 'icon');
  refused({ group: 'elsewhere' }, 'group');
  refused({ order: 'first' }, 'order');
  refused({ instances: undefined }, 'instances');
  refused({ facts: 'nope' }, 'facts');
  refused({ card: { kind: 'tent', sample: () => ({}) } }, 'card');
  refused({ card: undefined }, 'card');
  refused({ modules: { offered: [], locked: [], tiles: [] } }, 'modules');
  refused({ modules: { offered: ['gate'], locked: ['session'], tiles: [] } }, 'modules');
  refused({ capabilities: ['booklet', 'sailing'] }, 'capabilities');
  refused({ store: { read: () => ({}) } }, 'store');
  refused({ validate: 3 }, 'validate');
  refused({ screens: [{ key: 'x' }] }, 'screens');
  assert.throws(() => ctx().studioSubject(null), /declaration/);
});

test('rule 2: a singleton needs no instances, a place subject cannot be one', () => {
  createContext('settings-plugin', {}).studioSubject(singleton());
  assert.equal(studioSubjects.get('settings-demo').singleton, true);
  assert.throws(() => createContext('sauna-plugin', {}).studioSubject(place({ singleton: true })), /singleton/);
});

test('rule 5: nothing about a subject is hard-coded — a new type needs no change in the registry', () => {
  createContext('sauna-plugin', {}).studioSubject(place({ type: 'meeting-room', slug: 'salle' }));
  createContext('settings-plugin', {}).studioSubject(singleton());
  assert.deepEqual(studioSubjects.listLive().map((s) => s.type).sort(), ['meeting-room', 'settings-demo']);
});

test('the SDK exposes the live subjects to guest-app (ctx.core view) and is at 2.66.0 or later', () => {
  createContext('sauna-plugin', {}).studioSubject(place());
  const { studioSubjects: seen } = require('../plugins/sdk').core;
  assert.deepEqual(seen.list().map((s) => s.type), ['sauna']);
  assert.equal(seen.get('sauna').type, 'sauna');
  assert.ok(satisfies(SDK_VERSION, '^2.66.0'));
});

['guest-app', 'hourly-resources'].forEach((id) => {
  test(`the plugin that declares a subject asks for the SDK that brought it: ${id}`, { skip: skipWithout([id]) }, () => {
    const manifest = readSourceManifest(id);
    assert.ok(satisfies(SDK_VERSION, manifest.sdk) && !satisfies('2.65.0', manifest.sdk), `${id} ${manifest.sdk}`);
  });
});
