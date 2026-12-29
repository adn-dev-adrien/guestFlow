// specs/plugins/plugins-phase-0-foundation.md rule 2 (the surfaces come from each plugin's manifest) — loop Dec r2 round 3, plugins-misc-d1. « Réglages » is the Studio's menu; the
// GuestFlow one is « Paramètres ». No `surfaces` line of a manifest sends the operator to « Réglages › … » unless it names the Studio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { skipWithoutAnyPlugin } = require('../plugins/sdk/testing');

const PLUGINS = path.join(__dirname, '..', 'plugins');
const manifests = fs.readdirSync(PLUGINS)
  .filter((d) => fs.existsSync(path.join(PLUGINS, d, 'manifest.json')))
  .map((d) => JSON.parse(fs.readFileSync(path.join(PLUGINS, d, 'manifest.json'), 'utf8')));

test('plugins-phase-0-foundation rule 2 — no surface says « Réglages › » unless it names the Studio', { skip: skipWithoutAnyPlugin() }, () => {
  assert.ok(manifests.length >= 14);
  const wrong = manifests.flatMap((m) => (m.surfaces || []).filter((s) => /^Réglages ›/.test(s) && !/Studio/.test(s)).map((s) => `${m.id}: ${s}`));
  assert.deepEqual(wrong, []);
});

const PROPERTY_TAB = 'Fiche du logement › Plateformes & iCal';

test('plugins-list-detail rule 9 — no surface names the plugin\'s own page; the four platform plugins name the property sheet tab', { skip: skipWithoutAnyPlugin() }, () => {
  const own = manifests.flatMap((m) => (m.surfaces || []).filter((s) => /^Paramètres › Plugins ›/.test(s)).map((s) => `${m.id}: ${s}`));
  assert.deepEqual(own, []);
  ['booking-intake', 'airbnb-intake', 'gites-de-france-intake', 'abritel-intake', 'google-vacation-rentals'].forEach((id) => {
    const m = manifests.find((x) => x.id === id);
    if (m) assert.ok(m.surfaces.includes(PROPERTY_TAB), id);
  });
});
