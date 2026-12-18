// specs/plugins/plugin-removal-resilience.md rules 1, 2, 6 — a plugin that is gone from the code leaves the
// core booting, never live, and never re-offers the payment link it carried.

const test = require('node:test');
const assert = require('node:assert/strict');

const { CATALOG_ORDER, readCatalogue } = require('../domains/settings/utils/pluginCatalogue');
const { readSourceManifest } = require('../shared/pluginManifest');
const { listPlugins } = require('../plugins/sdk/testing');
const loader = require('../plugins/loader');
const host = require('../plugins/host');
const registry = require('../plugins/sdk/registry');
const pluginsModel = require('../domains/settings/models/pluginsModel');
const { ensurePluginsTable } = require('../plugins/hostSupport/pluginsSchema');
const { createController } = require('../plugins/hostSupport/pluginsController');
const { buildController } = require('../domains/emails/controllers/emailsController');
const { buildModel: buildTemplatesModel } = require('../domains/emails/models/emailTemplatesModel');
const { buildModel: buildLogModel } = require('../domains/emails/models/emailLogModel');
const { testDb, insertRow } = require('./testDb');

const ORPHAN = 'orphan-plugin';
const GONE = CATALOG_ORDER[0];

function missingOne(id) {
  return (wanted) => {
    if (wanted === id) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return { id: wanted };
  };
}

const { fakeRes } = require('./fakeRes');

function pluginsDb() {
  const db = testDb();
  ensurePluginsTable(db);
  return db;
}

test('rule 1: the catalogue skips a plugin whose manifest is missing and says so once', () => {
  const logs = [];
  const catalogue = readCatalogue(missingOne(GONE), (line) => logs.push(line));
  assert.equal(catalogue.length, CATALOG_ORDER.length - 1);
  assert.ok(!catalogue.some((p) => p.id === GONE));
  assert.deepEqual(logs, [`[plugins] ${GONE}: manifest introuvable, plugin ignoré`]);
});

test('rule 1: an invalid manifest is skipped like a missing one, never a boot failure', () => {
  const logs = [];
  const invalid = (id) => { if (id === GONE) throw new Error('INVALID_MANIFEST:Nom manquant.'); return { id }; };
  assert.equal(readCatalogue(invalid, (line) => logs.push(line)).length, CATALOG_ORDER.length - 1);
  assert.equal(logs.length, 1);
});

test('rule 1: the shipped catalogue lists every folder, and says nothing about the ones that are there', () => {
  const logs = [];
  const present = CATALOG_ORDER.filter((id) => listPlugins().includes(id));
  assert.deepEqual(readCatalogue(readSourceManifest, (line) => logs.push(line)).map((p) => p.id), present);
  assert.equal(logs.length, CATALOG_ORDER.length - present.length);
});

test('rule 1: the packages boot loads the installed rows outside the catalogue, reported PACKAGE_MISSING', () => {
  const env = { ...process.env };
  process.env.GUESTFLOW_PLUGINS = 'packages';
  process.env.GUESTFLOW_PLUGINS_DIST = '/nonexistent-dist';
  try {
    const db = pluginsDb();
    const model = pluginsModel.buildModel(db);
    model.install('linen');
    model.install(ORPHAN, { source: 'bundled', manifest: { id: ORPHAN, name: 'Vigilance Météo-France' } });
    const calls = [];
    const fakeLoader = {
      loadPackages(args) {
        calls.push(args.order);
        return loader.loadPackages({ ...args, store: { packageDirFor: () => null } });
      },
      registerAll() {},
    };
    host.boot({ db, loader: fakeLoader, registry, model, catalogue: [{ id: 'linen', name: 'Linge' }] });
    assert.deepEqual(calls[0], ['linen', ORPHAN]);
    assert.deepEqual(host.state().incompatible[ORPHAN], { code: 'PACKAGE_MISSING', message: 'Paquet introuvable : à réinstaller.' });
  } finally {
    process.env.GUESTFLOW_PLUGINS = env.GUESTFLOW_PLUGINS;
    if (env.GUESTFLOW_PLUGINS === undefined) delete process.env.GUESTFLOW_PLUGINS;
    if (env.GUESTFLOW_PLUGINS_DIST === undefined) delete process.env.GUESTFLOW_PLUGINS_DIST; else process.env.GUESTFLOW_PLUGINS_DIST = env.GUESTFLOW_PLUGINS_DIST;
    host.init({ env: { ...process.env, GUESTFLOW_PLUGINS: 'sources' } });
  }
});

