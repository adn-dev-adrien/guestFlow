// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 4, 5, 11 and specs/guest-app/guest-app-home-automation.md rule 15 (amended) — inside the Studio « Réglages » is the Studio's own sidebar group: every operator hint that points at a GuestFlow
// page names it « Paramètres › … », like the app address does, and the Sowel link opens its own tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MODULES } = require('../modules');
const bathModules = require('../bathModules');
const { channelView } = require('../controllers/homeController');

const GUESTFLOW_PAGE = /Réglages › (Établissement|Intégrations)/;

test('rule 4/11: the module hints and prerequisites name GuestFlow’s Établissement page « Paramètres › Établissement »', () => {
  [MODULES, bathModules.MODULES].forEach((catalogue) => {
    catalogue.forEach((m) => {
      assert.doesNotMatch(`${m.hint || ''} ${m.unmet || ''}`, GUESTFLOW_PAGE, `${m.key} still says Réglages for a GuestFlow page`);
    });
    ['contacts', 'comeToEstate'].forEach((key) => {
      assert.match(catalogue.find((m) => m.key === key).unmet, /Paramètres › Établissement/);
    });
  });
});

test('rule 15: the connector off message names Paramètres › Plugins, not an Intégrations tab that does not exist while off', () => {
  const view = channelView(null, new Date('2026-12-09T10:00:00Z')); // date-literal-ok: the clock is handed in, never compared with today
  assert.equal(view.state, 'off');
  assert.equal(view.message, 'Le connecteur Sowel n’est pas actif (Paramètres › Plugins).');
});
