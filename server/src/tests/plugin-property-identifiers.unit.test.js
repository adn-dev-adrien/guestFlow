// specs/plugins/plugins-list-detail.md rules 10, 16, 17 — the per-property identifier of the four platform plugins: read and written
// on one entry of the plugin's own map through `GET`/`PUT /api/<plugin>/properties/:propertyId/identifier`, with the plugin's own
// validation, absent while the plugin is off, and recapped for the plugin page. Real loader, database in memory.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { listenLocal } = require('./listenLocal');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['booking-intake', 'airbnb-intake', 'gites-de-france-intake', 'abritel-intake', 'google-vacation-rentals'])) {
  const silent = console.log;
  console.log = () => {};
  const db = require('../database');
  console.log = silent;
  const registry = require('../plugins/sdk/registry');
  const loader = require('../plugins/loader');
  const { buildModel: buildPluginsModel } = require('../domains/settings/models/pluginsModel');
  const { buildModel: buildPluginSettingsModel } = require('../domains/settings/models/pluginSettingsModel');
  const { createController } = require('../plugins/hostSupport/pluginsController');

  const MODULES = [
    require('../plugins/booking-intake'), require('../plugins/airbnb-intake'),
    require('../plugins/gites-de-france-intake'), require('../plugins/abritel-intake'), require('../plugins/google-vacation-rentals'),
  ];
  const plugins = buildPluginsModel(db);
  const settingsModel = buildPluginSettingsModel(db);
  const propertyId = Number(db.prepare("INSERT INTO properties (name, maxGuests, basePriceIncludedGuests) VALUES ('La Granja', 4, 2)").run().lastInsertRowid);

  function boot(installed = MODULES.map((m) => m.id)) {
    registry.reset();
    db.prepare('DELETE FROM plugins').run();
    db.prepare('DELETE FROM plugin_settings').run();
    installed.forEach((id) => plugins.install(id));
    registry.configure({ isActive: (id) => plugins.isActive(id), allows: () => true });
    loader.registerAll({ db, modules: MODULES, settingsModel: () => settingsModel, isInstalled: (id) => Boolean(plugins.get(id)), dataDir: () => require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'gf-ident-')) });
    installed.forEach((id) => loader.migrate(db, id));
    const app = express();
    app.use(express.json());
    loader.mountApi(app);
    return app;
  }

  async function call(app, method, url, body) {
    const server = await listenLocal(app);
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
        signal: AbortSignal.timeout(10_000),
        method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  const url = (base, id = propertyId) => `/api/${base}/properties/${id}/identifier`;
  const stored = (plugin, key) => settingsModel.get(plugin, key);

  test('rules 16-17: Booking, Airbnb and Gîtes de France read and write one entry of their own map', async () => {
    const app = boot();
    for (const [plugin, base, key, value] of [
      ['booking-intake', 'booking-intake', 'hotelIds', '1234567'],
      ['airbnb-intake', 'airbnb-intake', 'listings', '987654'],
      ['gites-de-france-intake', 'gdf-intake', 'giteNumbers', '4321'],
      ['abritel-intake', 'abritel-intake', 'listingNumbers', '2577203'],
    ]) {
      assert.equal((await call(app, 'GET', url(base))).body.value, '', plugin);
      const put = await call(app, 'PUT', url(base), { value });
      assert.deepEqual([put.status, put.body.value], [200, value], plugin);
      assert.deepEqual(JSON.parse(stored(plugin, key)), { [propertyId]: value }, plugin);
      assert.equal((await call(app, 'GET', url(base))).body.value, value, plugin);
      const cleared = await call(app, 'PUT', url(base), { value: '  ' });
      assert.equal(cleared.status, 200, plugin);
      assert.deepEqual(JSON.parse(stored(plugin, key)), {}, `${plugin}: an empty value removes the entry`);
    }
  });

  test('rule 17: the plugin\'s own validation refuses a bad value and stores nothing', async () => {
    const app = boot();
    const booking = await call(app, 'PUT', url('booking-intake'), { value: 'abc' });
    assert.deepEqual([booking.status, booking.body.error], [400, 'Un identifiant d’établissement Booking est fait de chiffres.']);
    const airbnb = await call(app, 'PUT', url('airbnb-intake'), { value: 'pas une annonce' });
    assert.deepEqual([airbnb.status, airbnb.body.error], [400, 'Une annonce Airbnb est un numéro, ou un lien airbnb.fr/rooms/…']);
    const gdf = await call(app, 'PUT', url('gdf-intake'), { value: 'x1' });
    assert.deepEqual([gdf.status, gdf.body.error], [400, 'Un numéro de gîte est fait de chiffres.']);
    assert.equal(stored('booking-intake', 'hotelIds'), '', 'nothing stored');
    assert.equal((await call(app, 'PUT', url('booking-intake'), { value: 12 })).status, 400, 'a number is not text');
    assert.equal((await call(app, 'PUT', url('booking-intake'), {})).status, 400, 'no value');
  });

  test('rule 16: an unknown property is a 404, and an Airbnb link is stored as typed', async () => {
    const app = boot();
    assert.equal((await call(app, 'GET', url('booking-intake', 9999))).status, 404);
    assert.equal((await call(app, 'PUT', url('booking-intake', 9999), { value: '1' })).status, 404);
    assert.equal((await call(app, 'GET', url('booking-intake', 'abc'))).status, 404);
    const link = 'https://www.airbnb.fr/rooms/555';
    assert.equal((await call(app, 'PUT', url('airbnb-intake'), { value: link })).body.value, link);
  });

  test('rules 16, 18: Google keeps the switch and writes only the code and the page of the entry', async () => {
    const app = boot();
    const first = await call(app, 'GET', url('google-vacation-rentals'));
    assert.deepEqual(first.body, { value: { hotelCode: 'la-granja', slug: 'la-granja' }, enabled: false });
    settingsModel.set('google-vacation-rentals', 'properties', JSON.stringify({ [propertyId]: { enabled: true, hotelCode: 'old', slug: 'old' } }), {});
    const put = await call(app, 'PUT', url('google-vacation-rentals'), { value: { hotelCode: 'granja-1', slug: '/gites/granja/' } });
    assert.deepEqual([put.status, put.body.value], [200, { hotelCode: 'granja-1', slug: 'gites/granja' }]);
    assert.equal(put.body.enabled, true);
    assert.deepEqual(JSON.parse(stored('google-vacation-rentals', 'properties')), { [propertyId]: { enabled: true, hotelCode: 'granja-1', slug: 'gites/granja' } });
    const bad = await call(app, 'PUT', url('google-vacation-rentals'), { value: { hotelCode: 'A', slug: 'x' } });
    assert.deepEqual([bad.status, bad.body.error], [400, 'Code Google : lettres minuscules, chiffres et tirets, 3 à 40 caractères.']);
    assert.equal((await call(app, 'PUT', url('google-vacation-rentals'), { value: 'texte' })).status, 400, 'the value is an object here');
  });

  test('rule 16: while its plugin is off the route does not exist', async () => {
    const app = boot(['airbnb-intake']);
    assert.equal((await call(app, 'GET', url('airbnb-intake'))).status, 200);
    assert.equal((await call(app, 'GET', url('booking-intake'))).status, 404);
    assert.equal((await call(app, 'PUT', url('google-vacation-rentals'), { value: { hotelCode: 'abc', slug: 'abc' } })).status, 404);
  });

  test('rule 10: the plugin page lists each property with its identifier, or nothing yet', async () => {
    boot();
    const ctrl = createController(plugins, { registry, db: () => db, settingsModel: () => settingsModel, loader: () => loader });
    const linksOf = (id) => ctrl.views().find((p) => p.id === id).propertyLinks;
    assert.deepEqual(linksOf('booking-intake'), [{ propertyId, propertyName: 'La Granja', value: null, path: `/properties/${propertyId}?tab=plateformes` }]);
    settingsModel.set('booking-intake', 'hotelIds', JSON.stringify({ [propertyId]: '777' }), {});
    assert.equal(linksOf('booking-intake')[0].value, '777');
    settingsModel.set('airbnb-intake', 'listings', JSON.stringify({ [propertyId]: 'https://www.airbnb.fr/rooms/555' }), {});
    assert.equal(linksOf('airbnb-intake')[0].value, '555');
    assert.equal(linksOf('google-vacation-rentals')[0].value, null, 'nothing typed: nothing to recap');
    settingsModel.set('google-vacation-rentals', 'properties', JSON.stringify({ [propertyId]: { enabled: true } }), {});
    assert.equal(linksOf('google-vacation-rentals')[0].value, null, 'published without a typed code: the default derived from the name is not shown');
    settingsModel.set('google-vacation-rentals', 'properties', JSON.stringify({ [propertyId]: { enabled: false, hotelCode: 'granja', slug: 'granja' } }), {});
    assert.equal(linksOf('google-vacation-rentals')[0].value, 'granja · /granja', 'the typed code shows whatever « Publier » says');
    plugins.setEnabled('booking-intake', false);
    assert.equal(linksOf('booking-intake'), null, 'an inactive plugin recaps nothing');
  });
}
