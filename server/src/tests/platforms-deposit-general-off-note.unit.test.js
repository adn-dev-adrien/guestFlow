// specs/settings/settings-rationalization.md rule 44 — GET /api/platforms/settings says the general « Aucun acompte » once.
const test = require('node:test');
const assert = require('node:assert/strict');

const database = require('../database');
const { listSettings } = require('../domains/calendar/controllers/platformsController');

const call = () => { let body; listSettings({}, { json: (b) => { body = b; } }); return body; };

test('rule 44: the note is null with the general switch on, the general line with it off', () => {
  database.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
  assert.equal(call().depositGeneralOffNote, null);
  database.prepare('UPDATE app_settings SET directDepositEnabled = 0 WHERE id = 1').run();
  assert.match(call().depositGeneralOffNote, /Réglage général sur « Aucun acompte » : l’acompte par plateforme/);
});
