#!/usr/bin/env node
/**
 * seed-plugin-data.js — the data every plugin leaves behind, for the removal matrix
 * (specs/plugins/plugin-removal-resilience.md rule 11).
 *
 *   DB_PATH=/tmp/x.db REMOVAL_SEED_OUT=/tmp/seed.json node server/scripts/seed-plugin-data.js
 *
 * Runs after `seed-e2e.js` (every plugin installed). Creates one property with a per-hour resource, one
 * client and two stays — a direct one and a platform one — then runs each shipped plugin's own
 * `plugins/<id>/tests/removalSeed.js` (`seed(db, { stays })`, or `seed: null` with a `reason`). Writes
 * the stays and, for every plugin, the row count of each table it erases, so a removal run can prove
 * the rows were left untouched after the plugin's code is gone.
 *
 * A plugin whose seed is missing or throws fails the whole script, naming it: it never seeds less.
 */

const fs = require('fs');
const path = require('path');
const db = require('../src/db/bootstrap').bootstrap(require('../src/database'));
const loader = require('../src/plugins/loader');
const registry = require('../src/plugins/sdk/registry');
const { listPlugins } = require('../src/plugins/sdk/testing');
const pluginsModel = require('../src/domains/settings/models/pluginsModel');
const { PLUGIN_CATALOG } = require('../src/domains/settings/utils/pluginCatalogue');
const catalogueWrites = require('../src/domains/catalogue/models/seedPluginDataWritesModel');
const clientWrites = require('../src/domains/clients/models/seedPluginDataWritesModel');
const reservationWrites = require('../src/domains/reservations/models/seedPluginDataWritesModel');
const settingsWrites = require('../src/domains/settings/models/seedPluginDataWritesModel');
const seedPluginDataModel = require('../src/domains/reservations/models/seedPluginDataModel');

const PLUGINS_DIR = path.join(__dirname, '..', 'src', 'plugins');
const OUT = process.env.REMOVAL_SEED_OUT;

function addDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seedCore() {
  const propertyId = catalogueWrites.insertProperties(db).lastInsertRowid;
  const clientId = clientWrites.insertClients(db).lastInsertRowid;
  const resourceId = catalogueWrites.insertResources(db, propertyId).lastInsertRowid;
  const stay = (platform, offset) => {
    const startDate = addDays(offset);
    const id = reservationWrites.insertReservations(db, propertyId, clientId, startDate, addDays(offset + 3), platform, addDays(offset - 20), addDays(offset - 7), `RET-${platform}`).lastInsertRowid;
    return { id: Number(id), propertyId: Number(propertyId), clientId: Number(clientId), resourceId: Number(resourceId), startDate };
  };
  const stays = { direct: stay('direct', 30), platform: stay('booking', 60) };
  // A sent quote: the deposit reminder offers its open payment link (specs/plugins/plugin-removal-resilience.md rule 6).
  // With the general « Acompte » switch off a sent quote carries no deposit (spec quote-full-or-installments), so the seed turns it on.
  settingsWrites.enableDirectDeposit(db);
  const quoteStart = addDays(90);
  const quoteId = reservationWrites.insertSampleDevis(db, propertyId, clientId, quoteStart, addDays(93), addDays(20)).lastInsertRowid;
  const quote = { id: Number(quoteId), propertyId: Number(propertyId), clientId: Number(clientId) };
  reservationWrites.insertReservationResources(db, stays.direct.id, resourceId, JSON.stringify([{ date: stays.direct.startDate, startTime: '18:00', endTime: '19:00' }]));
  return { stays, quote };
}

function seedPlugins(stays, quote) {
  const skipped = {};
  listPlugins().forEach((id) => {
    const file = path.join(PLUGINS_DIR, id, 'tests', 'removalSeed.js');
    if (!fs.existsSync(file)) throw new Error(`[seed-plugin-data] ${id}: tests/removalSeed.js is missing`);
    // eslint-disable-next-line import/no-dynamic-require, global-require
    const mod = require(file);
    if (mod.seed === null) {
      if (!mod.reason) throw new Error(`[seed-plugin-data] ${id}: seed is null without a reason`);
      skipped[id] = mod.reason;
      return;
    }
    try {
      db.transaction(() => mod.seed(db, { stays, quote }))();
    } catch (err) {
      throw new Error(`[seed-plugin-data] ${id}: ${err.message}`);
    }
  });
  return skipped;
}

function countRows() {
  loader.registerAll({ db });
  const counts = {};
  registry.all().forEach((record) => {
    const tables = (record.data && record.data.tables) || [];
    counts[record.id] = Object.fromEntries(tables.map((t) => [t, seedPluginDataModel.countValue(db, t).n]));
  });
  return counts;
}

// A running release stores each bundled plugin's manifest in its row at boot; the cell's server never
// booted with the plugin, so the seed does it — the Plugins page then names a removed plugin.
function storeManifests() {
  PLUGIN_CATALOG.forEach((manifest) => pluginsModel.syncBundled(manifest.id, manifest, null));
}

try {
  storeManifests();
  const { stays, quote } = seedCore();
  const skipped = seedPlugins(stays, quote);
  const rows = countRows();
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ stays, quote, rows, skipped }, null, 2));
  const seeded = Object.values(rows).reduce((n, tables) => n + Object.values(tables).reduce((a, b) => a + b, 0), 0);
  console.log(`[seed-plugin-data] ${listPlugins().length - Object.keys(skipped).length} plugin(s) seeded, ${seeded} plugin row(s), ${Object.keys(skipped).length} without a table.`);
} catch (err) {
  console.error(err.message || err);
  process.exit(1);
}
