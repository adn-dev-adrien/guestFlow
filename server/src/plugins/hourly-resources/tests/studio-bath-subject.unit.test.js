// specs/guest-app/guest-app-studio-subject-interface.md rule 3 — the bath, a Studio subject declared by `hourly-resources`: its instances (the per-hour resources sold outside a stay), its `session` card
// sample, the bath modules with « Ma séance » locked, the Contacts and « Écran de fin de séance » sections, its facts. The plugin declares it through `ctx.studioSubject`; nothing here names a
// screen, a route or a table of guest-app.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const { createBathSubject } = require('../studioSubject');
const registry = require('../../sdk/registry');
const studioSubjects = require('../../sdk/studioSubjects');
const { createContext } = require('../../sdk/createContext');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'studioSubject.js'), 'utf8');

function dbWith(rows) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, priceType TEXT, sellableExternally INTEGER DEFAULT 0)');
  rows.forEach(([id, name, priceType, outside]) => db.prepare('INSERT INTO resources VALUES (?, ?, ?, ?)').run(id, name, priceType, outside));
  return db;
}

const subjectOn = (db) => createBathSubject({ db: () => db });

test.beforeEach(() => { registry.reset(); registry.configure({ isActive: () => true, allows: () => true }); });
test.after(() => registry.reset());

test('rule 3: the declaration passes the SDK’s own validation, as a place of the « Lieux » group after the lodgings', () => {
  const subject = subjectOn(dbWith([]));
  assert.equal(studioSubjects.validateDeclaration(subject), subject);
  assert.deepEqual([subject.type, subject.slug, subject.group, subject.order, subject.icon, subject.label], ['bath', 'bain', 'places', 20, 'bath', { one: 'bain', many: 'Bains' }]);
  assert.ok(subject.order > 10, 'after the lodgings, which are 10');
});

test('rule 3: the instances are the per-hour resources sold outside a stay, by name — nothing else', () => {
  const db = dbWith([[1, 'Sauna', 'per_hour', 1], [2, 'Bain nordique', 'per_hour', 1], [3, 'Vélo', 'per_day', 1], [4, 'Jacuzzi interne', 'per_hour', 0]]);
  assert.deepEqual(subjectOn(db).instances(), [{ id: '2', name: 'Bain nordique' }, { id: '1', name: 'Sauna' }]);
});

test('rule 21: the card is a session, its sample written in the preview’s language with the resource’s name', () => {
  const db = dbWith([[2, 'Bain nordique', 'per_hour', 1]]);
  const { card } = subjectOn(db);
  assert.equal(card.kind, 'session');
  assert.deepEqual(card.sample('2', 'fr'), {
    resourceName: 'Bain nordique', dayLabel: 'sam. 13 déc.', timeLabel: '19:00–21:00', people: 4, state: 'upcoming', stateLabel: 'À venir', countdown: { label: 'Dans 2 h 15', seconds: 8100 },
  });
  assert.deepEqual([card.sample('2', 'en').dayLabel, card.sample('2', 'en').stateLabel, card.sample('2', 'en').countdown.label], ['Sat 13 Dec', 'Upcoming', 'In 2 h 15']);
  assert.equal(card.sample('99', 'fr').resourceName, '', 'a resource that is gone has no name to say');
});

test('rule 3: the modules offered are the bath set, « Ma séance » locked, four of them making a tile; the capability is the booklet alone', () => {
  const { modules, capabilities } = subjectOn(dbWith([]));
  assert.deepEqual(modules, { offered: ['session', 'gate', 'shop', 'comeToEstate', 'booklet', 'orders', 'contacts'], locked: ['session'], tiles: ['gate', 'shop', 'booklet', 'contacts'] });
  assert.deepEqual(capabilities, ['booklet']);
});

test('rule 3: the Infos sections are Contacts (new for a bath) then « Écran de fin de séance », with the end screen’s two addresses; the application wording is the bath’s', () => {
  const subject = subjectOn(dbWith([]));
  const [infos] = subject.screens;
  assert.equal(infos.key, 'infos');
  assert.deepEqual(infos.sections.map((s) => [s.key, s.title]), [['contacts', 'Contacts'], ['adresses', 'Écran de fin de séance']]);
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5 — the bath's contacts are the estate's: one read-only field, with its link to Réglages.
  const contacts = infos.sections[0].fields[0];
  assert.deepEqual([contacts.type, contacts.key, contacts.lines, contacts.link], ['readOnly', 'contacts', 'contacts', { label: 'Modifier dans Réglages', to: '/settings/etablissement' }]);
  assert.deepEqual(infos.sections[1].fields.map((f) => [f.key, f.type, f.label]), [['giftUrl', 'url', 'Adresse des bons cadeaux'], ['bookUrl', 'url', 'Adresse de la réservation du bain']]);
  assert.equal(subject.application.title, 'Application « Mon bain »');
  assert.equal(subject.application.hero.ratio, '3:2');
});

test('rule 3: the facts say whether the gate plugin is live, and follow it', () => {
  const { facts } = subjectOn(dbWith([]));
  assert.deepEqual(facts(), { gateAccess: false });
  registry.ensure('gate-access');
  assert.deepEqual(facts(), { gateAccess: true });
  registry.configure({ isActive: (id) => id !== 'gate-access', allows: () => true });
  assert.deepEqual(facts(), { gateAccess: false });
});

test('rules 1, 5: the plugin declares the bath through `ctx.studioSubject`, and it is live with the plugin', () => {
  const { register } = require('..');
  const calls = [];
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  const ctx = new Proxy({}, {
    get(_, key) {
      if (key === 'id') return 'hourly-resources';
      if (key === 'studioSubject') return (declaration) => { calls.push(declaration); createContext('hourly-resources', {}).studioSubject(declaration); };
      if (key === 'db') return dbWith([[2, 'Bain nordique', 'per_hour', 1]]);
      return noop;
    },
  });
  try { register(ctx); } catch { /* the rest of the registration needs the core: only the declaration matters here */ }
  assert.deepEqual(calls.map((s) => s.type), ['bath']);
  assert.equal(studioSubjects.get('bath').owner, 'hourly-resources');
  assert.deepEqual(studioSubjects.get('bath').instances(), [{ id: '2', name: 'Bain nordique' }]);
  registry.configure({ isActive: (id) => id !== 'hourly-resources', allows: () => true });
  assert.equal(studioSubjects.get('bath'), null, 'plugin off: the bath leaves the Studio');
});

test('rule 5: the declaration names nothing of guest-app — no route, no table, no screen component of it', () => {
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/guest_app|guest-app|\/api\/|studio\/|booklet(Pages|Model)|subjectValues/.test(code.replace(/capabilities: \['booklet'\]/, '')));
});
