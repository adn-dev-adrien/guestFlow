// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 4, 5, 11 and specs/guest-app/guest-app-home-automation.md rule 15 (amended) — inside the Studio « Réglages » is the Studio's own sidebar group: every operator hint that points at a GuestFlow
// page names it « Paramètres › … », like the app address does, and the Sowel link follows the channel's state (studio-c1).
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

test('rule 15: the connector off message names no page — the link beside it does, the same information is never said twice (studio-d1)', () => {
  const view = channelView(null, new Date('2026-12-09T10:00:00Z')); // date-literal-ok: the clock is handed in, never compared with today
  assert.equal(view.state, 'off');
  assert.equal(view.message, 'Le connecteur Sowel n’est pas actif.');
  assert.doesNotMatch(view.message, /Paramètres ›/);
  assert.equal(view.link.label, 'Paramètres › Plugins');
});

test('rule 15: the channel carries its own link — off → Paramètres › Plugins, nothing received yet → the Intégrations tab, a live channel none', () => {
  const NOW = new Date('2026-12-09T10:00:00Z'); // date-literal-ok: the clock is handed in, never compared with today
  assert.deepEqual(channelView(null, NOW).link, { label: 'Paramètres › Plugins', to: '/parametres/plugins' });
  const house = (lastPollAt) => ({ channel: () => ({ lastPollAt, equipments: [] }) });
  assert.deepEqual(channelView(house(null), NOW).link, { label: 'Paramètres › Intégrations', to: '/settings/integrations?tab=gate-access' });
  assert.equal(channelView(house('2026-12-09T09:59:00Z'), NOW).link, undefined); // date-literal-ok: one minute before the injected clock
});
