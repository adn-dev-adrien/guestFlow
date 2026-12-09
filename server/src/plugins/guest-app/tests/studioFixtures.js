// Shared fixture of the Studio-subject suites (specs/guest-app/guest-app-studio-subject-interface.md §7). Not a test file: the plugin's real routers on an in-memory database,
// with the three subjects the spec ships — the lodging (the core's declaration), the bath (hourly-resources') and the establishment (guest-app's own) — declared by hand.
const {
  addOption, addResource, addStay, freshDb, openService, sell, setEstate, startApi,
} = require('./guestAppFixtures');
const { memorySettings } = require('../index');
const { createEstablishmentSubject } = require('../studio/establishmentSubject');
const { createLodgingSubject } = require('../../../studio/lodgingSubject');
const { optionalPlugin } = require('../../sdk/testing');

// The bath is hourly-resources' declaration: without that plugin the Studio has no bath.
const { createBathSubject } = optionalPlugin(() => require('../../hourly-resources/studioSubject'));

const ADMIN = '/api/guest-app';
const STUDIO = `${ADMIN}/studio`;
const BATH_ID = 5;

/** `{ db, call, settings, subjects, close, … }` — property 1 « La Granja » and 2 « L'Estiva », the bath resource 5 « Bain nordique » sold outside a stay. */
async function startStudio({ subjects: only = null, api = {}, bath = Boolean(createBathSubject) } = {}) {
  const db = freshDb();
  if (bath) {
    addResource(db, { id: BATH_ID, name: 'Bain nordique', lodgings: [] });
    // The column is added by core utils/pricingSalesMigration.js, which this fixture database does not run.
    if (!db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'sellableExternally')) db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
    db.prepare('UPDATE resources SET sellableExternally = 1 WHERE id = ?').run(BATH_ID);
  }
  const settings = memorySettings({ appName: 'Domaine Solio' });
  const declared = [createEstablishmentSubject({ settingsStore: () => settings, publicUrl: () => 'https://gestion.example.test' }), createLodgingSubject({ db: () => db }), ...(bath ? [createBathSubject({ db: () => db })] : [])];
  const list = only || declared;
  const ctx = await startApi(db, {
    settingsStore: () => settings,
    subjects: () => (typeof list === 'function' ? list(declared) : list),
    ...api,
  });
  const screen = (type, id, key) => ctx.call('GET', `${STUDIO}/subjects/${type}/${id}/screens/${key}`);
  const put = (type, id, key, values) => ctx.call('PUT', `${STUDIO}/subjects/${type}/${id}/screens/${key}`, { values });
  const preview = (type, id, key, values, extra = {}) => ctx.call('POST', `${STUDIO}/subjects/${type}/${id}/screens/${key}/preview`, { values, lang: 'fr', ...extra });
  const op = (type, id, field, name, body = {}) => ctx.call('POST', `${STUDIO}/subjects/${type}/${id}/fields/${field}/ops/${name}`, body);
  const act = (type, id, key, action, body = {}) => ctx.call('POST', `${STUDIO}/subjects/${type}/${id}/screens/${key}/actions/${action}`, body);
  const fieldOf = (body, key) => body.sections.flatMap((s) => s.fields).find((f) => f.key === key);
  return {
    db, ...ctx, settings, declared, screen, put, preview, op, act, fieldOf,
  };
}

module.exports = {
  ADMIN, BATH_ID, STUDIO, addOption, addStay, openService, sell, setEstate, startStudio,
};