test('rule 1: the sources boot reports an installed row without a module the same way', () => {
  const db = pluginsDb();
  const model = pluginsModel.buildModel(db);
  model.install(ORPHAN, { source: 'bundled', manifest: { id: ORPHAN, name: 'Vigilance Météo-France' } });
  const savedMode = process.env.GUESTFLOW_PLUGINS;
  process.env.GUESTFLOW_PLUGINS = 'sources';
  registry.reset();
  try {
    host.boot({ db, loader: { registerAll() {} }, registry, model, catalogue: [] });
    assert.equal(host.state().incompatible[ORPHAN].code, 'PACKAGE_MISSING');
  } finally {
    if (savedMode === undefined) delete process.env.GUESTFLOW_PLUGINS; else process.env.GUESTFLOW_PLUGINS = savedMode;
    registry.reset();
  }
});

test('rule 1: the Plugins list shows an installed orphan under its stored name, and it can be uninstalled', () => {
  const db = pluginsDb();
  const model = pluginsModel.buildModel(db);
  model.install(ORPHAN, { source: 'bundled', manifest: { id: ORPHAN, name: 'Vigilance Météo-France', icon: 'thunderstorm', surfaces: ['Intégrations'], requires: [] } });
  host.setIncompatible({ [ORPHAN]: { code: 'PACKAGE_MISSING', message: 'Paquet introuvable : à réinstaller.' } });
  const ctrl = createController(model, { db: () => db, registry: { get: () => null, isLive: () => false }, operatorManaged: () => false });
  const listed = fakeRes();
  ctrl.list({}, listed);
  const orphan = listed.body.find((p) => p.id === ORPHAN);
  assert.equal(orphan.name, 'Vigilance Météo-France');
  assert.equal(orphan.state, 'incompatible');
  assert.equal(orphan.incompatible.code, 'PACKAGE_MISSING');
  const removed = fakeRes();
  ctrl.uninstall({ params: { id: ORPHAN }, query: {} }, removed);
  assert.equal(removed.statusCode, 200);
  assert.equal(model.get(ORPHAN), null);
  host.setIncompatible({});
});

test('rule 2: a plugin with no record is never live, in any mode', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  assert.equal(registry.isLive('linen'), false);
  registry.ensure('linen');
  assert.equal(registry.isLive('linen'), true);
  registry.reset();
});

test('rule 2: /api/auth/me never lists an active row whose module is not loaded', () => {
  const db = pluginsDb();
  const model = pluginsModel.buildModel(db);
  model.install('linen');
  model.install(ORPHAN);
  registry.reset();
  registry.configure({ allows: () => true, isActive: (id) => model.isActive(id) });
  registry.ensure('linen');
  // The expression authController's `activePlugins` evaluates.
  assert.deepEqual(model.listActiveIds().filter((id) => registry.isLive(id)), ['linen']);
  registry.reset();
});

function emailsFixture() {
  const db = testDb();
  insertRow(db, 'email_templates', { id: 20, stableKey: 'deposit_reminder', name: 'Relance', subject: 'Devis', body: '{{#if hasPaymentLink}}Lien : {{paymentLink}}{{else}}Aucun lien{{/if}}', dayOffset: -3, sendMode: 'manual', enabled: 1, anchor: 'validUntil' });
  insertRow(db, 'properties', { id: 1, name: 'Villa A' });
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont', email: 'jean@dupont.fr' });
  insertRow(db, 'reservations', { id: 300, kind: 'devis', clientId: 1, propertyId: 1, startDate: '2026-08-10', endDate: '2026-08-12', validUntil: '2026-07-04', devisStatus: 'sent' });
  const settingsModel = {
    read: () => ({ companyName: 'Demo', smtpHost: 'smtp.x', smtpFromEmail: 'from@x' }),
    smtpConfigured: () => true,
    decryptedSmtpSettings: () => ({}),
  };
  // specs/payments/payment-link-lifecycle.md rule 26 — a link the send would reuse (24 h left at least).
  const paymentLinksModel = { findOpenForStay: () => ({ url: 'https://pay.example/pl_X', expiresAt: new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString() }) };
  return buildController({
    database: db,
    templatesModel: buildTemplatesModel(db),
    logModel: buildLogModel(db),
    settingsModel,
    paymentLinksModel,
    emailServiceFactory: () => ({ isConfigured: true, send: async () => ({}), sendTest: async () => ({}) }),
  });
}

function previewBody(ctl) {
  const r = fakeRes();
  ctl.preview({ query: { reservationId: 300, templateId: 20 } }, r);
  return r.body.body;
}

test('rule 6: a stored open link is not re-offered while no payment provider is live', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  assert.equal(previewBody(emailsFixture()), 'Aucun lien');
  registry.reset();
});

test('rule 6: the same link is offered again once a provider is live', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  registry.ensure('online-payment').paymentProvider = { id: 'fixture', isReady: () => false };
  assert.equal(previewBody(emailsFixture()), 'Lien : https://pay.example/pl_X');
  registry.reset();
});
